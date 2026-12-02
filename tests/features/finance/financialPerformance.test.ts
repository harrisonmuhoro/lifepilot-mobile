import { runMigrations } from '../../../src/database/migrationRunner';
import { migrations } from '../../../src/database/migrations';
import { BudgetRepository } from '../../../src/features/finance/budgetRepository';
import { BudgetService } from '../../../src/features/finance/budgetService';
import { SavingsContributionRepository } from '../../../src/features/finance/savingsContributionRepository';
import { SavingsService } from '../../../src/features/finance/savingsService';
import { SavingsTargetRepository } from '../../../src/features/finance/savingsTargetRepository';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import { TransactionService } from '../../../src/features/finance/transactionService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Phase 2.8 performance verification. Seeds real SQLite datasets and
 * measures the actual repository queries used by the Finance screens.
 * Timings are logged for the phase report; assertions check correctness
 * and guard against pathological regressions with generous bounds.
 */

const CURRENCIES = ['KES', 'USD', 'EUR', null] as const;
const EXPENSE_CATEGORIES = [
  'food',
  'transport',
  'housing',
  'utilities',
  'healthcare',
  'education',
  'entertainment',
  'shopping',
  'personal_care',
  'other',
] as const;

interface BenchDb {
  expoDb: SQLiteDatabase;
  nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
}

const openMigrated = async (): Promise<BenchDb> => {
  const adapter = createRealSQLiteAdapter();
  await runMigrations(adapter.expoDb, migrations);
  return adapter;
};

