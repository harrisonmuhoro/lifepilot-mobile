import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration009 } from '../../../src/database/migrations/009_sync_engine_phase3';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import {
  TransactionService,
  formatTransactionError,
} from '../../../src/features/finance/transactionService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { TransactionOutboxPayload } from '../../../src/features/finance/types';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration009,
];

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

  describe('Update (Phase 2.2)', () => {
    it('updates fields, preserves id and created_at, bumps updated_at, sets synced = 0', async () => {
      const txn = await service.create(validExpense);
      // Mark the row synced so the update's synced=0 reset is observable.
      nativeDb
        .prepare('UPDATE transactions SET synced = 1 WHERE id = ?')
        .run(txn.id);

      const updated = await service.update(txn.id, {
        amountMinor: 9900,
        category: 'transport',
        description: 'Taxi to office',
        date: '2026-11-18',
      });

      expect(updated.id).toBe(txn.id);
      expect(updated.createdAt).toBe(txn.createdAt);
      expect(updated.updatedAt >= txn.updatedAt).toBe(true);
      expect(updated.amountMinor).toBe(9900);
      expect(updated.category).toBe('transport');
      expect(updated.description).toBe('Taxi to office');
      expect(updated.date).toBe('2026-11-18');
      expect(updated.type).toBe('expense');
      expect(updated.currency).toBe('KES');
      expect(updated.synced).toBe(false);

      const raw = nativeDb
        .prepare(
          'SELECT synced, created_at, updated_at FROM transactions WHERE id = ?'
        )
        .get(txn.id) as {
        synced: number;
        created_at: string;
        updated_at: string;
      };
      expect(raw.synced).toBe(0);
      expect(raw.created_at).toBe(txn.createdAt);
      expect(raw.updated_at).toBe(updated.updatedAt);
    });

    it('supports changing type together with a matching category', async () => {
      const txn = await service.create(validExpense);
      const updated = await service.update(txn.id, {
        type: 'income',
        category: 'freelance',
      });
      expect(updated.type).toBe('income');
      expect(updated.category).toBe('freelance');
    });

    it('rejects a merged type/category mismatch', async () => {
      const txn = await service.create(validExpense); // expense + food
      // Changing only the type leaves 'food' — invalid for income.
      await expect(service.update(txn.id, { type: 'income' })).rejects.toThrow(
        /not valid for income/
      );
      // Category-only change to an income category on an expense fails too.
      await expect(
        service.update(txn.id, { category: 'salary' })
      ).rejects.toThrow(/not valid for expense/);
      // The row is untouched.
      const fetched = await service.getById(txn.id);
      expect(fetched?.type).toBe('expense');
      expect(fetched?.category).toBe('food');
    });

    it('rejects missing, soft-deleted, empty and immutable updates', async () => {
      await expect(
        service.update('missing', { date: '2026-01-01' })
      ).rejects.toThrow(/not found/i);
      await expect(service.update('x', {})).rejects.toThrow();

      const txn = await service.create(validExpense);
      await service.delete(txn.id);
      await expect(
        service.update(txn.id, { amountMinor: 100 })
      ).rejects.toThrow(/not found/i);

      // Strict schema: id/synced/created_at are not updatable fields.
      await expect(
        service.update(txn.id, { id: 'hax' } as never)
      ).rejects.toThrow();
      const live = await service.create(validExpense);
      await expect(
        service.update(live.id, { synced: true } as never)
      ).rejects.toThrow();
    });

    it('preserves currency when omitted and can set it explicitly', async () => {
      const txn = await service.create(validExpense);
      const noCurrencyChange = await service.update(txn.id, {
        amountMinor: 100,
      });
      expect(noCurrencyChange.currency).toBe('KES');

      const withCurrency = await service.update(txn.id, {
        currency: 'usd',
      });
      expect(withCurrency.currency).toBe('USD'); // normalized uppercase
    });

    it('enqueues exactly one UPDATE outbox event with the post-update snapshot', async () => {
      const txn = await service.create(validExpense);
      const before = outboxRows().length;

      const updated = await service.update(txn.id, { amountMinor: 4200 });

      const rows = outboxRows();
      expect(rows).toHaveLength(before + 1);
      const event = rows[rows.length - 1]!;
      expect(event).toMatchObject({
        entity_type: 'transaction',
        entity_id: txn.id,
        operation: 'UPDATE',
        status: 'pending',
      });
      const payload = outboxPayload(event);
      expect(payload.version).toBe(1);
      expect(payload.transaction).toEqual(updated);
      expect(payload.transaction.amountMinor).toBe(4200);
    });
  });

  describe('Soft delete (Phase 2.2)', () => {
    it('sets deleted_at/updated_at, synced = 0, keeps the row, enqueues DELETE', async () => {
      const txn = await service.create(validExpense);
      nativeDb
        .prepare('UPDATE transactions SET synced = 1 WHERE id = ?')
        .run(txn.id);

      const deleted = await service.delete(txn.id);

      expect(deleted.deletedAt).not.toBeNull();
      expect(deleted.updatedAt >= txn.updatedAt).toBe(true);
      expect(deleted.synced).toBe(false);

      // Row physically retained.
      const raw = nativeDb
        .prepare('SELECT deleted_at, synced FROM transactions WHERE id = ?')
        .get(txn.id) as { deleted_at: string | null; synced: number };
      expect(raw.deleted_at).not.toBeNull();
      expect(raw.synced).toBe(0);

      // Excluded from ordinary retrieval.
      expect(await service.getById(txn.id)).toBeNull();
      expect(await service.list()).toHaveLength(0);

      const events = outboxRows().filter((r) => r.operation === 'DELETE');
      expect(events).toHaveLength(1);
      expect(outboxPayload(events[0]!).transaction.id).toBe(txn.id);
      expect(outboxPayload(events[0]!).transaction.deletedAt).not.toBeNull();
    });

    it('is idempotent — a second delete returns the row without a new event', async () => {
      const txn = await service.create(validExpense);
      await service.delete(txn.id);
      const countAfterFirst = outboxRows().length;

      const again = await service.delete(txn.id);
      expect(again.deletedAt).not.toBeNull();
      expect(outboxRows()).toHaveLength(countAfterFirst);
    });

    it('rejects unknown ids', async () => {
      await expect(service.delete('missing')).rejects.toThrow(/not found/i);
    });
  });

  describe('Update/delete atomicity (Phase 2.2)', () => {
    it('rolls back the update when outbox enqueue fails', async () => {
      const txn = await service.create(validExpense);
      const outboxBefore = outboxRows().length;

      nativeDb.exec(`
        CREATE TRIGGER fail_txn_update_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'transaction' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);

      await expect(
        service.update(txn.id, { amountMinor: 1 })
      ).rejects.toThrow();

      // Entity write rolled back — amount unchanged.
      const fetched = await service.getById(txn.id);
      expect(fetched?.amountMinor).toBe(validExpense.amountMinor);
      // No UPDATE outbox event was created.
      expect(outboxRows()).toHaveLength(outboxBefore);
    });

    it('rolls back the soft delete when outbox enqueue fails', async () => {
      const txn = await service.create(validExpense);
      const outboxBefore = outboxRows().length;

      nativeDb.exec(`
        CREATE TRIGGER fail_txn_delete_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'transaction' AND NEW.operation = 'DELETE'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);

      await expect(service.delete(txn.id)).rejects.toThrow();

      // deleted_at rolled back — transaction still active.
      const fetched = await service.getById(txn.id);
      expect(fetched).not.toBeNull();
      expect(fetched?.deletedAt).toBeNull();
      expect(outboxRows()).toHaveLength(outboxBefore);
    });
  });
});
