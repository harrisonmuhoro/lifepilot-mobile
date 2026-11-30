import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 004: Task completion metadata (Phase 1.1).
 *
 * Adds a single nullable `completed_at` column to the existing `tasks`
 * table so completion timestamps survive offline use and future sync.
 * All existing task records, IDs, statuses and timestamps are preserved;
 * existing rows simply have `completed_at = NULL`.
 *
 * Uses ALTER TABLE ADD COLUMN — no table rebuild, no data rewrite.
 */
export const migration004: Migration = {
  version: 4,
  name: 'task_completion_metadata',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      ALTER TABLE tasks ADD COLUMN completed_at TEXT;
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      ALTER TABLE tasks DROP COLUMN completed_at;
    `);
  },
};
