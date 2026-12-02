/// <reference types="node" />
import type { SQLiteDatabase } from 'expo-sqlite';

// Test-only escape hatch: better-sqlite3 ships no prebuilt binary for
// every Node version/platform (e.g. Node 26 on Windows without build
// tools), so tests fall back to the SQLite engine built into Node
// (`node:sqlite`). Both drivers are real SQLite — the fallback exists
// only so the suite can run where the native module cannot be built.
declare const require: (id: string) => unknown;

/** Minimal statement surface used by tests and the expoDb wrapper. */
export interface NativeStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): {
    changes: number;
    lastInsertRowid: number;
  };
}

/** Minimal database surface used by tests (prepare/exec/close). */
export interface NativeDb {
  exec(sql: string): void;
  prepare(sql: string): NativeStatement;
  close(): void;
}

type BetterSqlite3Ctor = new (filePath: string) => NativeDb;

const loadBetterSqlite3 = (): BetterSqlite3Ctor | null => {
  try {
    const Database = require('better-sqlite3') as BetterSqlite3Ctor;
    return Database;
  } catch {
    return null;
  }
};

interface NodeSqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
}

interface NodeSqliteDb {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

const loadNodeSqlite = (): (new (filePath: string) => NodeSqliteDb) | null => {
  try {
    const sqlite = require('node:sqlite') as {
      DatabaseSync: new (filePath: string) => NodeSqliteDb;
    };
    return sqlite.DatabaseSync;
  } catch {
    return null;
  }
};

const openNativeDb = (filePath: string): NativeDb => {
  const BetterSqlite3 = loadBetterSqlite3();
  if (BetterSqlite3) {
    return new BetterSqlite3(filePath);
  }

  const DatabaseSync = loadNodeSqlite();
  if (DatabaseSync) {
    const db = new DatabaseSync(filePath);
    return {
      exec: (sql) => db.exec(sql),
      prepare: (sql) => {
        const stmt = db.prepare(sql);
        return {
          all: (...params) => stmt.all(...params),
          get: (...params) => stmt.get(...params),
          run: (...params) => {
            const info = stmt.run(...params);
            return {
              changes: Number(info.changes),
              lastInsertRowid: Number(info.lastInsertRowid),
            };
          },
        };
      },
      close: () => db.close(),
    };
  }

  throw new Error(
    'No usable SQLite driver for tests: better-sqlite3 failed to load and node:sqlite is unavailable.'
  );
};

/**
 * Shared test helper: a real SQLite database (better-sqlite3 when its
 * native binding is available, otherwise Node's built-in node:sqlite),
 * wrapped to conform to the Expo SQLiteDatabase interface used by
 * production code. Gives tests real transaction/constraint behavior.
 */
export function createRealSQLiteAdapter(filePath: string = ':memory:'): {
  expoDb: SQLiteDatabase;
  nativeDb: NativeDb;
} {
  const nativeDb = openNativeDb(filePath);
  nativeDb.exec('PRAGMA journal_mode = WAL;');
  nativeDb.exec('PRAGMA foreign_keys = ON;');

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
        lastInsertRowId: info.lastInsertRowid,
        changes: info.changes,
      };
    },
    closeAsync: async () => {
      nativeDb.close();
    },
  } as unknown as SQLiteDatabase;

  return { expoDb, nativeDb };
}
