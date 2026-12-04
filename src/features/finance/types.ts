import type {
  BudgetCreateInput,
  ExpenseCategory,
  TransactionCategory,
  TransactionCreateInput,
} from '../../schemas/financeSchemas';

/**
 * Domain model for a LifePilot financial transaction. UI components must
 * only ever see this camelCase shape — raw SQLite rows never leave the
 * repository layer.
 *
 * Monetary rules:
 * - `amountMinor` is a positive safe integer in minor units (cents).
 * - `type` determines direction — expenses are never stored negative.
 * - `currency` is preserved verbatim; NULL means explicitly UNKNOWN
 *   (historical rows) and is never coerced to KES.
 */
export type TransactionType = 'income' | 'expense';

export interface Transaction {
  id: string;
  amountMinor: number;
  type: TransactionType;
  category: TransactionCategory;
  description: string | null;
  date: string; // YYYY-MM-DD calendar date
  currency: string | null; // ISO-4217 code, or NULL = unknown
  synced: boolean;
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
  deletedAt: string | null; // ISO-8601 timestamp
}

/** Raw `transactions` table row (snake_case). Internal to the repository. */
export interface TransactionRow {
  id: string;
  amount_minor: number;
  type: string;
  category: string;
  description: string | null;
  date: string;
  currency: string | null;
  synced: number;
  /** Last server-issued revision (0 = never synced). Server-owned. */
  revision: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const transactionRowToDomain = (row: TransactionRow): Transaction => ({
  id: row.id,
  amountMinor: row.amount_minor,
  // 'transfer' rows cannot exist — no create path ever shipped one, and
  // Phase 2 excludes transfers at the validation layer.
  type: row.type as Transaction['type'],
  category: row.category as TransactionCategory,
  description: row.description,
  date: row.date,
  currency: row.currency, // NULL preserved — never defaulted on read
  synced: row.synced === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
});

/**
 * Deterministic, bounded list filters for transaction history. The
 * repository never reads the system clock — date ranges are explicit.
 */
export interface TransactionListOptions {
  type?: TransactionType;
  category?: string;
  /** Exact ISO currency code. NULL-currency rows only appear unfiltered. */
  currency?: string;
  /** Inclusive YYYY-MM-DD bounds on the transaction date. */
  from?: string;
  to?: string;
  /** Max rows returned. Bounded — history queries are never unlimited. */
  limit?: number;
}

/**
 * Per-currency monthly aggregation. `currency: null` is the explicit
 * UNKNOWN group — historical rows whose currency was never recorded.
 * `netCashFlowMinor` is income minus expenses for the month; it is NOT
 * an account balance (no opening-balance model exists yet).
 */
export interface CurrencyMonthlySummary {
  currency: string | null;
  incomeMinor: number;
  expenseMinor: number;
  netCashFlowMinor: number;
}

/** Monthly financial summary grouped by currency — never combined. */
export interface MonthlyFinancialSummary {
  /** YYYY-MM calendar month in Africa/Nairobi terms. */
  month: string;
  /** Deterministic order: currency code ascending, NULL (unknown) last. */
  currencies: CurrencyMonthlySummary[];
}

/**
 * A monthly budget envelope: a spending limit for one expense category
 * in one explicit currency for one calendar month. A budget is a plan —
 * it never blocks or modifies transactions and is never a balance.
 */
export interface Budget {
  id: string;
  /** YYYY-MM calendar month (Africa/Nairobi convention). */
  month: string;
  category: ExpenseCategory;
  amountMinor: number;
  /** Always a concrete ISO code — budgets never have NULL currency. */
  currency: string;
  synced: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Raw `budgets` table row (snake_case). Internal to the repository. */
export interface BudgetRow {
  id: string;
  month: string;
  category: string;
  amount_minor: number;
  currency: string;
  synced: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const budgetRowToDomain = (row: BudgetRow): Budget => ({
  id: row.id,
  month: row.month,
  category: row.category as ExpenseCategory,
  amountMinor: row.amount_minor,
  currency: row.currency,
  synced: row.synced === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
});

/**
 * A budget joined with actual spending derived from persisted expense
 * transactions. `remainingMinor` may be NEGATIVE when overspent — the
 * real figure is never clamped for display convenience.
 */
export interface BudgetEnvelope {
  budget: Budget;
  spentMinor: number;
  /** amountMinor - spentMinor; negative means overspent. */
  remainingMinor: number;
  /** max(spentMinor - amountMinor, 0). */
  overspentMinor: number;
  /** Integer-derived percentage for presentation (e.g. 60, 124). */
  utilizationPercent: number;
  isOverBudget: boolean;
}

/**
 * Outbox payload contract for budget entities
 * (entity_type = 'budget'). Versioned like the transaction payload.
 */
export interface BudgetOutboxPayload {
  version: 1;
  entity: 'budget';
  budget: Budget;
}

/**
 * Outbox payload contract for transaction entities
 * (entity_type = 'transaction'). Versioned so Phase 3 sync can evolve
 * the shape safely. NOTE: the outbox is a sync queue, not a permanent
 * audit ledger — synced events may be removed later.
 */
export interface TransactionOutboxPayload {
  version: 1;
  entity: 'transaction';
  transaction: Transaction;
}

export type { TransactionCreateInput, BudgetCreateInput };

/**
 * Savings targets and contributions (Phase 2.6). A target is a named
 * goal; progress comes ONLY from explicitly recorded contributions —
 * never inferred from income, expenses, net cash flow or unspent
 * budgets, and never presented as an account balance.
 */
export type SavingsTargetStatus = 'active' | 'completed' | 'archived';

export interface SavingsTarget {
  id: string;
  name: string;
  description: string | null;
  /** Integer minor units — positive safe integer. */
  targetAmountMinor: number;
  /** Always a concrete ISO code — targets never have NULL currency. */
  currency: string;
  /** Optional real calendar date (YYYY-MM-DD); may be past or future. */
  targetDate: string | null;
  status: SavingsTargetStatus;
  synced: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Raw `savings_targets` table row (snake_case). Internal to repos. */
export interface SavingsTargetRow {
  id: string;
  name: string;
  description: string | null;
  target_amount_minor: number;
  currency: string;
  target_date: string | null;
  status: string;
  synced: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const savingsTargetRowToDomain = (
  row: SavingsTargetRow
): SavingsTarget => ({
  id: row.id,
  name: row.name,
  description: row.description,
  targetAmountMinor: row.target_amount_minor,
  currency: row.currency,
  targetDate: row.target_date,
  status: row.status as SavingsTargetStatus,
  synced: row.synced === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
});

/**
 * An explicitly recorded contribution toward a savings target. The
 * target's currency is inherited — a contribution has no currency of
 * its own and can never disagree with its target.
 */
export interface SavingsContribution {
  id: string;
  targetId: string;
  /** Integer minor units — positive safe integer. */
  amountMinor: number;
  /** Real calendar date (YYYY-MM-DD). */
  contributionDate: string;
  description: string | null;
  synced: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Raw `savings_contributions` table row (snake_case). */
export interface SavingsContributionRow {
  id: string;
  target_id: string;
  amount_minor: number;
  contribution_date: string;
  description: string | null;
  synced: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const savingsContributionRowToDomain = (
  row: SavingsContributionRow
): SavingsContribution => ({
  id: row.id,
  targetId: row.target_id,
  amountMinor: row.amount_minor,
  contributionDate: row.contribution_date,
  description: row.description,
  synced: row.synced === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
});

/**
 * A savings target joined with totals derived from its ACTIVE
 * contributions only. `remainingMinor` may be NEGATIVE when the user
 * oversaves — the real figure is never clamped. Progress fields are
 * derived at read time and never persisted.
 */
export interface SavingsTargetProgress {
  target: SavingsTarget;
  totalSavedMinor: number;
  /** targetAmountMinor - totalSavedMinor; negative when oversaved. */
  remainingMinor: number;
  /** max(totalSavedMinor - targetAmountMinor, 0). */
  oversavedMinor: number;
  /** Integer-derived percentage for presentation (e.g. 35, 106). */
  progressPercent: number;
  /** Count of non-deleted contributions. */
  contributionCount: number;
  /** totalSavedMinor >= targetAmountMinor. */
  isTargetReached: boolean;
}

/** Outbox payload contracts (Phase 2.6). Versioned like budgets. */
export interface SavingsTargetOutboxPayload {
  version: 1;
  entity: 'savings_target';
  target: SavingsTarget;
}

export interface SavingsContributionOutboxPayload {
  version: 1;
  entity: 'savings_contribution';
  contribution: SavingsContribution;
}

/**
 * One page of transaction-history results (Phase 2.7). `nextCursor`
 * is an opaque keyset token for the following page — null means the
 * end of results has been reached.
 */
export interface TransactionHistoryPage {
  items: Transaction[];
  nextCursor: string | null;
}

/**
 * One expense category's share of a currency's monthly spending.
 * `sharePercent` is a presentation value derived from persisted
 * totals — never stored.
 */
export interface ExpenseCategoryShare {
  category: string;
  totalMinor: number;
  /** Integer-derived percent of that currency's total expenses. */
  sharePercent: number;
}

/**
 * Expense-category breakdown for one currency in one month. Currencies
 * are never combined; `currency: null` is the explicit unknown group.
 */
export interface CurrencyExpenseBreakdown {
  currency: string | null;
  totalMinor: number;
  categories: ExpenseCategoryShare[];
}
