import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import { isValidCalendarDate } from '../../utils/dates';
import {
  transactionCreateSchema,
  transactionListOptionsSchema,
  type TransactionCreateInput,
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
 * Deferred to later Phase 2 increments (semantics already decided):
 * update (atomic UPDATE outbox event, created_at preserved), soft delete
 * (deleted_at), and any reversal/audit-ledger mechanism.
 */
export class TransactionRepository {
  private readonly outbox: SyncOutboxRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
  }

  private async enqueueTransactionEvent(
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
      operation: 'CREATE',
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
      await this.enqueueTransactionEvent(transaction);
    });

    return transaction;
  }

  async getById(id: string): Promise<Transaction | null> {
    const row = await this.db.getFirstAsync<TransactionRow>(
      'SELECT * FROM transactions WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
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
}
