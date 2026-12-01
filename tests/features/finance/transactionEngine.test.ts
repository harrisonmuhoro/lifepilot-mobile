import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import {
  TransactionService,
  formatTransactionError,
} from '../../../src/features/finance/transactionService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { TransactionOutboxPayload } from '../../../src/features/finance/types';

const ALL_MIGRATIONS = [migration001, migration002, migration003, migration004];

interface OutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  status: string;
}

const validExpense = {
  amountMinor: 125050,
  type: 'expense' as const,
  category: 'food' as const,
  date: '2026-11-17',
};

describe('Phase 2.1 — Financial Data Foundation', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let repository: TransactionRepository;
  let service: TransactionService;

  const outboxRows = (): OutboxRow[] =>
    nativeDb
      .prepare('SELECT * FROM sync_outbox ORDER BY rowid')
      .all() as OutboxRow[];

  const outboxPayload = (row: OutboxRow): TransactionOutboxPayload =>
    JSON.parse(row.payload) as TransactionOutboxPayload;

  beforeEach(async () => {
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    await runMigrations(expoDb, ALL_MIGRATIONS);
    repository = new TransactionRepository(expoDb);
    service = new TransactionService(repository);
  });

  afterEach(() => {
    nativeDb.close();
  });

  describe('Creation', () => {
    it('creates an expense with KES default and one CREATE outbox record', async () => {
      const txn = await service.create(validExpense);

      expect(txn.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
      expect(txn.amountMinor).toBe(125050);
      expect(txn.type).toBe('expense');
      expect(txn.category).toBe('food');
      expect(txn.currency).toBe('KES');
      expect(txn.description).toBeNull();
      expect(txn.deletedAt).toBeNull();
      expect(txn.synced).toBe(false);
      expect(txn.createdAt).toBe(txn.updatedAt);

      const rows = outboxRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entity_type: 'transaction',
        entity_id: txn.id,
        operation: 'CREATE',
        status: 'pending',
      });

      const payload = outboxPayload(rows[0]!);
      expect(payload.version).toBe(1);
      expect(payload.entity).toBe('transaction');
      expect(payload.transaction).toEqual(txn);
    });

    it('creates an income transaction with description and explicit currency', async () => {
      const txn = await service.create({
        amountMinor: 8500000,
        type: 'income',
        category: 'salary',
        description: 'November salary',
        date: '2026-11-28',
        currency: 'KES',
      });

      expect(txn.type).toBe('income');
      expect(txn.amountMinor).toBe(8500000);
      expect(txn.description).toBe('November salary');

      const fetched = await service.getById(txn.id);
      expect(fetched).toEqual(txn);
    });

    it('stores amount_minor as an integer — no floating-point money', async () => {
      const txn = await service.create({
        ...validExpense,
        amountMinor: 999999999999, // ~9.9 billion KES in cents — safe integer
      });

      const raw = nativeDb
        .prepare(
          'SELECT amount_minor, typeof(amount_minor) as t FROM transactions WHERE id = ?'
        )
        .get(txn.id) as { amount_minor: number; t: string };
      expect(raw.t).toBe('integer');
      expect(raw.amount_minor).toBe(999999999999);
    });
  });

  describe('Retrieval', () => {
    it('returns null for missing and soft-deleted transactions', async () => {
      expect(await service.getById('missing')).toBeNull();

      const txn = await service.create(validExpense);
      nativeDb
        .prepare('UPDATE transactions SET deleted_at = ? WHERE id = ?')
        .run(new Date().toISOString(), txn.id);

      expect(await service.getById(txn.id)).toBeNull();
      expect(await service.list()).toHaveLength(0);
    });

    it('preserves NULL currency on historical rows — never coerced to KES', async () => {
      const txn = await service.create(validExpense);
      nativeDb
        .prepare('UPDATE transactions SET currency = NULL WHERE id = ?')
        .run(txn.id);

      const fetched = await service.getById(txn.id);
      expect(fetched?.currency).toBeNull();
    });
  });

  describe('Listing & filtering', () => {
    beforeEach(async () => {
      await service.create({
        ...validExpense,
        date: '2026-11-10',
        category: 'food',
      });
      await service.create({
        amountMinor: 50000,
        type: 'expense',
        category: 'transport',
        date: '2026-11-15',
      });
      await service.create({
        amountMinor: 8500000,
        type: 'income',
        category: 'salary',
        date: '2026-11-28',
      });
      await service.create({
        ...validExpense,
        date: '2026-12-05',
        category: 'food',
        currency: 'USD',
      });
      // Soft-deleted row must never appear
      const deleted = await service.create({
        ...validExpense,
        date: '2026-11-20',
      });
      nativeDb
        .prepare('UPDATE transactions SET deleted_at = ? WHERE id = ?')
        .run(new Date().toISOString(), deleted.id);
    });

    it('lists all active transactions newest-first', async () => {
      const rows = await service.list();
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.date)).toEqual([
        '2026-12-05',
        '2026-11-28',
        '2026-11-15',
        '2026-11-10',
      ]);
    });

    it('filters by type', async () => {
      const income = await service.list({ type: 'income' });
      expect(income).toHaveLength(1);
      expect(income[0]?.category).toBe('salary');

      const expenses = await service.list({ type: 'expense' });
      expect(expenses).toHaveLength(3);
    });

    it('filters by inclusive date range', async () => {
      const rows = await service.list({ from: '2026-11-15', to: '2026-11-28' });
      expect(rows.map((r) => r.date).sort()).toEqual([
        '2026-11-15',
        '2026-11-28',
      ]);
    });

    it('rejects inverted date ranges', async () => {
      await expect(
        service.list({ from: '2026-12-01', to: '2026-11-01' })
      ).rejects.toThrow();
    });

    it('filters by category and currency independently', async () => {
      const food = await service.list({ category: 'food' });
      expect(food).toHaveLength(2);

      const kesOnly = await service.list({ currency: 'KES' });
      expect(kesOnly).toHaveLength(3);
      expect(kesOnly.every((r) => r.currency === 'KES')).toBe(true);

      const usd = await service.list({ currency: 'USD' });
      expect(usd).toHaveLength(1);
      expect(usd[0]?.date).toBe('2026-12-05');
    });

    it('never combines currencies — each row keeps its own currency', async () => {
      const rows = await service.list();
      const currencies = new Set(rows.map((r) => r.currency));
      expect(currencies).toEqual(new Set(['KES', 'USD']));
    });

    it('enforces the bounded limit', async () => {
      const rows = await service.list({ limit: 2 });
      expect(rows).toHaveLength(2);
      expect(rows[0]?.date).toBe('2026-12-05');
    });
  });

  describe('Validation', () => {
    it('rejects invalid creation input', async () => {
      await expect(
        service.create({ ...validExpense, amountMinor: 0 })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, amountMinor: -100 })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, amountMinor: 10.5 })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, type: 'transfer' as never })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, category: 'bribes' as never })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, date: '2026-02-31' })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, currency: 'KE' })
      ).rejects.toThrow();
      await expect(
        service.create({ ...validExpense, synced: true } as never)
      ).rejects.toThrow();
    });

    it('formatTransactionError produces readable messages', async () => {
      let caught: unknown;
      try {
        await service.create({ ...validExpense, amountMinor: 0 });
      } catch (e) {
        caught = e;
      }
      expect(formatTransactionError(caught)).toContain('greater than zero');
      expect(formatTransactionError(new Error('boom'))).toBe('boom');
      expect(formatTransactionError('str')).toBe('Invalid transaction input');
    });
  });

  describe('Atomicity (real SQLite)', () => {
    it('rolls back the insert when outbox enqueue fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_txn_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'transaction'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);

      await expect(service.create(validExpense)).rejects.toThrow();

      const txnCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM transactions')
        .get() as { c: number };
      const outboxCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM sync_outbox')
        .get() as { c: number };
      expect(txnCount.c).toBe(0);
      expect(outboxCount.c).toBe(0);
    });

    it('produces no outbox event when the transaction write fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_txn_insert
        BEFORE INSERT ON transactions
        BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;
      `);

      await expect(service.create(validExpense)).rejects.toThrow();

      const outboxCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM sync_outbox')
        .get() as { c: number };
      expect(outboxCount.c).toBe(0);
    });

    it('rejects duplicate primary keys rather than overwriting', async () => {
      const txn = await service.create(validExpense);
      // Simulate a UUID collision by forcing the same id through SQL —
      // the schema's PRIMARY KEY must reject it, never silently merge.
      expect(() =>
        nativeDb
          .prepare(
            `INSERT INTO transactions (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
             VALUES (?, 1, 'expense', 'food', '2026-01-01', 'KES', 0, 'x', 'x')`
          )
          .run(txn.id)
      ).toThrow();
    });
  });
});
