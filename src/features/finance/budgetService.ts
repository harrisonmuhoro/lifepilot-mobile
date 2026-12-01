import { ZodError } from 'zod';
import {
  budgetCreateSchema,
  budgetUpdateSchema,
  monthSchema,
  type BudgetCreateInput,
  type BudgetUpdateInput,
} from '../../schemas/financeSchemas';
import { BudgetRepository } from './budgetRepository';
import { TransactionRepository } from './transactionRepository';
import { currentMonthInNairobi } from '../../utils/dates';
import type { Budget, BudgetEnvelope } from './types';

/**
 * Domain orchestration for budget envelopes. Validates input, persists
 * budgets via BudgetRepository, and derives spending from persisted
 * expense transactions via TransactionRepository — never from UI state,
 * never from the bounded history list.
 *
 * A budget is a spending plan: calculations are informational only and
 * never block or modify transactions.
 */
export class BudgetService {
  constructor(
    private readonly budgetRepository: BudgetRepository,
    private readonly transactionRepository: TransactionRepository
  ) {}

  async createBudget(rawInput: unknown): Promise<Budget> {
    const input: BudgetCreateInput = budgetCreateSchema.parse(rawInput);
    return this.budgetRepository.create(input);
  }

  async getBudgetById(id: string): Promise<Budget | null> {
    return this.budgetRepository.getById(id);
  }

  async updateBudget(id: string, rawInput: unknown): Promise<Budget> {
    const input: BudgetUpdateInput = budgetUpdateSchema.parse(rawInput);
    return this.budgetRepository.update(id, input);
  }

  async deleteBudget(id: string): Promise<Budget> {
    return this.budgetRepository.delete(id);
  }

  /**
   * Active budgets for a month joined with actual expense spending.
   * Spending matches on exact (category, currency, month) — income,
   * deleted transactions, other months and NULL-currency transactions
   * (which can never equal an explicit budget currency) never count.
   * Spending without a budget creates nothing.
   */
  async getMonthlyBudgets(month: unknown): Promise<BudgetEnvelope[]> {
    const parsed = monthSchema.parse(month);
    const [budgets, spending] = await Promise.all([
      this.budgetRepository.listByMonth(parsed),
      this.transactionRepository.getExpenseTotalsForMonth(parsed),
    ]);

    const spentByKey = new Map<string, number>();
    for (const row of spending) {
      // currency null keys can never collide with a budget's explicit code.
      spentByKey.set(`${row.category}|${row.currency ?? ''}`, row.totalMinor);
    }

    return budgets.map((budget) => {
      const spentMinor =
        spentByKey.get(`${budget.category}|${budget.currency}`) ?? 0;
      const remainingMinor = budget.amountMinor - spentMinor;
      const overspentMinor = Math.max(spentMinor - budget.amountMinor, 0);
      return {
        budget,
        spentMinor,
        remainingMinor,
        overspentMinor,
        utilizationPercent: Math.round((spentMinor / budget.amountMinor) * 100),
        isOverBudget: spentMinor > budget.amountMinor,
      };
    });
  }

  /** Envelopes for the current Africa/Nairobi calendar month. */
  async getCurrentMonthBudgets(): Promise<BudgetEnvelope[]> {
    return this.getMonthlyBudgets(currentMonthInNairobi());
  }
}

/** Converts a ZodError into a single readable message for UI display. */
export const formatBudgetError = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join('; ');
  }
  return error instanceof Error ? error.message : 'Invalid budget input';
};
