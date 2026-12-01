import { ZodError } from 'zod';
import {
  monthSchema,
  transactionCreateSchema,
  transactionHistoryQuerySchema,
  transactionListOptionsSchema,
  transactionUpdateSchema,
  type TransactionCreateInput,
  type TransactionHistoryQueryInput,
  type TransactionUpdateInput,
} from '../../schemas/financeSchemas';
import { TransactionRepository } from './transactionRepository';
import {
  addDays,
  currentMonthInNairobi,
  monthRange,
  shiftMonth,
} from '../../utils/dates';
import type {
  CurrencyExpenseBreakdown,
  MonthlyFinancialSummary,
  Transaction,
  TransactionHistoryPage,
  TransactionListOptions,
} from './types';

/**
 * Domain orchestration boundary for transactions. Validates all input,
 * delegates persistence to TransactionRepository, and normalizes errors.
 * No SQL, no network, no currency conversion — those belong elsewhere.
 */
export class TransactionService {
  constructor(private readonly repository: TransactionRepository) {}

  async create(rawInput: unknown): Promise<Transaction> {
    const input: TransactionCreateInput =
      transactionCreateSchema.parse(rawInput);
    return this.repository.create(input);
  }

  async getById(id: string): Promise<Transaction | null> {
    return this.repository.getById(id);
  }

  async list(rawOptions: TransactionListOptions = {}): Promise<Transaction[]> {
    const options = transactionListOptionsSchema.parse(rawOptions);
    return this.repository.list(options);
  }

  async update(id: string, rawInput: unknown): Promise<Transaction> {
    const input: TransactionUpdateInput =
      transactionUpdateSchema.parse(rawInput);
    return this.repository.update(id, input);
  }

  async delete(id: string): Promise<Transaction> {
    return this.repository.delete(id);
  }

  /**
   * Monthly income/expense/net-cash-flow grouped by currency. `month`
   * must be a valid YYYY-MM calendar month; aggregation runs in SQLite
   * over ALL active transactions — independent of history pagination.
   */
  async getMonthlySummary(month: unknown): Promise<MonthlyFinancialSummary> {
    const parsed = monthSchema.parse(month);
    return this.repository.getMonthlySummary(parsed);
  }

  /** Summary for the current Africa/Nairobi calendar month. */
  async getCurrentMonthSummary(): Promise<MonthlyFinancialSummary> {
    return this.repository.getMonthlySummary(currentMonthInNairobi());
  }

  /**
   * Bounded recent-activity list for the Finance overview.
   */
  async getRecentTransactions(limit = 5): Promise<Transaction[]> {
    return this.repository.getRecent(limit);
  }

  /**
   * Distinct currencies present in active transactions — feeds the
   * history screen's currency filter.
   */
  async getTransactionCurrencies(): Promise<{
    codes: string[];
    hasUnknown: boolean;
  }> {
    return this.repository.getDistinctCurrencies();
  }

  /**
   * Filtered, searched, cursor-paginated history. Date presets are
   * resolved here to concrete Africa/Nairobi calendar bounds before
   * the repository sees the query.
   */
  async searchTransactions(
    rawQuery: TransactionHistoryQueryInput
  ): Promise<TransactionHistoryPage> {
    const query = transactionHistoryQuerySchema.parse(rawQuery);

    let from = query.from;
    let to = query.to;
    let resolvedPreset = query.datePreset;
    if (query.datePreset === 'this_month') {
      const range = monthRange(currentMonthInNairobi());
      from = range.from;
      to = addDays(range.toExclusive, -1);
      resolvedPreset = 'custom';
    } else if (query.datePreset === 'last_month') {
      const range = monthRange(shiftMonth(currentMonthInNairobi(), -1));
      from = range.from;
      to = addDays(range.toExclusive, -1);
      resolvedPreset = 'custom';
    }
    if (resolvedPreset === 'all') {
      // 'all' means no date bound — stray from/to are ignored.
      from = undefined;
      to = undefined;
    }

    return this.repository.searchTransactions({
      ...query,
      datePreset: resolvedPreset,
      from,
      to,
    });
  }

  /**
   * Monthly expense totals grouped by category AND currency, with each
   * category's share of its own currency's total expenses. Built on the
   * same SQLite aggregation as budget envelopes — no N+1, integer
   * minor units only, NULL currency preserved as its own group.
   */
  async getExpenseBreakdown(
    month: string
  ): Promise<CurrencyExpenseBreakdown[]> {
    const parsed = monthSchema.parse(month);
    const rows = await this.repository.getExpenseTotalsForMonth(parsed);

    // Group rows by currency; per-currency total is the sum of its
    // category totals (the aggregation already covers every expense).
    const byCurrency = new Map<
      string | null,
      {
        totalMinor: number;
        categories: { category: string; totalMinor: number }[];
      }
    >();
    for (const row of rows) {
      let bucket = byCurrency.get(row.currency);
      if (!bucket) {
        bucket = { totalMinor: 0, categories: [] };
        byCurrency.set(row.currency, bucket);
      }
      bucket.totalMinor += row.totalMinor;
      bucket.categories.push({
        category: row.category,
        totalMinor: row.totalMinor,
      });
    }

    const breakdowns: CurrencyExpenseBreakdown[] = [...byCurrency.entries()]
      .map(([currency, bucket]) => ({
        currency,
        totalMinor: bucket.totalMinor,
        categories: bucket.categories
          .map((c) => ({
            category: c.category,
            totalMinor: c.totalMinor,
            sharePercent:
              bucket.totalMinor > 0
                ? Math.round((c.totalMinor / bucket.totalMinor) * 100)
                : 0,
          }))
          // Deterministic: largest spender first, category name tiebreak.
          .sort(
            (a, b) =>
              b.totalMinor - a.totalMinor ||
              a.category.localeCompare(b.category)
          ),
      }))
      // Same deterministic currency order as monthly summaries:
      // code ascending, unknown (NULL) last.
      .sort((a, b) => {
        if (a.currency === null) return 1;
        if (b.currency === null) return -1;
        return a.currency.localeCompare(b.currency);
      });

    for (const b of breakdowns) {
      if (!Number.isSafeInteger(b.totalMinor)) {
        throw new Error(
          `Expense breakdown for ${parsed} exceeds the safe integer range`
        );
      }
    }
    return breakdowns;
  }
}

/** Converts a ZodError into a single readable message for UI display. */
export const formatTransactionError = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join('; ');
  }
  return error instanceof Error ? error.message : 'Invalid transaction input';
};
