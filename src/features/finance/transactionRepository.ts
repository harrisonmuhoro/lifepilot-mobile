import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import { isValidCalendarDate } from '../../utils/dates';
import {
  expenseCategoryEnum,
  incomeCategoryEnum,
  transactionCreateSchema,
  transactionListOptionsSchema,
  transactionUpdateSchema,
  type TransactionCreateInput,
  type TransactionUpdateInput,
} from '../../schemas/financeSchemas';
import {
  transactionRowToDomain,
  type Transaction,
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
          currency, synced, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          transaction.id,
          transaction.amountMinor,
          transaction.type,
          transaction.category,
          transaction.description,
          transaction.date,
          transaction.currency,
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
}
