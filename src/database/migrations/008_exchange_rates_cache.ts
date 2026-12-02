import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 008: Exchange-rate cache (KES estimate display).
 *
 * Single-row table caching the latest fetched USD-base exchange rates
 * as JSON, so KES-equivalent estimates remain available offline after
 * the first successful fetch. This is a display cache only — it never
 * feeds totals, budgets, or any financial calculation.
 */
export const migration008: Migration = {
  version: 8,
  name: 'exchange_rates_cache',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS exchange_rates_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        base_currency TEXT NOT NULL,
        rates_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      DROP TABLE IF EXISTS exchange_rates_cache;
    `);
  },
};
