import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 006: Savings targets and contributions (Phase 2.6).
 *
 * `savings_targets` — a named financial goal: target amount in integer
 * minor units, one explicit currency (NOT NULL, default KES at the
 * application layer), optional target date, explicit lifecycle status
 * (active/completed/archived), soft deletion.
 *
 * `savings_contributions` — explicitly recorded amounts toward a
 * target. This is the ONLY source of truth for progress: savings are
 * never inferred from income, expenses, net cash flow or unspent
 * budgets. Each row references its target via a real FOREIGN KEY
 * (enforced — the database enables PRAGMA foreign_keys = ON).
 * Currency is deliberately NOT stored per contribution: it is
 * inherited from the target, so a contribution can never disagree
 * with its target's currency.
 *
 * Indexes:
 * - `idx_savings_targets_status` — list targets by lifecycle status
 *   (the only target read pattern besides id lookup, which the PK
 *   covers).
 * - `idx_savings_contributions_target` — progress aggregation and
 *   per-target history (target_id, contribution_date DESC ordering
 *   is served by scanning this index).
 * - `idx_savings_contributions_target_active` — the progress SUM/COUNT
 *   only touches non-deleted rows.
 */
export const migration006: Migration = {
  version: 6,
  name: 'savings_targets',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS savings_targets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        target_amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        target_date TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        synced INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS savings_contributions (
        id TEXT PRIMARY KEY,
        target_id TEXT NOT NULL
          REFERENCES savings_targets(id),
        amount_minor INTEGER NOT NULL,
        contribution_date TEXT NOT NULL,
        description TEXT,
        synced INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_savings_targets_status
        ON savings_targets(status)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_savings_contributions_target
        ON savings_contributions(target_id, contribution_date DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_savings_contributions_target_active
        ON savings_contributions(target_id)
        WHERE deleted_at IS NULL;
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      DROP INDEX IF EXISTS idx_savings_contributions_target_active;
      DROP INDEX IF EXISTS idx_savings_contributions_target;
      DROP INDEX IF EXISTS idx_savings_targets_status;
      DROP TABLE IF EXISTS savings_contributions;
      DROP TABLE IF EXISTS savings_targets;
    `);
  },
};
