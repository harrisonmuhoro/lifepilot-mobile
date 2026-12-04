import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import { isValidCalendarDate, monthRange } from '../../utils/dates';
import {
  expenseCategoryEnum,
  incomeCategoryEnum,
  monthSchema,
  transactionCreateSchema,
  transactionHistoryQuerySchema,
  transactionListOptionsSchema,
  transactionUpdateSchema,
  type TransactionCreateInput,
  type TransactionHistoryQuery,
  type TransactionUpdateInput,
} from '../../schemas/financeSchemas';
import {
  transactionRowToDomain,
  type CurrencyMonthlySummary,
  type MonthlyFinancialSummary,
  type Transaction,
  type TransactionHistoryPage,
  type TransactionListOptions,
  type TransactionOutboxPayload,
  type TransactionRow,
} from './types';

const ENTITY_TYPE = 'transaction';

const nowIso = (): string => new Date().toISOString();

/**
 * Local-first transaction persistence. Every mutation writes the entity
 * change and its sync_outbox record inside a single SQLite transaction —
 * if either fails, both roll back. The repository never performs network
 * I/O and never deletes rows physically.
 *
 * `update` applies a validated partial patch atomically with an UPDATE
 * outbox event; `delete` is a soft delete (deleted_at) with a DELETE
 * outbox event and is idempotent. Reversal/audit-ledger semantics remain
 * deferred per PHASE_2_FINANCIAL_ENGINE.md §7.
 */
