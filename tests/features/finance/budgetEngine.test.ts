import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration005 } from '../../../src/database/migrations/005_budget_envelopes';
import { migration009 } from '../../../src/database/migrations/009_sync_engine_phase3';
import { BudgetRepository } from '../../../src/features/finance/budgetRepository';
import {
  BudgetService,
  formatBudgetError,
} from '../../../src/features/finance/budgetService';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import {
  budgetCreateSchema,
  budgetUpdateSchema,
} from '../../../src/schemas/financeSchemas';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import { currentMonthInNairobi } from '../../../src/utils/dates';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { BudgetOutboxPayload } from '../../../src/features/finance/types';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration009,
];

const MONTH = '2026-12';

const validBudget = {
  month: MONTH,
  category: 'food' as const,
  amountMinor: 1500000,
  currency: 'KES',
};

interface OutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  status: string;
}

describe('Phase 2.5 — Budget envelopes', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let budgetRepository: BudgetRepository;
  let transactionRepository: TransactionRepository;
  let service: BudgetService;

  const outboxRows = (): OutboxRow[] =>
    nativeDb
      .prepare('SELECT * FROM sync_outbox ORDER BY rowid')
      .all() as OutboxRow[];

  const budgetPayload = (row: OutboxRow): BudgetOutboxPayload =>
    JSON.parse(row.payload) as BudgetOutboxPayload;

  const insertExpense = (
    over: Record<string, unknown> = {},
    id = `tx-${Math.random().toString(36).slice(2)}`
  ): void => {
    const row = {
      amount_minor: 1000,
      type: 'expense',
      category: 'food',
      date: '2026-12-10',
      currency: 'KES',
      deleted_at: null as string | null,
      ...over,
    };
    nativeDb
      .prepare(
        `INSERT INTO transactions
         (id, amount_minor, type, category, date, currency, synced, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'x', 'x', ?)`
      )
      .run(
        id,
        row.amount_minor,
        row.type,
        row.category,
        row.date,
        row.currency,
        row.deleted_at
      );
  };

  beforeEach(async () => {
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    await runMigrations(expoDb, ALL_MIGRATIONS);
    budgetRepository = new BudgetRepository(expoDb);
    transactionRepository = new TransactionRepository(expoDb);
    service = new BudgetService(budgetRepository, transactionRepository);
  });

  afterEach(() => {
    nativeDb.close();
  });

  describe('Migration 005', () => {
    it('creates the budgets table with NOT NULL currency and partial unique index', async () => {
      const cols = nativeDb.prepare("PRAGMA table_info('budgets')").all() as {
        name: string;
        type: string;
        notnull: number;
      }[];
      const colMap = new Map(cols.map((c) => [c.name, c]));
      expect(colMap.get('amount_minor')?.type).toBe('INTEGER');
      expect(colMap.get('currency')?.notnull).toBe(1);
      expect(colMap.get('month')?.notnull).toBe(1);

      const indexes = nativeDb
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='budgets'"
        )
        .all() as { name: string; sql: string }[];
      const unique = indexes.find(
        (i) => i.name === 'idx_budgets_active_identity'
      );
      expect(unique?.sql).toContain('UNIQUE');
      expect(unique?.sql).toContain('deleted_at IS NULL');
    });

    it('enforces active identity uniqueness but allows recreation after soft-delete', async () => {
      await budgetRepository.create(validBudget);
      await expect(
        budgetRepository.create({ ...validBudget, amountMinor: 1 })
      ).rejects.toThrow(/already exists/);

      const list = await budgetRepository.listByMonth(MONTH);
      await budgetRepository.delete(list[0]!.id);
      const recreated = await budgetRepository.create(validBudget);
      expect(recreated.id).not.toBe(list[0]!.id);
    });

    it('preserves existing transaction and outbox data through the upgrade', async () => {
      // Rebuild to v4, seed data, then run migration 005.
      const adapter2 = createRealSQLiteAdapter();
      const db2 = adapter2.expoDb;
      const nd2 = adapter2.nativeDb;
      await runMigrations(db2, ALL_MIGRATIONS.slice(0, 4));
      nd2
        .prepare(
          `INSERT INTO transactions
           (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
           VALUES ('keep-tx', 500, 'expense', 'food', '2026-12-01', 'USD', 1, 'x', 'x')`
        )
        .run();
      nd2
        .prepare(
          `INSERT INTO sync_outbox
           (id, entity_type, entity_id, operation, payload, client_timestamp, status, created_at, updated_at)
           VALUES ('keep-ev', 'transaction', 'keep-tx', 'CREATE', '{}', 'x', 'pending', 'x', 'x')`
        )
        .run();

      await runMigrations(db2, ALL_MIGRATIONS);

      const tx = nd2
        .prepare('SELECT currency, amount_minor FROM transactions WHERE id = ?')
        .get('keep-tx') as { currency: string; amount_minor: number };
      expect(tx).toEqual({ currency: 'USD', amount_minor: 500 });
      const ev = nd2
        .prepare('SELECT entity_type FROM sync_outbox WHERE id = ?')
        .get('keep-ev') as { entity_type: string };
      expect(ev.entity_type).toBe('transaction');
      nd2.close();
    });
  });

  describe('Validation schemas', () => {
    it('accepts a valid budget and defaults currency to KES', () => {
      const parsed = budgetCreateSchema.parse({
        month: MONTH,
        category: 'food',
        amountMinor: 100,
      });
      expect(parsed.currency).toBe('KES');
    });

    it('rejects invalid months, income categories, bad amounts and currencies', () => {
      const base = {
        month: MONTH,
        category: 'food',
        amountMinor: 100,
        currency: 'KES',
      };
      expect(() =>
        budgetCreateSchema.parse({ ...base, month: '2026-13' })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({ ...base, month: '2026-1' })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({ ...base, category: 'salary' })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({ ...base, amountMinor: 0 })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({ ...base, amountMinor: -5 })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({ ...base, amountMinor: 1.5 })
      ).toThrow();
      expect(() =>
        budgetCreateSchema.parse({
          ...base,
          amountMinor: Number.MAX_SAFE_INTEGER + 1,
        })
      ).toThrow();
      // 3-letter codes are case-normalized, not rejected.
      expect(
        budgetCreateSchema.parse({ ...base, currency: 'usd' }).currency
      ).toBe('USD');
      expect(() =>
        budgetCreateSchema.parse({ ...base, currency: 'KE' })
      ).toThrow();
      expect(() => budgetCreateSchema.parse({ ...base, extra: 1 })).toThrow();
    });

    it('normalizes currency case on input', () => {
      const parsed = budgetCreateSchema.parse({
        ...validBudget,
        currency: 'usd',
      });
      expect(parsed.currency).toBe('USD');
    });

    it('update schema requires at least one field and rejects unknown fields', () => {
      expect(() => budgetUpdateSchema.parse({})).toThrow();
      expect(() =>
        budgetUpdateSchema.parse({ amountMinor: 5, id: 'x' })
      ).toThrow();
      expect(budgetUpdateSchema.parse({ amountMinor: 5 })).toEqual({
        amountMinor: 5,
      });
      expect(() => budgetUpdateSchema.parse({ month: 'bad' })).toThrow();
    });
  });

  describe('Repository CRUD', () => {
    it('creates, reads by id, and lists active budgets by month', async () => {
      const created = await budgetRepository.create(validBudget);
      expect(created.synced).toBe(false);
      expect(created.deletedAt).toBeNull();

      const fetched = await budgetRepository.getById(created.id);
      expect(fetched).toMatchObject({
        month: MONTH,
        category: 'food',
        amountMinor: 1500000,
        currency: 'KES',
      });

      const other = await budgetRepository.create({
        month: '2027-01',
        category: 'transport',
        amountMinor: 50000,
        currency: 'KES',
      });
      expect(other.currency).toBe('KES');

      const list = await budgetRepository.listByMonth(MONTH);
      expect(list).toHaveLength(1);
      expect(list[0]?.id).toBe(created.id);
      expect(await budgetRepository.getById('nope')).toBeNull();
    });

    it('orders listByMonth deterministically by category then currency', async () => {
      await budgetRepository.create({
        month: MONTH,
        category: 'transport',
        amountMinor: 1,
        currency: 'USD',
      });
      await budgetRepository.create({
        month: MONTH,
        category: 'food',
        amountMinor: 1,
        currency: 'USD',
      });
      await budgetRepository.create({
        month: MONTH,
        category: 'food',
        amountMinor: 1,
        currency: 'KES',
      });

      const list = await budgetRepository.listByMonth(MONTH);
      expect(list.map((b) => `${b.category}/${b.currency}`)).toEqual([
        'food/KES',
        'food/USD',
        'transport/USD',
      ]);
    });

    it('rejects duplicate active identity with a clear error', async () => {
      await budgetRepository.create(validBudget);
      await expect(
        budgetRepository.create({ ...validBudget, amountMinor: 999 })
      ).rejects.toThrow(/already exists.*edit/i);
      // Different month/category/currency are all allowed.
      await budgetRepository.create({ ...validBudget, month: '2027-01' });
      await budgetRepository.create({ ...validBudget, category: 'transport' });
      await budgetRepository.create({ ...validBudget, currency: 'USD' });
      expect(await budgetRepository.listByMonth(MONTH)).toHaveLength(3);
    });

    it('updates fields, preserves id/created_at, bumps updated_at, synced=0', async () => {
      const created = await budgetRepository.create(validBudget);
      const updated = await budgetRepository.update(created.id, {
        amountMinor: 2000000,
        month: '2027-02',
      });
      expect(updated.id).toBe(created.id);
      expect(updated.createdAt).toBe(created.createdAt);
      expect(updated.amountMinor).toBe(2000000);
      expect(updated.month).toBe('2027-02');
      expect(updated.synced).toBe(false);
      expect(await budgetRepository.getById(created.id)).toMatchObject({
        amountMinor: 2000000,
        month: '2027-02',
      });
    });

    it('rejects update that collides with another active budget identity', async () => {
      const a = await budgetRepository.create(validBudget);
      await budgetRepository.create({
        ...validBudget,
        category: 'transport',
      });
      await expect(
        budgetRepository.update(a.id, { category: 'transport' })
      ).rejects.toThrow(/already exists/);
    });

    it('rejects update of unknown or deleted budgets', async () => {
      await expect(
        budgetRepository.update('missing', { amountMinor: 1 })
      ).rejects.toThrow(/not found/i);
      const created = await budgetRepository.create(validBudget);
      await budgetRepository.delete(created.id);
      await expect(
        budgetRepository.update(created.id, { amountMinor: 1 })
      ).rejects.toThrow(/not found/i);
    });

    it('soft-deletes: keeps row, excludes from reads, idempotent repeat', async () => {
      const created = await budgetRepository.create(validBudget);
      const deleted = await budgetRepository.delete(created.id);
      expect(deleted.deletedAt).not.toBeNull();
      expect(deleted.synced).toBe(false);

      expect(await budgetRepository.getById(created.id)).toBeNull();
      expect(await budgetRepository.listByMonth(MONTH)).toHaveLength(0);

      const row = nativeDb
        .prepare('SELECT deleted_at FROM budgets WHERE id = ?')
        .get(created.id) as { deleted_at: string };
      expect(row.deleted_at).not.toBeNull();

      const again = await budgetRepository.delete(created.id);
      expect(again.deletedAt).toBe(deleted.deletedAt);
      expect(outboxRows().filter((r) => r.operation === 'DELETE')).toHaveLength(
        1
      );

      await expect(budgetRepository.delete('missing')).rejects.toThrow(
        /not found/i
      );
    });
  });

  describe('Outbox atomicity', () => {
    it('create writes budget + exactly one CREATE event atomically', async () => {
      const created = await budgetRepository.create(validBudget);
      const rows = outboxRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entity_type: 'budget',
        entity_id: created.id,
        operation: 'CREATE',
      });
      const payload = budgetPayload(rows[0]!);
      expect(payload.version).toBe(1);
      expect(payload.entity).toBe('budget');
      expect(payload.budget.id).toBe(created.id);
      expect(payload.budget.amountMinor).toBe(1500000);
    });

    it('rolls back budget insert when outbox enqueue fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_budget_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'budget'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);
      await expect(budgetRepository.create(validBudget)).rejects.toThrow();

      const count = nativeDb
        .prepare('SELECT COUNT(*) as c FROM budgets')
        .get() as { c: number };
      expect(count.c).toBe(0);
      expect(outboxRows()).toHaveLength(0);
    });

    it('rolls back update when outbox enqueue fails', async () => {
      const created = await budgetRepository.create(validBudget);
      nativeDb.exec(`
        CREATE TRIGGER fail_budget_outbox2
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'budget' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);
      await expect(
        budgetRepository.update(created.id, { amountMinor: 5 })
      ).rejects.toThrow();

      const row = nativeDb
        .prepare('SELECT amount_minor FROM budgets WHERE id = ?')
        .get(created.id) as { amount_minor: number };
      expect(row.amount_minor).toBe(1500000);
      expect(outboxRows().filter((r) => r.operation === 'UPDATE')).toHaveLength(
        0
      );
    });

    it('rolls back soft-delete when outbox enqueue fails', async () => {
      const created = await budgetRepository.create(validBudget);
      nativeDb.exec(`
        CREATE TRIGGER fail_budget_outbox3
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'budget' AND NEW.operation = 'DELETE'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);
      await expect(budgetRepository.delete(created.id)).rejects.toThrow();

      const row = nativeDb
        .prepare('SELECT deleted_at FROM budgets WHERE id = ?')
        .get(created.id) as { deleted_at: string | null };
      expect(row.deleted_at).toBeNull();
    });

    it('update and delete each produce exactly one versioned event', async () => {
      const created = await budgetRepository.create(validBudget);
      await budgetRepository.update(created.id, { amountMinor: 42 });
      await budgetRepository.delete(created.id);

      const ops = outboxRows().map((r) => r.operation);
      expect(ops).toEqual(['CREATE', 'UPDATE', 'DELETE']);
      const updatePayload = budgetPayload(outboxRows()[1]!);
      expect(updatePayload.budget.amountMinor).toBe(42);
      const deletePayload = budgetPayload(outboxRows()[2]!);
      expect(deletePayload.budget.deletedAt).not.toBeNull();
    });
  });

  describe('Budget envelopes — spending calculation', () => {
    it('returns envelopes with zero spending when no transactions exist', async () => {
      await budgetRepository.create(validBudget);
      const envelopes = await service.getMonthlyBudgets(MONTH);
      expect(envelopes).toHaveLength(1);
      expect(envelopes[0]).toMatchObject({
        spentMinor: 0,
        remainingMinor: 1500000,
        overspentMinor: 0,
        utilizationPercent: 0,
        isOverBudget: false,
      });
    });

    it('computes remaining, overspent and utilization correctly', async () => {
      await budgetRepository.create({ ...validBudget, amountMinor: 10000 });
      insertExpense({ amount_minor: 4000 });
      insertExpense({ amount_minor: 6000, category: 'transport' });
      insertExpense({ amount_minor: 8000, category: 'transport' });

      const envelopes = await service.getMonthlyBudgets(MONTH);
      const food = envelopes.find((e) => e.budget.category === 'food');
      expect(food).toMatchObject({
        spentMinor: 4000,
        remainingMinor: 6000,
        overspentMinor: 0,
        utilizationPercent: 40,
        isOverBudget: false,
      });
      // Transport has spending but no budget — no invented envelope.
      expect(
        envelopes.find((e) => e.budget.category === 'transport')
      ).toBeUndefined();
    });

    it('reports overspending without clamping remaining to zero', async () => {
      await budgetRepository.create({ ...validBudget, amountMinor: 5000 });
      insertExpense({ amount_minor: 6200 });

      const [env] = await service.getMonthlyBudgets(MONTH);
      expect(env).toMatchObject({
        spentMinor: 6200,
        remainingMinor: -1200,
        overspentMinor: 1200,
        utilizationPercent: 124,
        isOverBudget: true,
      });
    });

    it('spending exactly equal to the limit is not over budget', async () => {
      await budgetRepository.create({ ...validBudget, amountMinor: 5000 });
      insertExpense({ amount_minor: 5000 });
      const [env] = await service.getMonthlyBudgets(MONTH);
      expect(env?.isOverBudget).toBe(false);
      expect(env?.remainingMinor).toBe(0);
      expect(env?.overspentMinor).toBe(0);
      expect(env?.utilizationPercent).toBe(100);
    });

    it('matches exact currency: KES and USD budgets stay separate', async () => {
      await budgetRepository.create(validBudget); // food/KES 15000.00
      await budgetRepository.create({
        ...validBudget,
        currency: 'USD',
        amountMinor: 100000,
      });
      insertExpense({ amount_minor: 4000, currency: 'KES' });
      insertExpense({ amount_minor: 9000, currency: 'USD' });
      insertExpense({ amount_minor: 7777, currency: null });

      const envelopes = await service.getMonthlyBudgets(MONTH);
      const kes = envelopes.find((e) => e.budget.currency === 'KES');
      const usd = envelopes.find((e) => e.budget.currency === 'USD');
      expect(kes?.spentMinor).toBe(4000);
      expect(usd?.spentMinor).toBe(9000);
    });

    it('never counts income, deleted transactions, or other months', async () => {
      await budgetRepository.create(validBudget);
      insertExpense({ amount_minor: 3000 });
      insertExpense({
        amount_minor: 99999,
        type: 'income',
        category: 'salary',
      });
      insertExpense({ amount_minor: 88888, date: '2027-01-05' });
      insertExpense({ amount_minor: 77777, date: '2026-11-30' });
      insertExpense({ amount_minor: 66666, deleted_at: '2026-12-11' });

      const [env] = await service.getMonthlyBudgets(MONTH);
      expect(env?.spentMinor).toBe(3000);
    });

    it('attributes backdated and edited transactions to their true month/value', async () => {
      await budgetRepository.create(validBudget);
      insertExpense({ amount_minor: 2000, date: '2026-12-01' });
      insertExpense({ amount_minor: 1000, date: '2027-01-01' });

      const janBudget = await budgetRepository.create({
        ...validBudget,
        month: '2027-01',
      });

      expect((await service.getMonthlyBudgets(MONTH))[0]?.spentMinor).toBe(
        2000
      );
      expect(
        (await service.getMonthlyBudgets('2027-01')).find(
          (e) => e.budget.id === janBudget.id
        )?.spentMinor
      ).toBe(1000);
      const janTx = nativeDb
        .prepare("SELECT id FROM transactions WHERE date = '2027-01-01'")
        .get() as { id: string };
      await transactionRepository.update(janTx.id, {
        date: '2026-12-15',
        amountMinor: 5000,
      });

      expect((await service.getMonthlyBudgets(MONTH))[0]?.spentMinor).toBe(
        7000
      );
      expect(
        (await service.getMonthlyBudgets('2027-01')).find(
          (e) => e.budget.id === janBudget.id
        )?.spentMinor
      ).toBe(0);
    });

    it('excludes soft-deleted budgets from envelopes', async () => {
      const created = await budgetRepository.create(validBudget);
      await budgetRepository.delete(created.id);
      insertExpense({ amount_minor: 100 });
      expect(await service.getMonthlyBudgets(MONTH)).toHaveLength(0);
    });

    it('aggregates beyond the 500-row transaction list limit', async () => {
      await budgetRepository.create({ ...validBudget, amountMinor: 99999999 });
      const insert = nativeDb.prepare(
        `INSERT INTO transactions
         (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
         VALUES (?, 100, 'expense', 'food', '2026-12-10', 'KES', 0, 'x', 'x')`
      );
      nativeDb.exec('BEGIN');
      for (let i = 0; i < 510; i++) insert.run(`bulk-${i}`);
      nativeDb.exec('COMMIT');

      const [env] = await service.getMonthlyBudgets(MONTH);
      expect(env?.spentMinor).toBe(51000);
    });

    it('rejects unsafe aggregates and propagates SQLite integer overflow', async () => {
      await budgetRepository.create({ ...validBudget, amountMinor: 1 });
      const max = Number.MAX_SAFE_INTEGER;
      insertExpense({ amount_minor: max, id: 'big-a' });
      insertExpense({ amount_minor: max, id: 'big-b' });
      await expect(service.getMonthlyBudgets(MONTH)).rejects.toThrow(
        /safe integer/
      );
    });
  });

  describe('Service API', () => {
    it('rejects invalid months without touching the database', async () => {
      await expect(service.getMonthlyBudgets('2026-13')).rejects.toThrow();
      await expect(service.getMonthlyBudgets('')).rejects.toThrow();
    });

    it('getCurrentMonthBudgets uses the Nairobi month', async () => {
      await budgetRepository.create({
        month: currentMonthInNairobi(),
        category: 'food',
        amountMinor: 100,
        currency: 'KES',
      });
      const envelopes = await service.getCurrentMonthBudgets();
      expect(envelopes).toHaveLength(1);
      expect(envelopes[0]?.budget.month).toBe(currentMonthInNairobi());
    });

    it('propagates repository errors (duplicate identity)', async () => {
      await service.createBudget(validBudget);
      await expect(service.createBudget(validBudget)).rejects.toThrow(
        /already exists/
      );
    });

    it('formatBudgetError renders Zod and plain errors readably', () => {
      expect(formatBudgetError(new Error('boom'))).toBe('boom');
      expect(
        formatBudgetError(budgetCreateSchema.safeParse({ month: 'x' }).error)
      ).toContain('Month');
    });
  });
});
