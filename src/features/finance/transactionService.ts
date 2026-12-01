import { ZodError } from 'zod';
import {
  monthSchema,
  transactionCreateSchema,
  transactionListOptionsSchema,
  transactionUpdateSchema,
  type TransactionCreateInput,
  type TransactionUpdateInput,
} from '../../schemas/financeSchemas';
import { TransactionRepository } from './transactionRepository';
import { currentMonthInNairobi } from '../../utils/dates';
import type {
  MonthlyFinancialSummary,
  Transaction,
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
}

/** Converts a ZodError into a single readable message for UI display. */
export const formatTransactionError = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join('; ');
  }
  return error instanceof Error ? error.message : 'Invalid transaction input';
};
