import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration005 } from '../../../src/database/migrations/005_budget_envelopes';
import { migration006 } from '../../../src/database/migrations/006_savings_targets';
import { migration009 } from '../../../src/database/migrations/009_sync_engine_phase3';
import { TransactionRepository } from '../../../src/features/finance/transactionRepository';
import { TransactionService } from '../../../src/features/finance/transactionService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import {
  currentMonthInNairobi,
  monthRange,
  shiftMonth,
  addDays,
} from '../../../src/utils/dates';
import type { SQLiteDatabase } from 'expo-sqlite';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration009,
];

const expense = (over: Record<string, unknown> = {}) => ({
  amountMinor: 10000,
  type: 'expense' as const,
  category: 'food' as const,
  date: '2026-12-10',
  ...over,
});

const income = (over: Record<string, unknown> = {}) => ({
  amountMinor: 50000,
  type: 'income' as const,
  category: 'salary' as const,
  date: '2026-12-28',
  ...over,
});

/** Inserts a row directly — the only way to get NULL currency. */
const insertRawNullCurrency = (
  nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'],
  id: string,
  amountMinor: number,
  type: 'income' | 'expense',
  category: string,
  date: string
) => {
  nativeDb
    .prepare(
      `INSERT INTO transactions
       (id, amount_minor, type, category, date, currency, synced, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)`
    )
    .run(
      id,
      amountMinor,
      type,
      category,
      date,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
};

describe('Phase 2.7 — Transaction history & expense breakdown', () => {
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

  describe('searchTransactions — filtering', () => {
    it('returns all active transactions newest-first by default', async () => {
      await service.create(expense({ date: '2026-12-01' }));
      await service.create(expense({ date: '2026-12-15' }));
      await service.create(income({ date: '2026-12-20' }));

      const page = await service.searchTransactions({});

      expect(page.items.map((t) => t.date)).toEqual([
        '2026-12-20',
        '2026-12-15',
        '2026-12-01',
      ]);
      expect(page.nextCursor).toBeNull();
    });

    it('filters by type', async () => {
      await service.create(expense());
      await service.create(income());

      const expenses = await service.searchTransactions({ type: 'expense' });
      const incomes = await service.searchTransactions({ type: 'income' });

      expect(expenses.items).toHaveLength(1);
      expect(expenses.items[0]?.type).toBe('expense');
      expect(incomes.items).toHaveLength(1);
      expect(incomes.items[0]?.type).toBe('income');
    });

    it('filters by category and rejects a category/type mismatch', async () => {
      await service.create(expense({ category: 'food' }));
      await service.create(expense({ category: 'transport' }));
      await service.create(income({ category: 'salary' }));

      const food = await service.searchTransactions({ category: 'food' });
      expect(food.items).toHaveLength(1);
      expect(food.items[0]?.category).toBe('food');

      await expect(
        service.searchTransactions({ type: 'income', category: 'food' })
      ).rejects.toThrow();
    });

    it('filters by currency and treats "unknown" as NULL currency', async () => {
      await service.create(expense({ currency: 'KES' }));
      await service.create(expense({ currency: 'USD' }));
      insertRawNullCurrency(
        nativeDb,
        'null-1',
        5000,
        'expense',
        'other',
        '2026-12-11'
      );

      const kes = await service.searchTransactions({ currency: 'KES' });
      expect(kes.items).toHaveLength(1);
      expect(kes.items[0]?.currency).toBe('KES');

      const unknown = await service.searchTransactions({ currency: 'unknown' });
      expect(unknown.items).toHaveLength(1);
      expect(unknown.items[0]?.id).toBe('null-1');
      expect(unknown.items[0]?.currency).toBeNull();
    });

    it('filters by explicit date range inclusively', async () => {
      await service.create(expense({ date: '2026-12-01' }));
      await service.create(expense({ date: '2026-12-10' }));
      await service.create(expense({ date: '2026-12-31' }));

      const page = await service.searchTransactions({
        datePreset: 'custom',
        from: '2026-12-05',
        to: '2026-12-20',
      });

      expect(page.items.map((t) => t.date)).toEqual(['2026-12-10']);
    });

    it('rejects invalid custom ranges before querying', async () => {
      await expect(
        service.searchTransactions({
          datePreset: 'custom',
          from: '2026-12-20',
          to: '2026-12-05',
        })
      ).rejects.toThrow();
      await expect(
        service.searchTransactions({ datePreset: 'custom' })
      ).rejects.toThrow();
      await expect(
        service.searchTransactions({
          datePreset: 'custom',
          from: '2026-02-30',
          to: '2026-03-01',
        })
      ).rejects.toThrow();
    });

    it('resolves this_month and last_month presets in Nairobi time', async () => {
      const thisMonth = currentMonthInNairobi();
      const lastMonth = shiftMonth(thisMonth, -1);
      const thisRange = monthRange(thisMonth);
      const lastRange = monthRange(lastMonth);

      await service.create(expense({ date: thisRange.from }));
      await service.create(
        expense({ date: addDays(lastRange.toExclusive, -1) })
      );
      await service.create(expense({ date: '2020-01-15' }));

      const thisPage = await service.searchTransactions({
        datePreset: 'this_month',
      });
      const lastPage = await service.searchTransactions({
        datePreset: 'last_month',
      });

      expect(thisPage.items).toHaveLength(1);
      expect(thisPage.items[0]?.date).toBe(thisRange.from);
      expect(lastPage.items).toHaveLength(1);
      expect(lastPage.items[0]?.date).toBe(addDays(lastRange.toExclusive, -1));
    });

    it('ignores stray from/to when preset is "all"', async () => {
      await service.create(expense({ date: '2020-01-15' }));
      const page = await service.searchTransactions({
        datePreset: 'all',
        from: '2026-01-01',
        to: '2026-12-31',
      });
      expect(page.items).toHaveLength(1);
    });

    it('excludes soft-deleted transactions', async () => {
      const txn = await service.create(expense());
      await service.delete(txn.id);

      const page = await service.searchTransactions({});
      expect(page.items).toHaveLength(0);
    });
  });

  describe('searchTransactions — search', () => {
    it('matches description case-insensitively', async () => {
      await service.create(expense({ description: 'Lunch with TEAM' }));
      await service.create(expense({ description: 'Bus fare' }));

      const page = await service.searchTransactions({ search: 'team' });
      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.description).toBe('Lunch with TEAM');
    });

    it('matches category text', async () => {
      await service.create(expense({ category: 'healthcare' }));
      await service.create(expense({ category: 'food' }));

      const page = await service.searchTransactions({ search: 'health' });
      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.category).toBe('healthcare');
    });

    it('treats LIKE wildcards in the search term literally', async () => {
      await service.create(expense({ description: '100% legit' }));
      await service.create(expense({ description: 'normal' }));

      const page = await service.searchTransactions({ search: '100%' });
      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.description).toBe('100% legit');
    });

    it('trims and rejects overlong search input', async () => {
      await service.create(expense({ description: 'hello world' }));
      const page = await service.searchTransactions({ search: '  hello  ' });
      expect(page.items).toHaveLength(1);

      await expect(
        service.searchTransactions({ search: 'x'.repeat(101) })
      ).rejects.toThrow();
    });
  });

  describe('searchTransactions — pagination', () => {
    const seed = async (count: number) => {
      for (let i = 0; i < count; i++) {
        // Distinct dates keep ordering deterministic regardless of
        // same-millisecond created_at ties.
        await service.create(
          expense({ date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}` })
        );
      }
    };

    it('pages through results with no duplicates or omissions', async () => {
      await seed(7);

      const seen = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await service.searchTransactions({
          limit: 3,
          cursor,
        });
        pages++;
        for (const item of page.items) {
          expect(seen.has(item.id)).toBe(false);
          seen.add(item.id);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined && pages < 10);

      expect(seen.size).toBe(7);
      expect(pages).toBe(3);
    });

    it('returns nextCursor null on the final page', async () => {
      await seed(2);
      const page = await service.searchTransactions({ limit: 50 });
      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).toBeNull();
    });

    it('rejects a malformed cursor', async () => {
      await expect(
        service.searchTransactions({ cursor: 'not-a-cursor' })
      ).rejects.toThrow('Invalid history cursor');
    });

    it('handles more records than the old 500-row list cap', async () => {
      // 60 rows with limit 25 → 3 pages, all distinct.
      for (let i = 0; i < 60; i++) {
        await service.create(
          expense({
            date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
            description: `txn-${i}`,
          })
        );
      }
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await service.searchTransactions({ limit: 25, cursor });
        for (const item of page.items) seen.add(item.id);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(seen.size).toBe(60);
    });
  });

  describe('getRecent / getDistinctCurrencies', () => {
    it('returns the most recent transactions bounded by limit', async () => {
      await service.create(expense({ date: '2026-12-01' }));
      await service.create(expense({ date: '2026-12-20' }));
      await service.create(income({ date: '2026-12-25' }));

      const recent = await service.getRecentTransactions(2);
      expect(recent).toHaveLength(2);
      expect(recent.map((t) => t.date)).toEqual(['2026-12-25', '2026-12-20']);
    });

    it('reports distinct currencies including the unknown group', async () => {
      await service.create(expense({ currency: 'KES' }));
      await service.create(expense({ currency: 'USD' }));
      insertRawNullCurrency(
        nativeDb,
        'n1',
        100,
        'expense',
        'other',
        '2026-12-01'
      );

      const result = await service.getTransactionCurrencies();
      expect(result.codes).toEqual(['KES', 'USD']);
      expect(result.hasUnknown).toBe(true);
    });

    it('excludes deleted transactions from currency options', async () => {
      const txn = await service.create(expense({ currency: 'EUR' }));
      await service.delete(txn.id);
      const result = await service.getTransactionCurrencies();
      expect(result.codes).toEqual([]);
    });
  });

  describe('getExpenseBreakdown', () => {
    it('groups expense totals by category and currency with shares', async () => {
      await service.create(
        expense({ category: 'food', amountMinor: 6000, currency: 'KES' })
      );
      await service.create(
        expense({ category: 'transport', amountMinor: 4000, currency: 'KES' })
      );
      await service.create(
        expense({ category: 'food', amountMinor: 9000, currency: 'USD' })
      );
      await service.create(income({ amountMinor: 99999, currency: 'KES' }));

      const breakdown = await service.getExpenseBreakdown('2026-12');

      const kes = breakdown.find((b) => b.currency === 'KES');
      const usd = breakdown.find((b) => b.currency === 'USD');
      expect(kes?.totalMinor).toBe(10000);
      expect(usd?.totalMinor).toBe(9000);
      // Income never appears in the breakdown.
      expect(breakdown.every((b) => b.totalMinor !== 99999)).toBe(true);

      const kesFood = kes?.categories.find((c) => c.category === 'food');
      expect(kesFood?.totalMinor).toBe(6000);
      expect(kesFood?.sharePercent).toBe(60);
      // Largest spender first.
      expect(kes?.categories[0]?.category).toBe('food');
    });

    it('preserves NULL currency as its own group', async () => {
      insertRawNullCurrency(
        nativeDb,
        'n2',
        7000,
        'expense',
        'other',
        '2026-12-05'
      );
      await service.create(expense({ amountMinor: 3000, currency: 'KES' }));

      const breakdown = await service.getExpenseBreakdown('2026-12');
      const unknown = breakdown.find((b) => b.currency === null);
      expect(unknown?.totalMinor).toBe(7000);
      expect(unknown?.categories[0]?.sharePercent).toBe(100);
      // Unknown sorts last.
      expect(breakdown[breakdown.length - 1]?.currency).toBeNull();
    });

    it('excludes other months, income and deleted rows', async () => {
      await service.create(expense({ date: '2026-11-30' }));
      await service.create(income({ date: '2026-12-10' }));
      const doomed = await service.create(expense({ date: '2026-12-10' }));
      await service.delete(doomed.id);
      await service.create(expense({ date: '2026-12-10', amountMinor: 1000 }));

      const breakdown = await service.getExpenseBreakdown('2026-12');
      expect(breakdown).toHaveLength(1);
      expect(breakdown[0]?.totalMinor).toBe(1000);
    });

    it('returns an empty list for a month with no expenses', async () => {
      await service.create(income());
      const breakdown = await service.getExpenseBreakdown('2026-12');
      expect(breakdown).toEqual([]);
    });

    it('rejects invalid months', async () => {
      await expect(service.getExpenseBreakdown('2026-13')).rejects.toThrow();
    });
  });
});
