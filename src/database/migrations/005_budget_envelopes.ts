import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 005: Budget envelopes (Phase 2.5).
 *
 * Creates the `budgets` table for monthly per-category spending limits.
 *
 * Semantics:
 * - `month` is a YYYY-MM calendar month (Africa/Nairobi convention);
 *   validation lives in the schema layer, the column stores the string.
 * - `category` is restricted to the fixed EXPENSE_CATEGORIES taxonomy by
 *   the application layer — the column itself stays TEXT like
 *   `transactions.category`.
 * - `amount_minor` is INTEGER minor units — never REAL, matching the
 *   transactions table after migration 002.
 * - `currency` is NOT NULL: budgets always name an explicit currency
 *   (default KES at the application layer). NULL-currency transactions
 *   can therefore never be absorbed into a KES budget.
 * - Active identity is unique on (month, category, currency) via a
 *   partial unique index that ignores soft-deleted rows, so a deleted
 *   budget never blocks recreating the same envelope.
 * - No account/wallet columns — a budget is a spending plan, not a
 *   balance.
 *
 * Indexes:
 * - `idx_budgets_month` — the only read pattern (list active budgets
 *   for a month).
 * - The partial unique index doubles as the identity lookup.
 * - `id` is the PRIMARY KEY — no separate id index needed.
 */
export const migration005: Migration = {
  version: 5,
  name: 'budget_envelopes',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS budgets (
        id TEXT PRIMARY KEY,
        month TEXT NOT NULL,
        category TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        synced INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_active_identity
        ON budgets(month, category, currency)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_budgets_month
        ON budgets(month)
        WHERE deleted_at IS NULL;
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      DROP INDEX IF EXISTS idx_budgets_active_identity;
      DROP INDEX IF EXISTS idx_budgets_month;
      DROP TABLE IF EXISTS budgets;
    `);
  },
};
