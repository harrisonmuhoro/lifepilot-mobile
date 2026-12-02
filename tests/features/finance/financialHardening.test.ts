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

// tsconfig limits `types` to jest, so Node builtins are loaded through a
// declared require (same pattern as tests/helpers/sqliteAdapter.ts).
declare const require: (id: string) => unknown;
const fs = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, opts: { recursive: boolean; force: boolean }): void;
};
const os = require('node:os') as { tmpdir(): string };
const path = require('node:path') as { join(...parts: string[]): string };

const expense = (over: Record<string, unknown> = {}) => ({
  amountMinor: 10000,
  type: 'expense' as const,
  category: 'food' as const,
  date: '2026-12-10',
  currency: 'KES',
  ...over,
});

const income = (over: Record<string, unknown> = {}) => ({
  amountMinor: 50000,
  type: 'income' as const,
  category: 'salary' as const,
  date: '2026-12-28',
  currency: 'KES',
  ...over,
});

describe('Phase 2.8 — Financial engine hardening regression', () => {
  describe('Offline persistence across application restart', () => {
    it('recovers transactions, budgets, targets, contributions and outbox events from a reopened database file', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifepilot-'));
      const dbFile = path.join(dir, 'lifepilot.db');

      // --- First "app session": migrate and write every entity type. ---
      const first = createRealSQLiteAdapter(dbFile);
      await runMigrations(first.expoDb, migrations);

      const txService = new TransactionService(
        new TransactionRepository(first.expoDb)
      );
      const budgetService = new BudgetService(
        new BudgetRepository(first.expoDb),
        new TransactionRepository(first.expoDb)
      );
      const savingsService = new SavingsService(
        new SavingsTargetRepository(first.expoDb),
        new SavingsContributionRepository(first.expoDb)
      );

      const txn = await txService.create(expense({ description: 'Lunch' }));
      await budgetService.createBudget({
        month: '2026-12',
        category: 'food',
        amountMinor: 50000,
        currency: 'KES',
      });
      const target = await savingsService.createTarget({
        name: 'Emergency fund',
        targetAmountMinor: 200000,
        currency: 'KES',
      });
      await savingsService.addContribution({
        targetId: target.id,
        amountMinor: 25000,
        contributionDate: '2026-12-05',
      });

      const outboxCountBefore = (
        first.nativeDb
          .prepare('SELECT COUNT(*) AS c FROM sync_outbox')
          .get() as { c: number }
      ).c;
      expect(outboxCountBefore).toBeGreaterThanOrEqual(4);

      // Simulate process death: close without any cleanup beyond close.
      first.nativeDb.close();

      // --- Second "app session": reopen the same file, no re-seed. ---
      const second = createRealSQLiteAdapter(dbFile);
      // Migrations must be a no-op on the reopened database.
      const version = await runMigrations(second.expoDb, migrations);
      expect(version).toBe(migrations[migrations.length - 1]!.version);

      const txService2 = new TransactionService(
        new TransactionRepository(second.expoDb)
      );
      const fetched = await txService2.getById(txn.id);
      expect(fetched).toMatchObject({
        amountMinor: 10000,
        type: 'expense',
        category: 'food',
        description: 'Lunch',
        currency: 'KES',
      });

      const summary = await txService2.getMonthlySummary('2026-12');
      const kes = summary.currencies.find((c) => c.currency === 'KES');
      expect(kes?.expenseMinor).toBe(10000);

      const budgetService2 = new BudgetService(
        new BudgetRepository(second.expoDb),
        new TransactionRepository(second.expoDb)
      );
      const envelopes = await budgetService2.getMonthlyBudgets('2026-12');
      expect(envelopes).toHaveLength(1);
      expect(envelopes[0]?.spentMinor).toBe(10000);

      const savingsService2 = new SavingsService(
        new SavingsTargetRepository(second.expoDb),
        new SavingsContributionRepository(second.expoDb)
      );
      const progress = await savingsService2.getTargetProgress(target.id);
      expect(progress.totalSavedMinor).toBe(25000);
      expect(progress.contributionCount).toBe(1);

      // The outbox survived intact — Phase 3 will drain it later.
      const outboxCountAfter = (
        second.nativeDb
          .prepare('SELECT COUNT(*) AS c FROM sync_outbox')
          .get() as { c: number }
      ).c;
      expect(outboxCountAfter).toBe(outboxCountBefore);

      second.nativeDb.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  describe('History cursor hardening', () => {
    let expoDb: SQLiteDatabase;
    let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
    let service: TransactionService;

    beforeEach(async () => {
      const adapter = createRealSQLiteAdapter();
      expoDb = adapter.expoDb;
      nativeDb = adapter.nativeDb;
      await runMigrations(expoDb, migrations);
      service = new TransactionService(new TransactionRepository(expoDb));
    });

    afterEach(() => {
      nativeDb.close();
    });

    it('rejects cursors with empty or missing segments', async () => {
      for (const cursor of [
        '2026-12-01||abc', // empty created_at
        '2026-12-01|2026-01-01T00:00:00Z|', // empty id
        '2026-12-01||', // both empty
        '|2026-01-01T00:00:00Z|abc', // empty date
        '2026-12-01|x', // too few segments
        '2026-12-01|x|y|z', // too many segments
        'not-a-date|x|y', // invalid date segment
      ]) {
        await expect(service.searchTransactions({ cursor })).rejects.toThrow(
          'Invalid history cursor'
        );
      }
    });

    it('still pages correctly when a row has a non-ISO created_at', async () => {
      // Historical/imported rows may carry non-ISO created_at values;
      // the cursor must remain usable for them (created_at is a sort
      // key, not a validated timestamp).
      nativeDb
        .prepare(
          `INSERT INTO transactions
           (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
           VALUES ('legacy-1', 500, 'expense', 'other', '2026-12-05', 'KES', 0, 'legacy-ts', 'legacy-ts')`
        )
        .run();
      await service.create(expense({ date: '2026-12-06' }));

      const page1 = await service.searchTransactions({ limit: 1 });
      expect(page1.items).toHaveLength(1);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = await service.searchTransactions({
        limit: 1,
        cursor: page1.nextCursor ?? undefined,
      });
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);
      // Both rows reachable, no duplicates.
      const ids = new Set([...page1.items, ...page2.items].map((t) => t.id));
      expect(ids.size).toBe(2);
    });
  });

  describe('Cross-feature consistency at the repository level', () => {
    let expoDb: SQLiteDatabase;
    let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
    let transactionService: TransactionService;
    let budgetService: BudgetService;

    beforeEach(async () => {
      const adapter = createRealSQLiteAdapter();
      expoDb = adapter.expoDb;
      nativeDb = adapter.nativeDb;
      await runMigrations(expoDb, migrations);
      const txRepo = new TransactionRepository(expoDb);
      transactionService = new TransactionService(txRepo);
      budgetService = new BudgetService(new BudgetRepository(expoDb), txRepo);
    });

    afterEach(() => {
      nativeDb.close();
    });

    it('moves budget spending when a transaction edit changes currency', async () => {
      await budgetService.createBudget({
        month: '2026-12',
        category: 'food',
        amountMinor: 50000,
        currency: 'KES',
      });
      await budgetService.createBudget({
        month: '2026-12',
        category: 'food',
        amountMinor: 50000,
        currency: 'USD',
      });
      const txn = await transactionService.create(
        expense({ amountMinor: 20000, currency: 'KES' })
      );

      const before = await budgetService.getMonthlyBudgets('2026-12');
      const kesBefore = before.find((b) => b.budget.currency === 'KES');
      const usdBefore = before.find((b) => b.budget.currency === 'USD');
      expect(kesBefore?.spentMinor).toBe(20000);
      expect(usdBefore?.spentMinor).toBe(0);

      // Re-denominate the same expense — spending must follow the row's
      // stored currency, never be blended.
      await transactionService.update(txn.id, { currency: 'USD' });

      const after = await budgetService.getMonthlyBudgets('2026-12');
      const kesAfter = after.find((b) => b.budget.currency === 'KES');
      const usdAfter = after.find((b) => b.budget.currency === 'USD');
      expect(kesAfter?.spentMinor).toBe(0);
      expect(usdAfter?.spentMinor).toBe(20000);
    });

    it('keeps monthly summary, breakdown and budget spending consistent after edit and delete', async () => {
      await transactionService.create(expense({ amountMinor: 30000 }));
      await transactionService.create(income({ amountMinor: 90000 }));
      const doomed = await transactionService.create(
        expense({ amountMinor: 7000, category: 'transport' })
      );

      let summary = await transactionService.getMonthlySummary('2026-12');
      let kes = summary.currencies.find((c) => c.currency === 'KES');
      expect(kes).toMatchObject({
        incomeMinor: 90000,
        expenseMinor: 37000,
        netCashFlowMinor: 53000,
      });

      // Edit amount — every derived view must reflect the new value.
      const edited = await transactionService.create(
        expense({ amountMinor: 1000, category: 'shopping' })
      );
      await transactionService.update(edited.id, { amountMinor: 4000 });
      summary = await transactionService.getMonthlySummary('2026-12');
      kes = summary.currencies.find((c) => c.currency === 'KES');
      expect(kes?.expenseMinor).toBe(41000);

      const breakdown = await transactionService.getExpenseBreakdown('2026-12');
      const kesBreakdown = breakdown.find((b) => b.currency === 'KES');
      expect(kesBreakdown?.totalMinor).toBe(41000);
      expect(
        kesBreakdown?.categories.reduce((s, c) => s + c.totalMinor, 0)
      ).toBe(41000);

      // Soft delete — excluded everywhere, idempotent.
      await transactionService.delete(doomed.id);
      await transactionService.delete(doomed.id);
      summary = await transactionService.getMonthlySummary('2026-12');
      kes = summary.currencies.find((c) => c.currency === 'KES');
      expect(kes?.expenseMinor).toBe(34000);
      const afterDelete =
        await transactionService.getExpenseBreakdown('2026-12');
      expect(afterDelete.find((b) => b.currency === 'KES')?.totalMinor).toBe(
        34000
      );
    });
  });

  describe('Correctness at dataset scale (real SQLite)', () => {
    let expoDb: SQLiteDatabase;
    let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];

    beforeEach(async () => {
      const adapter = createRealSQLiteAdapter();
      expoDb = adapter.expoDb;
      nativeDb = adapter.nativeDb;
      await runMigrations(expoDb, migrations);
    });

    afterEach(() => {
      nativeDb.close();
    });

    /** Bulk-inserts transactions with deterministic, verifiable totals. */
    const seedTransactions = (count: number) => {
      const currencies = ['KES', 'USD', null] as const;
      const types = ['income', 'expense'] as const;
      const insert = nativeDb.prepare(
        `INSERT INTO transactions
         (id, amount_minor, type, category, date, currency, synced, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      );
      nativeDb.exec('BEGIN');
      const expected = new Map<string, { income: number; expense: number }>();
      for (let i = 0; i < count; i++) {
        const currency = currencies[i % 3];
        const type = types[i % 2];
        const amount = 100 + (i % 997); // deterministic pseudo-varied
        const month = i % 4 === 0 ? '2026-11' : '2026-12';
        const day = String((i % 28) + 1).padStart(2, '0');
        const deleted = i % 20 === 0 ? '2026-12-31T00:00:00Z' : null;
        const category =
          type === 'income'
            ? 'salary'
            : (['food', 'transport', 'other'] as const)[i % 3];
        const id = `bulk-${i}`;
        insert.run(
          id,
          amount,
          type,
          category,
          `${month}-${day}`,
          currency,
          '2026-01-01T00:00:00Z',
          '2026-01-01T00:00:00Z',
          deleted
        );
        if (!deleted) {
          const key = `${month}|${currency ?? 'NULL'}`;
          const bucket = expected.get(key) ?? { income: 0, expense: 0 };
          bucket[type === 'income' ? 'income' : 'expense'] += amount;
          expected.set(key, bucket);
        }
      }
      nativeDb.exec('COMMIT');
      return expected;
    };

    it('monthly summary matches independently computed totals at 1,500 rows', async () => {
      const expected = seedTransactions(1500);
      const service = new TransactionService(new TransactionRepository(expoDb));

      for (const month of ['2026-11', '2026-12']) {
        const summary = await service.getMonthlySummary(month);
        for (const group of summary.currencies) {
          const key = `${month}|${group.currency ?? 'NULL'}`;
          const exp = expected.get(key);
          expect(exp).toBeDefined();
          expect(group.incomeMinor).toBe(exp?.income);
          expect(group.expenseMinor).toBe(exp?.expense);
          expect(group.netCashFlowMinor).toBe(
            (exp?.income ?? 0) - (exp?.expense ?? 0)
          );
        }
        // Every expected (month, currency) group must be present.
        const expectedKeys = [...expected.keys()].filter((k) =>
          k.startsWith(`${month}|`)
        );
        expect(summary.currencies).toHaveLength(expectedKeys.length);
      }
    });

    it('expense breakdown and budget spending agree at scale', async () => {
      seedTransactions(1500);
      const txRepo = new TransactionRepository(expoDb);
      const service = new TransactionService(txRepo);
      const budgetService = new BudgetService(
        new BudgetRepository(expoDb),
        txRepo
      );

      // Breakdown totals must equal the repository's own expense
      // aggregation per currency (single source of truth for spending).
      const breakdown = await service.getExpenseBreakdown('2026-12');
      const totals = await txRepo.getExpenseTotalsForMonth('2026-12');
      const byCurrency = new Map<string | null, number>();
      for (const t of totals) {
        byCurrency.set(
          t.currency,
          (byCurrency.get(t.currency) ?? 0) + t.totalMinor
        );
      }
      for (const group of breakdown) {
        expect(group.totalMinor).toBe(byCurrency.get(group.currency));
        const catSum = group.categories.reduce((s, c) => s + c.totalMinor, 0);
        expect(catSum).toBe(group.totalMinor);
      }

      // Budget envelope for food/KES reports the same spending the
      // breakdown attributes to that (category, currency) pair.
      await budgetService.createBudget({
        month: '2026-12',
        category: 'food',
        amountMinor: 10_000_000,
        currency: 'KES',
      });
      const envelopes = await budgetService.getMonthlyBudgets('2026-12');
      const foodKes = totals.find(
        (t) => t.category === 'food' && t.currency === 'KES'
      );
      expect(envelopes[0]?.spentMinor).toBe(foodKes?.totalMinor ?? 0);
    });

    it('history pagination covers every active row exactly once at 1,500 rows', async () => {
      seedTransactions(1500);
      const service = new TransactionService(new TransactionRepository(expoDb));

      const activeCount = (
        nativeDb
          .prepare(
            'SELECT COUNT(*) AS c FROM transactions WHERE deleted_at IS NULL'
          )
          .get() as { c: number }
      ).c;
      expect(activeCount).toBe(1500 - 75); // every 20th row is soft-deleted

      const seen = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await service.searchTransactions({
          limit: 100,
          cursor,
        });
        pages++;
        for (const item of page.items) {
          expect(seen.has(item.id)).toBe(false);
          seen.add(item.id);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined && pages < 40);

      expect(seen.size).toBe(activeCount);
    });
  });
});
