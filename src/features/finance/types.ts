import type {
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

export type { TransactionCreateInput };
