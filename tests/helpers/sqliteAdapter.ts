import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Shared test helper: a real SQLite database backed by better-sqlite3,
 * wrapped to conform to the Expo SQLiteDatabase interface used by
 * production code. Gives tests real transaction/constraint behavior.
 */
export function createRealSQLiteAdapter(filePath: string = ':memory:'): {
  expoDb: SQLiteDatabase;
  nativeDb: InstanceType<typeof Database>;
} {
  const nativeDb = new Database(filePath);
  nativeDb.pragma('journal_mode = WAL');
  nativeDb.pragma('foreign_keys = ON');

  const expoDb: SQLiteDatabase = {
    execAsync: async (sql: string): Promise<void> => {
      nativeDb.exec(sql);
    },
    getAllAsync: async <T>(
      sql: string,
      params: unknown[] = []
    ): Promise<T[]> => {
      const stmt = nativeDb.prepare(sql);
      return stmt.all(...params) as T[];
    },
    getFirstAsync: async <T>(
      sql: string,
      params: unknown[] = []
    ): Promise<T | null> => {
      const stmt = nativeDb.prepare(sql);
      const row = stmt.get(...params);
      return (row as T) ?? null;
    },
    runAsync: async (sql: string, params: unknown[] = []) => {
      const stmt = nativeDb.prepare(sql);
      const info = stmt.run(...params);
      return {
        lastInsertRowId: Number(info.lastInsertRowid),
        changes: info.changes,
      };
    },
    closeAsync: async () => {
      nativeDb.close();
    },
  } as unknown as SQLiteDatabase;

  return { expoDb, nativeDb };
}