export class TransactionRepository {
  private readonly outbox: SyncOutboxRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
  }

  private async enqueueTransactionEvent(
    operation: 'CREATE' | 'UPDATE' | 'DELETE',
    transaction: Transaction
  ): Promise<void> {
    const payload: TransactionOutboxPayload = {
      version: 1,
      entity: ENTITY_TYPE,
      transaction,
    };
    await this.outbox.enqueue({
      entityType: ENTITY_TYPE,
      entityId: transaction.id,
      operation,
      payload: { ...payload },
    });
  }

  async create(rawInput: TransactionCreateInput): Promise<Transaction> {
    const input = transactionCreateSchema.parse(rawInput);
    const id = generateUUID();
    const timestamp = nowIso();

    const transaction: Transaction = {
      id,
      amountMinor: input.amountMinor,
      type: input.type,
      category: input.category,
      description: input.description ?? null,
      date: input.date,
      currency: input.currency,
      synced: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };

    await withTransaction(this.db, async () => {
      await this.db.runAsync(
        `INSERT INTO transactions (
          id, amount_minor, type, category, description, date,
          currency, synced, revision, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          transaction.id,
          transaction.amountMinor,
          transaction.type,
          transaction.category,
          transaction.description,
          transaction.date,
          transaction.currency,
          0,
          0,
          transaction.createdAt,
          transaction.updatedAt,
          transaction.deletedAt,
        ]
      );
      await this.enqueueTransactionEvent('CREATE', transaction);
    });

    return transaction;
  }

  private async getRow(id: string): Promise<TransactionRow | null> {
    return this.db.getFirstAsync<TransactionRow>(
      'SELECT * FROM transactions WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
  }

  /** Includes soft-deleted rows; used for update guards and idempotent delete. */
  private async getRowIncludingDeleted(
    id: string
  ): Promise<TransactionRow | null> {
    return this.db.getFirstAsync<TransactionRow>(
      'SELECT * FROM transactions WHERE id = ?;',
      [id]
    );
  }

  /** Fetches a non-deleted row and enforces mutation preconditions. */
  private async requireMutableRow(id: string): Promise<TransactionRow> {
    const row = await this.getRowIncludingDeleted(id);
    if (!row || row.deleted_at !== null) {
      throw new Error(`Transaction not found: ${id}`);
    }
    return row;
  }

  /**
   * The (type, category) pair must always be consistent — an income
   * transaction can never carry an expense category and vice versa.
   * Validated against the merged post-update state, not just the patch.
   */
  private assertCategoryMatchesType(
    type: Transaction['type'],
    category: string
  ): void {
    const valid =
      type === 'income'
        ? incomeCategoryEnum.safeParse(category).success
        : expenseCategoryEnum.safeParse(category).success;
    if (!valid) {
      throw new Error(`Category '${category}' is not valid for ${type}`);
    }
  }

  async getById(id: string): Promise<Transaction | null> {
    const row = await this.getRow(id);
    return row ? transactionRowToDomain(row) : null;
  }

  async list(rawOptions: TransactionListOptions = {}): Promise<Transaction[]> {
    const options = transactionListOptionsSchema.parse(rawOptions);

    // Defense in depth: schema already enforces calendar dates, but the
    // repository validates again so direct callers cannot bypass it.
    for (const bound of [options.from, options.to]) {
      if (bound !== undefined && !isValidCalendarDate(bound)) {
        throw new Error(`Invalid date bound: ${bound}`);
      }
    }
    if (options.from && options.to && options.from > options.to) {
      throw new Error("'from' date must not be after 'to' date");
    }

    const conditions: string[] = ['deleted_at IS NULL'];
    const params: (string | number)[] = [];

    if (options.type !== undefined) {
      conditions.push('type = ?');
      params.push(options.type);
    }
    if (options.category !== undefined) {
      conditions.push('category = ?');
      params.push(options.category);
    }
    if (options.currency !== undefined) {
      // Exact match only — NULL-currency (unknown) rows never match a
      // concrete currency filter and are never relabeled.
      conditions.push('currency = ?');
      params.push(options.currency);
    }
    if (options.from !== undefined) {
      conditions.push('date >= ?');
      params.push(options.from);
    }
    if (options.to !== undefined) {
      conditions.push('date <= ?');
      params.push(options.to);
    }

    // `limit` is schema-bounded: default 200, hard max 500 — history
    // queries can never be unbounded.
    const rows = await this.db.getAllAsync<TransactionRow>(
      `SELECT * FROM transactions
       WHERE ${conditions.join(' AND ')}
       ORDER BY date DESC, created_at DESC, id ASC
       LIMIT ?;`,
      [...params, options.limit]
    );
    return rows.map(transactionRowToDomain);
  }

  /**
   * Bounded "recent activity" list for the Finance overview — the same
   * deterministic ordering as `list`, no filters, hard-capped limit.
   */
  async getRecent(limit = 5): Promise<Transaction[]> {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 50);
    return this.list({ limit: bounded });
  }

  /**
   * Distinct currencies present in active transactions — feeds the
   * history screen's currency filter so it never invents options.
   * `hasUnknown` reports whether NULL-currency rows exist.
   */
  async getDistinctCurrencies(): Promise<{
    codes: string[];
    hasUnknown: boolean;
  }> {
    interface CurrencyRow {
      currency: string | null;
    }
    const rows = await this.db.getAllAsync<CurrencyRow>(
      `SELECT DISTINCT currency FROM transactions
       WHERE deleted_at IS NULL ORDER BY currency ASC;`
    );
    const codes = rows
      .map((r) => r.currency)
      .filter((c): c is string => c !== null)
      .sort((a, b) => a.localeCompare(b));
    return { codes, hasUnknown: rows.some((r) => r.currency === null) };
  }

  /**
   * Escape LIKE wildcards so user search text is always literal.
   * ESCAPE '\\' is declared in the query.
   */
  private escapeLike(term: string): string {
    return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  }

  /**
   * Filtered, searched, keyset-paginated transaction history
   * (Phase 2.7). All filtering happens in SQLite — the client never
   * loads the full history to filter in JavaScript.
   *
   * Ordering is `date DESC, created_at DESC, id ASC`; the cursor
   * encodes the last row's key (`date|created_at|id`) so pages never
   * duplicate or skip rows even when new transactions arrive.
   * `currency: 'unknown'` selects NULL-currency rows explicitly.
   */
  async searchTransactions(
    rawQuery: TransactionHistoryQuery
  ): Promise<TransactionHistoryPage> {
    const query = transactionHistoryQuerySchema.parse(rawQuery);

    const conditions: string[] = ['deleted_at IS NULL'];
    const params: (string | number)[] = [];

    if (query.type !== undefined) {
      conditions.push('type = ?');
      params.push(query.type);
    }
    if (query.category !== undefined) {
      conditions.push('category = ?');
      params.push(query.category);
    }
    if (query.currency === 'unknown') {
      conditions.push('currency IS NULL');
    } else if (query.currency !== undefined) {
      conditions.push('currency = ?');
      params.push(query.currency);
    }

    // `from`/`to` arrive already resolved — the service layer maps
    // date presets to concrete calendar bounds (Africa/Nairobi).
    if (query.from !== undefined) {
      conditions.push('date >= ?');
      params.push(query.from);
    }
    if (query.to !== undefined) {
      conditions.push('date <= ?');
      params.push(query.to);
    }

    if (query.search !== undefined && query.search.length > 0) {
      // LOWER() on the column needs a lowercased pattern for
      // case-insensitive matching.
      const pattern = `%${this.escapeLike(query.search.toLowerCase())}%`;
      conditions.push(
        "(LOWER(description) LIKE ? ESCAPE '\\' OR LOWER(category) LIKE ? ESCAPE '\\')"
      );
      params.push(pattern, pattern);
    }

    // Keyset cursor: strictly-after the last row of the previous page.
    if (query.cursor !== undefined) {
      const parts = query.cursor.split('|');
      const [cDate, cCreated, cId] = parts;
      // Every segment must be present — an empty created_at or id would
      // silently produce a wrong page instead of rejecting the cursor.
      // created_at is intentionally not format-checked: historical rows
      // may carry non-ISO values and must remain pageable.
      if (
        parts.length !== 3 ||
        cDate === undefined ||
        cCreated === undefined ||
        cId === undefined ||
        cDate === '' ||
        cCreated === '' ||
        cId === '' ||
        !isValidCalendarDate(cDate)
      ) {
        throw new Error('Invalid history cursor');
      }
      conditions.push(
        '(date < ? OR (date = ? AND created_at < ?) OR (date = ? AND created_at = ? AND id > ?))'
      );
      params.push(cDate, cDate, cCreated, cDate, cCreated, cId);
    }

    // Fetch one extra row to detect whether another page exists.
    const rows = await this.db.getAllAsync<TransactionRow>(
      `SELECT * FROM transactions
       WHERE ${conditions.join(' AND ')}
       ORDER BY date DESC, created_at DESC, id ASC
       LIMIT ?;`,
      [...params, query.limit + 1]
    );

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const items = pageRows.map(transactionRowToDomain);

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last ? `${last.date}|${last.created_at}|${last.id}` : null;

    return { items, nextCursor };
  }

  async update(
    id: string,
    rawInput: TransactionUpdateInput
  ): Promise<Transaction> {
    const input = transactionUpdateSchema.parse(rawInput);

    // Read, validate, mutate and enqueue inside ONE transaction so the
    // outbox snapshot always reflects the state actually written.
    return withTransaction(this.db, async () => {
      const row = await this.requireMutableRow(id);
      const existing = transactionRowToDomain(row);

      const mergedType = input.type ?? existing.type;
      const mergedCategory = input.category ?? existing.category;
      this.assertCategoryMatchesType(mergedType, mergedCategory);

      const timestamp = nowIso();
      const updated: Transaction = {
        ...existing,
        amountMinor: input.amountMinor ?? existing.amountMinor,
        type: mergedType,
        category: mergedCategory,
        description:
          input.description !== undefined
            ? input.description
            : existing.description,
        date: input.date ?? existing.date,
        // Currency is only changed when explicitly provided — a historical
        // NULL stays NULL unless the caller sets a real code.
        currency:
          input.currency !== undefined ? input.currency : existing.currency,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE transactions
         SET amount_minor = ?, type = ?, category = ?, description = ?,
             date = ?, currency = ?, updated_at = ?, synced = 0
         WHERE id = ? AND deleted_at IS NULL;`,
        [
          updated.amountMinor,
          updated.type,
          updated.category,
          updated.description,
          updated.date,
          updated.currency,
          updated.updatedAt,
          id,
        ]
      );
      await this.enqueueTransactionEvent('UPDATE', updated);
      return updated;
    });
  }

  async delete(id: string): Promise<Transaction> {
    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row) {
        throw new Error(`Transaction not found: ${id}`);
      }
      if (row.deleted_at !== null) {
        // Idempotent: already deleted — no duplicate outbox event.
        return transactionRowToDomain(row);
      }

      const timestamp = nowIso();
      const deleted: Transaction = {
        ...transactionRowToDomain(row),
        deletedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE transactions
         SET deleted_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueTransactionEvent('DELETE', deleted);
      return deleted;
    });
  }

  /**
   * Monthly income/expense/net-cash-flow aggregation, computed entirely
   * in SQLite — never from the bounded history list. Covers every active
   * transaction in the month regardless of the list LIMIT.
   *
   * Currency groups are never combined or converted; NULL currency rows
   * form their own explicit "unknown" group. Amounts are validated as
   * safe integers — an unsafe aggregate fails loudly rather than
   * returning a misleading total.
   */
  async getMonthlySummary(month: string): Promise<MonthlyFinancialSummary> {
    const parsed = monthSchema.parse(month);
    const { from, toExclusive } = monthRange(parsed);

    interface AggregateRow {
      currency: string | null;
      type: string;
      total_minor: number;
    }

    // SUM() (integer), never TOTAL() (float). SQLite raises "integer
    // overflow" itself if the running total exceeds int64 — that error
    // propagates; we additionally reject anything outside JS's safe
    // integer range before it can be displayed as money.
    const rows = await this.db.getAllAsync<AggregateRow>(
      `SELECT currency, type, SUM(amount_minor) AS total_minor
       FROM transactions
       WHERE deleted_at IS NULL
         AND date >= ?
         AND date < ?
       GROUP BY currency, type;`,
      [from, toExclusive]
    );

    const byCurrency = new Map<
      string | null,
      { incomeMinor: number; expenseMinor: number }
    >();

    for (const row of rows) {
      if (!Number.isSafeInteger(row.total_minor)) {
        throw new Error(
          `Monthly aggregate for ${parsed} exceeds the safe integer range`
        );
      }
      let bucket = byCurrency.get(row.currency);
      if (!bucket) {
        bucket = { incomeMinor: 0, expenseMinor: 0 };
        byCurrency.set(row.currency, bucket);
      }
      // Only income/expense exist post-2.1; guard anyway so an
      // unexpected type can never corrupt a total.
      if (row.type === 'income') bucket.incomeMinor += row.total_minor;
      else if (row.type === 'expense') bucket.expenseMinor += row.total_minor;
    }

    const currencies: CurrencyMonthlySummary[] = [...byCurrency.entries()]
      .map(([currency, totals]) => {
        const netCashFlowMinor = totals.incomeMinor - totals.expenseMinor;
        if (!Number.isSafeInteger(netCashFlowMinor)) {
          throw new Error(
            `Net cash flow for ${parsed} exceeds the safe integer range`
          );
        }
        return {
          currency,
          incomeMinor: totals.incomeMinor,
          expenseMinor: totals.expenseMinor,
          netCashFlowMinor,
        };
      })
      // Deterministic order: currency code ascending, unknown (NULL)
      // currency last so real codes are never buried.
      .sort((a, b) => {
        if (a.currency === null) return 1;
        if (b.currency === null) return -1;
        return a.currency.localeCompare(b.currency);
      });

    return { month: parsed, currencies };
  }

  /**
   * Expense spending totals for one month, grouped by (category,
   * currency) — the input the budget service joins against active
   * budgets. Same rules as monthly summaries: all active rows, integer
   * SUM(), safe-integer validation, NULL currency preserved as its own
   * group (it can never match an explicit-currency budget).
   */
  async getExpenseTotalsForMonth(
    month: string
  ): Promise<
    { category: string; currency: string | null; totalMinor: number }[]
  > {
    const parsed = monthSchema.parse(month);
    const { from, toExclusive } = monthRange(parsed);

    interface SpendingRow {
      category: string;
      currency: string | null;
      total_minor: number;
    }

    const rows = await this.db.getAllAsync<SpendingRow>(
      `SELECT category, currency, SUM(amount_minor) AS total_minor
       FROM transactions
       WHERE deleted_at IS NULL
         AND type = 'expense'
         AND date >= ?
         AND date < ?
       GROUP BY category, currency;`,
      [from, toExclusive]
    );

    return rows.map((row) => {
      if (!Number.isSafeInteger(row.total_minor)) {
        throw new Error(
          `Expense aggregate for ${parsed} exceeds the safe integer range`
        );
      }
      return {
        category: row.category,
        currency: row.currency,
        totalMinor: row.total_minor,
      };
    });
  }
}
