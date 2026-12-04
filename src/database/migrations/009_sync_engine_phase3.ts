import type { SQLiteDatabase } from 'expo-sqlite';
import { Migration } from '../../types/database';

/**
 * Migration 009: Phase 3 sync engine schema (PHASE_3_SYNC_SPEC.md §1, §6).
 *
 * - `revision` on tasks/transactions: the last server-issued revision.
 *   Existing rows backfill to 1 (spec §1.1); newly created local rows are
 *   inserted with revision = 0 ("no server record yet") by the repositories.
 *   Local mutations never touch this column — only sync writes it.
 * - `sync_conflicts`: pending explicit conflict resolutions (D3/D4). One
 *   open conflict per entity; resolved rows are kept for audit.
 */
export const migration009: Migration = {
  version: 9,
  name: 'sync_engine_phase3',
  up: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      ALTER TABLE tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE transactions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS sync_conflicts (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        server_record TEXT,
        local_snapshot TEXT,
        outbox_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        resolution TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status
        ON sync_conflicts(status, created_at);

      CREATE INDEX IF NOT EXISTS idx_sync_conflicts_entity
        ON sync_conflicts(entity_type, entity_id);
    `);
  },
  down: async (db: SQLiteDatabase): Promise<void> => {
    await db.execAsync(`
      DROP TABLE IF EXISTS sync_conflicts;
      ALTER TABLE tasks DROP COLUMN revision;
      ALTER TABLE transactions DROP COLUMN revision;
    `);
  },
};
