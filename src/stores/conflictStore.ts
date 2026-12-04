import { create } from 'zustand';
import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncConflictRecord, SyncConflictResolution } from '../types/database';
import { getDatabase } from '../database/sqlite';
import { logger } from '../utils/logger';

const TAG = 'ConflictStore';

interface ConflictState {
  conflicts: SyncConflictRecord[];
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Marks a conflict resolved after the engine applied the choice. */
  markResolved: (
    id: string,
    resolution: SyncConflictResolution
  ) => Promise<void>;
  reset: () => void;
}

/**
 * Pending sync conflicts awaiting explicit user resolution (D3/D4).
 * Pure state + DB reads — resolution logic lives in SyncEngine so this
 * store never imports the engine (no cycle).
 */
export const useConflictStore = create<ConflictState>((set) => ({
  conflicts: [],
  isLoading: false,
  error: null,

  refresh: async () => {
    set({ isLoading: true, error: null });
    try {
      const db: SQLiteDatabase = await getDatabase();
      const rows = await db.getAllAsync<SyncConflictRecord>(
        `SELECT * FROM sync_conflicts
         WHERE status = 'pending'
         ORDER BY created_at ASC;`
      );
      set({ conflicts: rows, isLoading: false });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load conflicts';
      logger.error(TAG, 'Failed to refresh conflicts', err);
      set({ error: message, isLoading: false });
    }
  },

  markResolved: async (id, resolution) => {
    try {
      const db = await getDatabase();
      const now = new Date().toISOString();
      await db.runAsync(
        `UPDATE sync_conflicts
         SET status = 'resolved', resolution = ?, updated_at = ?
         WHERE id = ?;`,
        [resolution, now, id]
      );
      set((state) => ({
        conflicts: state.conflicts.filter((c) => c.id !== id),
      }));
    } catch (err) {
      logger.error(TAG, `Failed to resolve conflict ${id}`, err);
      throw err;
    }
  },

  reset: () => set({ conflicts: [], isLoading: false, error: null }),
}));
