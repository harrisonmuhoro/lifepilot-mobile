import type { SQLiteDatabase } from 'expo-sqlite';

export interface Migration {
  version: number;
  name: string;
  up: (db: SQLiteDatabase) => Promise<void>;
  down?: (db: SQLiteDatabase) => Promise<void>;
}

export interface SchemaMigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

export type SyncOperationType = 'CREATE' | 'UPDATE' | 'DELETE';
export type SyncStatus = 'pending' | 'in_progress' | 'failed' | 'synced';

export interface SyncOutboxRecord {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: SyncOperationType;
  payload: string; // JSON string
  client_timestamp: string;
  attempts: number;
  status: SyncStatus;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncCursorRecord {
  entity_type: string;
  last_cursor: string | null;
  last_sync_at: string;
}

export type SyncConflictStatus = 'pending' | 'resolved';
export type SyncConflictResolution =
  | 'keep_mine'
  | 'use_server'
  | 'dismissed';

/**
 * A push/pull conflict awaiting explicit user resolution (D3/D4 — no
 * silent last-write-wins). `server_record`/`local_snapshot` are JSON.
 */
export interface SyncConflictRecord {
  id: string;
  entity_type: string;
  entity_id: string;
  reason: string;
  server_record: string | null;
  local_snapshot: string | null;
  outbox_id: string | null;
  status: SyncConflictStatus;
  resolution: SyncConflictResolution | null;
  created_at: string;
  updated_at: string;
}

export interface DatabaseState {
  isInitialized: boolean;
  isLoading: boolean;
  currentVersion: number;
  error: Error | null;
}
