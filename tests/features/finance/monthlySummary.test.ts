import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration009 } from '../../../src/database/migrations/009_sync_engine_phase3';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import { TransactionService } from '../../../src/features/finance/transactionService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import { currentMonthInNairobi } from '../../../src/utils/dates';
import type { SQLiteDatabase } from 'expo-sqlite';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration009,
];

const MONTH = '2026-12';

const expense = (over: Record<string, unknown> = {}) => ({
  amountMinor: 10000,
  type: 'expense' as const,
  category: 'food' as const,
  date: '2026-12-15',
  ...over,
});

const income = (over: Record<string, unknown> = {}) => ({
  amountMinor: 50000,
  type: 'income' as const,
  category: 'salary' as const,
  date: '2026-12-28',
  ...over,
});

describe('Phase 2.4 — Monthly financial summaries', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let repository: TransactionRepository;
  let service: TransactionService;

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

  describe('Aggregation semantics', () => {
    it('returns an empty currency list for a month with no transactions', async () => {
      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.month).toBe(MONTH);
      expect(summary.currencies).toEqual([]);
    });

    it('computes income, expenses and net cash flow for a mixed month', async () => {
      await service.create(income({ amountMinor: 8500000 }));
      await service.create(expense({ amountMinor: 125050 }));
      await service.create(
        expense({ amountMinor: 50000, category: 'transport' })
      );

      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.currencies).toHaveLength(1);
      expect(summary.currencies[0]).toEqual({
        currency: 'KES',
        incomeMinor: 8500000,
        expenseMinor: 175050,
        netCashFlowMinor: 8324950,
      });
    });

    it('handles income-only and expense-only months', async () => {
      await service.create(income());
      const incomeOnly = await service.getMonthlySummary(MONTH);
      expect(incomeOnly.currencies[0]).toMatchObject({
        incomeMinor: 50000,
        expenseMinor: 0,
        netCashFlowMinor: 50000,
      });

      await service.create(expense({ date: '2027-01-10' }));
      const jan = await service.getMonthlySummary('2027-01');
      expect(jan.currencies[0]).toMatchObject({
        incomeMinor: 0,
        expenseMinor: 10000,
        netCashFlowMinor: -10000,
      });
    });

    it('produces negative and zero net cash flow correctly', async () => {
      await service.create(expense({ amountMinor: 90000 }));
      await service.create(income({ amountMinor: 10000 }));
      const negative = await service.getMonthlySummary(MONTH);
      expect(negative.currencies[0]?.netCashFlowMinor).toBe(-80000);

      await service.create(income({ amountMinor: 80000, date: '2026-12-20' }));
      const zero = await service.getMonthlySummary(MONTH);
      expect(zero.currencies[0]?.netCashFlowMinor).toBe(0);
    });
  });

  describe('Month boundaries (date-only semantics)', () => {
    it('includes first and last day of the month, excludes next-month first day', async () => {
      await service.create(expense({ date: '2026-12-01', amountMinor: 100 }));
      await service.create(expense({ date: '2026-12-31', amountMinor: 200 }));
      await service.create(expense({ date: '2027-01-01', amountMinor: 400 }));
      await service.create(expense({ date: '2026-11-30', amountMinor: 800 }));

      const dec = await service.getMonthlySummary('2026-12');
      expect(dec.currencies[0]?.expenseMinor).toBe(300);

      const jan = await service.getMonthlySummary('2027-01');
      expect(jan.currencies[0]?.expenseMinor).toBe(400);

      const nov = await service.getMonthlySummary('2026-11');
      expect(nov.currencies[0]?.expenseMinor).toBe(800);
    });

    it('handles the December→January year transition', async () => {
      await service.create(income({ date: '2025-12-31', amountMinor: 111 }));
      await service.create(income({ date: '2026-01-01', amountMinor: 222 }));

      expect(
        (await service.getMonthlySummary('2025-12')).currencies[0]?.incomeMinor
      ).toBe(111);
      expect(
        (await service.getMonthlySummary('2026-01')).currencies[0]?.incomeMinor
      ).toBe(222);
    });

    it('handles February in leap and non-leap years', async () => {
      await service.create(expense({ date: '2024-02-29', amountMinor: 10 }));
      await service.create(expense({ date: '2024-03-01', amountMinor: 20 }));
      await service.create(expense({ date: '2026-02-28', amountMinor: 30 }));
      await service.create(expense({ date: '2026-03-01', amountMinor: 40 }));

      expect(
        (await service.getMonthlySummary('2024-02')).currencies[0]?.expenseMinor
      ).toBe(10);
      expect(
        (await service.getMonthlySummary('2026-02')).currencies[0]?.expenseMinor
      ).toBe(30);
      expect(
        (await service.getMonthlySummary('2026-03')).currencies[0]?.expenseMinor
      ).toBe(40);
    });
  });

  describe('Multi-currency grouping', () => {
    it('keeps KES, USD and NULL currency in separate groups', async () => {
      await service.create(income({ amountMinor: 100, currency: 'KES' }));
      await service.create(expense({ amountMinor: 40, currency: 'KES' }));
      await service.create(income({ amountMinor: 250, currency: 'USD' }));
      await service.create(expense({ amountMinor: 90, currency: 'USD' }));

      // NULL currency: insert directly — create() defaults to KES.
      nativeDb
        .prepare(
          `INSERT INTO transactions
           (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
           VALUES ('nullcur1', 60, 'expense', 'other', '2026-12-05', NULL, 0, 'x', 'x')`
        )
        .run();

      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.currencies).toHaveLength(3);

      const kes = summary.currencies.find((c) => c.currency === 'KES');
      const usd = summary.currencies.find((c) => c.currency === 'USD');
      const unknown = summary.currencies.find((c) => c.currency === null);

      expect(kes).toEqual({
        currency: 'KES',
        incomeMinor: 100,
        expenseMinor: 40,
        netCashFlowMinor: 60,
      });
      expect(usd).toEqual({
        currency: 'USD',
        incomeMinor: 250,
        expenseMinor: 90,
        netCashFlowMinor: 160,
      });
      expect(unknown).toEqual({
        currency: null,
        incomeMinor: 0,
        expenseMinor: 60,
        netCashFlowMinor: -60,
      });

      // Deterministic ordering: codes ascending, NULL last.
      expect(summary.currencies.map((c) => c.currency)).toEqual([
        'KES',
        'USD',
        null,
      ]);
    });

    it('includes a currency group that has only income or only expenses', async () => {
      await service.create(income({ currency: 'KES' }));
      await service.create(expense({ currency: 'USD' }));

      const summary = await service.getMonthlySummary(MONTH);
      const kes = summary.currencies.find((c) => c.currency === 'KES');
      const usd = summary.currencies.find((c) => c.currency === 'USD');
      expect(kes?.expenseMinor).toBe(0);
      expect(usd?.incomeMinor).toBe(0);
    });
  });

  describe('Exclusions and freshness', () => {
    it('excludes soft-deleted transactions', async () => {
      const txn = await service.create(expense({ amountMinor: 700 }));
      await service.create(expense({ amountMinor: 300 }));
      await service.delete(txn.id);

      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.currencies[0]?.expenseMinor).toBe(300);
    });

    it('uses updated values after an edit, not stale ones', async () => {
      const txn = await service.create(expense({ amountMinor: 1000 }));
      await service.update(txn.id, { amountMinor: 2500 });

      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.currencies[0]?.expenseMinor).toBe(2500);
    });

    it('attributes backdated transactions to their transaction month', async () => {
      // Created "today" but dated last month — belongs to that month.
      await service.create(expense({ date: '2026-11-05', amountMinor: 999 }));
      const nov = await service.getMonthlySummary('2026-11');
      expect(nov.currencies[0]?.expenseMinor).toBe(999);
      const dec = await service.getMonthlySummary(MONTH);
      expect(dec.currencies).toEqual([]);
    });

    it('aggregates beyond the 500-row history limit', async () => {
      // 510 expenses in-month — list() caps at 500, the summary must not.
      const insert = nativeDb.prepare(
        `INSERT INTO transactions
         (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
         VALUES (?, 100, 'expense', 'food', '2026-12-10', 'KES', 0, 'x', 'x')`
      );
      nativeDb.exec('BEGIN');
      for (let i = 0; i < 510; i++) {
        insert.run(`bulk-${i}`);
      }
      nativeDb.exec('COMMIT');

      const summary = await service.getMonthlySummary(MONTH);
      expect(summary.currencies[0]?.expenseMinor).toBe(51000);
    });
  });

  describe('Monetary correctness', () => {
    it('rejects aggregates outside the JS safe-integer range', async () => {
      const max = Number.MAX_SAFE_INTEGER;
      await service.create(income({ amountMinor: max, currency: 'KES' }));
      await service.create(income({ amountMinor: max, currency: 'KES' }));

      await expect(service.getMonthlySummary(MONTH)).rejects.toThrow(
        /safe integer/
      );
    });

    it('propagates SQLite integer-overflow errors instead of clamping', async () => {
      // 3 × 4e18 exceeds SQLite int64 (≈9.22e18) — SUM() must fail loudly.
      const insert = nativeDb.prepare(
        `INSERT INTO transactions
         (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
         VALUES (?, 4000000000000000000, 'expense', 'other', '2026-12-10', 'KES', 0, 'x', 'x')`
      );
      nativeDb.exec('BEGIN');
      insert.run('big-1');
      insert.run('big-2');
      insert.run('big-3');
      nativeDb.exec('COMMIT');

      await expect(service.getMonthlySummary(MONTH)).rejects.toThrow();
    });
  });

  describe('Service API', () => {
    it('rejects invalid month strings without touching the repository', async () => {
      await expect(service.getMonthlySummary('2026-13')).rejects.toThrow();
      await expect(service.getMonthlySummary('2026-1')).rejects.toThrow();
      await expect(service.getMonthlySummary('Dec 2026')).rejects.toThrow();
      await expect(service.getMonthlySummary('')).rejects.toThrow();
      await expect(service.getMonthlySummary(202612)).rejects.toThrow();
    });

    it('getCurrentMonthSummary derives the Nairobi month', async () => {
      const summary = await service.getCurrentMonthSummary();
      expect(summary.month).toBe(currentMonthInNairobi());
    });
  });
});