/** Bulk-loads `count` transactions in one transaction — fast seeding. */
const seedTransactions = (db: BenchDb, count: number): void => {
  const insert = db.nativeDb.prepare(
    `INSERT INTO transactions
     (id, amount_minor, type, category, description, date, currency, synced, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  );
  db.nativeDb.exec('BEGIN');
  for (let i = 0; i < count; i++) {
    const type = i % 3 === 0 ? 'income' : 'expense';
    const currency = CURRENCIES[i % CURRENCIES.length];
    const category =
      type === 'income'
        ? 'salary'
        : EXPENSE_CATEGORIES[i % EXPENSE_CATEGORIES.length];
    const month = i % 6 === 0 ? '2026-11' : '2026-12';
    const day = String((i % 28) + 1).padStart(2, '0');
    const ts = `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(
      i % 1000
    ).padStart(3, '0')}Z`;
    insert.run(
      `perf-${i}`,
      100 + (i % 50000),
      type,
      category,
      `bench txn ${i} needle`,
      `${month}-${day}`,
      currency,
      ts,
      ts,
      i % 25 === 0 ? '2026-12-31T00:00:00Z' : null
    );
  }
  db.nativeDb.exec('COMMIT');
};

const seedSavings = async (db: BenchDb, targets: number, perTarget: number) => {
  const savings = new SavingsService(
    new SavingsTargetRepository(db.expoDb),
    new SavingsContributionRepository(db.expoDb)
  );
  for (let t = 0; t < targets; t++) {
    const target = await savings.createTarget({
      name: `Goal ${t}`,
      targetAmountMinor: 1_000_000,
      currency: 'KES',
    });
    for (let c = 0; c < perTarget; c++) {
      await savings.addContribution({
        targetId: target.id,
        amountMinor: 1000 + c,
        contributionDate: '2026-12-01',
      });
    }
  }
};

const time = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  const start = performance.now();
  const result = await fn();
  const ms = performance.now() - start;
  console.log(`[perf] ${label}: ${ms.toFixed(1)}ms`);
  return result;
};

/** EXPLAIN QUERY PLAN details for the hot read queries. */
const explain = (db: BenchDb, sql: string): string[] =>
  (
    db.nativeDb.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as {
      detail: string;
    }[]
  ).map((r) => r.detail);

describe('Phase 2.8 — Financial engine performance', () => {
  jest.setTimeout(300000);

  it('measures and verifies finance queries at 1k / 10k / 50k transactions', async () => {
    const sizes = [1_000, 10_000, 50_000];
    console.log('[perf] dataset-size,query,ms');

    for (const size of sizes) {
      const db = await openMigrated();
      seedTransactions(db, size);

      const txService = new TransactionService(
        new TransactionRepository(db.expoDb)
      );
      const txRepo = new TransactionRepository(db.expoDb);
      const budgetService = new BudgetService(
        new BudgetRepository(db.expoDb),
        txRepo
      );

      // A few budgets so envelope calculation does real join work.
      for (const category of ['food', 'transport', 'other'] as const) {
        await budgetService.createBudget({
          month: '2026-12',
          category,
          amountMinor: 5_000_000,
          currency: 'KES',
        });
      }

      const summary = await time(`${size}/monthly-summary`, () =>
        txService.getMonthlySummary('2026-12')
      );
      // December holds ~5/6 of rows; spot-check totals are non-zero and safe.
      const kes = summary.currencies.find((c) => c.currency === 'KES');
      expect(kes).toBeDefined();
      expect(Number.isSafeInteger(kes?.incomeMinor)).toBe(true);
      expect(Number.isSafeInteger(kes?.netCashFlowMinor)).toBe(true);

      const breakdown = await time(`${size}/expense-breakdown`, () =>
        txService.getExpenseBreakdown('2026-12')
      );
      expect(breakdown.length).toBeGreaterThan(0);

      const envelopes = await time(`${size}/budget-envelopes`, () =>
        budgetService.getMonthlyBudgets('2026-12')
      );
      expect(envelopes).toHaveLength(3);

      const recent = await time(`${size}/recent`, () =>
        txService.getRecentTransactions(5)
      );
      expect(recent).toHaveLength(5);

      const page = await time(`${size}/history-page`, () =>
        txService.searchTransactions({ limit: 50 })
      );
      expect(page.items).toHaveLength(50);
      expect(page.nextCursor).not.toBeNull();

      const search = await time(`${size}/history-search`, () =>
        txService.searchTransactions({ search: 'needle', limit: 50 })
      );
      expect(search.items.length).toBeGreaterThan(0);
      expect(search.items.every((t) => t.description?.includes('needle'))).toBe(
        true
      );

      // Deep cursor page — follow the cursor into the result set.
      const deep = await time(`${size}/history-cursor-page`, () =>
        txService.searchTransactions({
          limit: 50,
          cursor: page.nextCursor ?? undefined,
        })
      );
      expect(deep.items.length).toBeGreaterThan(0);

      // Savings progress at modest scale (contributions are user-driven,
      // so volume stays low in practice).
      await seedSavings(db, 5, 20);
      const savings = new SavingsService(
        new SavingsTargetRepository(db.expoDb),
        new SavingsContributionRepository(db.expoDb)
      );
      const overview = await time(`${size}/savings-overview`, () =>
        savings.getSavingsOverview({ includeArchived: true })
      );
      expect(overview).toHaveLength(5);
      expect(overview[0]?.contributionCount).toBe(20);

      db.nativeDb.close();
    }
  });

  it('full cursor traversal stays correct and bounded at 10k rows', async () => {
    const db = await openMigrated();
    seedTransactions(db, 10_000);
    const txService = new TransactionService(
      new TransactionRepository(db.expoDb)
    );

    const active = (
      db.nativeDb
        .prepare(
          'SELECT COUNT(*) AS c FROM transactions WHERE deleted_at IS NULL'
        )
        .get() as { c: number }
    ).c;
    expect(active).toBe(10_000 - 400);

    const start = performance.now();
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const result = await txService.searchTransactions({
        limit: 100,
        cursor,
      });
      pages++;
      for (const item of result.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = result.nextCursor ?? undefined;
    } while (cursor !== undefined);
    const ms = performance.now() - start;
    console.log(
      `[perf] 10k/full-traversal: ${ms.toFixed(1)}ms over ${pages} pages`
    );

    expect(seen.size).toBe(active);
    expect(pages).toBe(Math.ceil(active / 100));
    db.nativeDb.close();
  });

  it('query plans use the existing indexes for monthly aggregation', async () => {
    const db = await openMigrated();
    seedTransactions(db, 1_000);

    const summaryPlan = explain(
      db,
      `SELECT currency, type, SUM(amount_minor) AS total_minor
       FROM transactions
       WHERE deleted_at IS NULL AND date >= '2026-12-01' AND date < '2027-01-01'
       GROUP BY currency, type`
    ).join(' | ');
    console.log(`[perf] summary plan: ${summaryPlan}`);
    expect(summaryPlan).toContain('idx_transactions_date');

    const expensePlan = explain(
      db,
      `SELECT category, currency, SUM(amount_minor) AS total_minor
       FROM transactions
       WHERE deleted_at IS NULL AND type = 'expense'
         AND date >= '2026-12-01' AND date < '2027-01-01'
       GROUP BY category, currency`
    ).join(' | ');
    console.log(`[perf] expense plan: ${expensePlan}`);
    // Either the type or date index is a valid access path; what matters
    // is that aggregation runs in SQLite, not row-by-row in JS.
    expect(
      expensePlan.includes('idx_transactions_type') ||
        expensePlan.includes('idx_transactions_date')
    ).toBe(true);

    db.nativeDb.close();
  });
});
