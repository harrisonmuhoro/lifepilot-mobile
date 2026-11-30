import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 003: Transaction currency integrity (Phase 0.1 correction).
 *
 * Context: the originally shipped migration 002 rewrote historical currencies
 * with `CASE WHEN currency = 'USD' OR currency IS NULL THEN 'KES' ...`, which
 * relabeled USD/NULL transactions as KES — a currency relabeling, not a
 * conversion. Migration 002 has been corrected to copy currency verbatim,
 * which protects every database that has NOT yet applied v2 (fresh installs
 * and v1 upgrades; the runner skips already-applied versions).
 *
 * This migration is the corrective checkpoint for ALL databases:
 *   - Known historical currencies (USD, KES, EUR, ...) are preserved
 *     verbatim (normalized to trimmed uppercase only).
 *   - NULL currency is preserved as NULL: an explicitly UNKNOWN historical
 *     currency. It is never silently assumed to be KES (or any other code).
 *     Resolving unknowns is an explicit data-repair/user action, never an
 *     automatic migration guess.
 *   - `currency` keeps DEFAULT 'KES', so KES remains the default for NEW
 *     records while historical values are untouched.
 *   - Integer minor-unit storage (`amount_minor`) is unchanged; no exchange
 *     rates are invented and no amounts are rewritten.
 *
 * KNOWN LIMITATION: on a database that already applied the BUGGY version of
 * migration 002, rows originally USD/NULL were permanently relabeled 'KES'.
 * The original currency is not recoverable from local data (sync was not yet
 * implemented), so this migration intentionally does NOT guess or rewrite
 * those values. Audit finding (Phase 0.1): no install can contain transaction
 * rows — the Finance UI has no working create path and no repository inserts
 * into `transactions` — so affected records do not exist in practice.
 */
export const migration003: Migration = {
  version: 3,
  name: 'transaction_currency_integrity',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS transactions_new (
        id TEXT PRIMARY KEY,
        amount_minor INTEGER NOT NULL,
        type TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT,
        date TEXT NOT NULL,
        currency TEXT DEFAULT 'KES',
        synced INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      INSERT INTO transactions_new (
        id,
        amount_minor,
        type,
        category,
        description,
        date,
        currency,
        synced,
        created_at,
        updated_at,
        deleted_at
      )
      SELECT
        id,
        amount_minor,
        type,
        category,
        description,
        date,
        NULLIF(UPPER(TRIM(COALESCE(currency, ''))), ''),
        synced,
        created_at,
        updated_at,
        deleted_at
      FROM transactions;

      DROP TABLE transactions;

      ALTER TABLE transactions_new RENAME TO transactions;

      CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
      CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS transactions_old (
        id TEXT PRIMARY KEY,
        amount_minor INTEGER NOT NULL,
        type TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT,
        date TEXT NOT NULL,
        currency TEXT DEFAULT 'KES',
        synced INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      INSERT INTO transactions_old (
        id,
        amount_minor,
        type,
        category,
        description,
        date,
        currency,
        synced,
        created_at,
        updated_at,
        deleted_at
      )
      SELECT
        id,
        amount_minor,
        type,
        category,
        description,
        date,
        currency,
        synced,
        created_at,
        updated_at,
        deleted_at
      FROM transactions;

      DROP TABLE transactions;

      ALTER TABLE transactions_old RENAME TO transactions;

      CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
      CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
    `);
  },
};
