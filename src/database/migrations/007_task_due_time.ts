import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 007: Task due time (Phase 1 closure decision).
 *
 * Adds a single nullable `due_time` column (24-hour "HH:MM") to the
 * existing `tasks` table. Time-of-day was originally deferred to
 * Phase 5, but the product owner approved due times for Phase 1 so
 * reminders can fire at the chosen time instead of a fixed hour.
 * All existing task records are preserved; existing rows simply have
 * `due_time = NULL` (reminders fall back to 09:00).
 *
 * Uses ALTER TABLE ADD COLUMN — no table rebuild, no data rewrite.
 */
export const migration007: Migration = {
  version: 7,
  name: 'task_due_time',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      ALTER TABLE tasks ADD COLUMN due_time TEXT;
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      ALTER TABLE tasks DROP COLUMN due_time;
    `);
  },
};
