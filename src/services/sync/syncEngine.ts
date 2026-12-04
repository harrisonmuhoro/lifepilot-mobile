import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import type {
  SyncConflictRecord,
  SyncCursorRecord,
  SyncOutboxRecord,
} from '../../types/database';
import { generateUUID } from '../../utils/uuid';
import { logger } from '../../utils/logger';
import { Config } from '../../constants/config';
import { getDatabase } from '../../database/sqlite';
import { ApiError } from '../api/apiErrors';
import type {
  SyncEntityType,
  SyncPullChange,
  SyncPullResponse,
  SyncPushOperation,
  SyncPushResponse,
  SyncPushResult,
} from '../api/apiTypes';
import { taskRowToDomain, type TaskRow } from '../../features/planner/types';
import {
  transactionRowToDomain,
  type TransactionRow,
} from '../../features/finance/types';
import { useAuthStore } from '../../stores/authStore';
import { useSyncStore } from '../../stores/syncStore';
import { useConflictStore } from '../../stores/conflictStore';
import { syncApi, type SyncApi } from './syncApi';

const TAG = 'SyncEngine';

/** Server caps a push batch at 500 operations (SyncController validation). */
const PUSH_BATCH_SIZE = 500;
const MAX_PUSH_BATCHES_PER_RUN = 10;
const PULL_PAGE_SIZE = 500;
const MAX_PULL_PAGES_PER_RUN = 100;
/** sync_cursor row key — the server cursor is global across entity types. */
const CURSOR_ENTITY_TYPE = '__global__';

const TABLE_FOR: Record<SyncEntityType, 'tasks' | 'transactions'> = {
  task: 'tasks',
  transaction: 'transactions',
};

const isSyncEntityType = (value: string): value is SyncEntityType =>
  value === 'task' || value === 'transaction';

/**
 * Server entity snapshot (camelCase, spec §3.2) → local snake_case
 * column values. `userId` is deliberately dropped — tenancy is implied
 * by the single-account local database (D7 wipes on account switch).
 */
const entityToColumns = (
  entityType: SyncEntityType,
  entity: Record<string, unknown>
): Record<string, unknown> => {
  const base: Record<string, unknown> = {
    id: entity.id,
    revision: Number(entity.revision ?? 0),
    synced: 1,
    created_at: entity.createdAt ?? null,
    updated_at: entity.updatedAt ?? null,
    deleted_at: entity.deletedAt ?? null,
  };

  if (entityType === 'task') {
    return {
      ...base,
      title: entity.title ?? '',
      description: entity.description ?? null,
      status: entity.status ?? 'pending',
      priority: entity.priority ?? 'medium',
      due_date: entity.dueDate ?? null,
      due_time: entity.dueTime ?? null,
      completed_at: entity.completedAt ?? null,
    };
  }

  return {
    ...base,
    amount_minor: entity.amountMinor ?? 0,
    type: entity.type ?? 'expense',
    category: entity.category ?? '',
    description: entity.description ?? null,
    date: entity.date ?? '',
    currency: entity.currency ?? null,
  };
};

export interface SyncRunResult {
  ran: boolean;
  skipped: boolean;
  pushed: number;
  pulled: number;
  fatal: 'auth' | 'transport' | 'error' | null;
}

const SKIPPED: SyncRunResult = {
  ran: false,
  skipped: true,
  pushed: 0,
  pulled: 0,
  fatal: null,
};

/**
 * Phase 3 sync engine (PHASE_3_SYNC_SPEC.md §1–§5, increments 3.3–3.5).
 *
 * Push: drains the outbox in rowid order for task/transaction only,
 * computing each operation's `expected_revision` from the local
 * server-revision chain (CREATE→1, then +1 per predicted apply). The
 * server remains the sole authority on revisions — the client only
 * predicts within its own causally-ordered batch.
 *
 * Pull: applies sync_events in seq order into local rows, guarded by
 * (a) pending outbox ops for the entity and (b) incoming revision >
 * local revision, so remote state can never silently clobber unsynced
 * local intent.
 *
 * Conflicts are never auto-resolved: stale_revision / already_exists /
 * not_found / forbidden results become sync_conflicts rows resolved
 * explicitly by the user (D3/D4).
 */
export class SyncEngine {
  private running = false;

  constructor(
    private readonly db: SQLiteDatabase,
    private readonly api: SyncApi = syncApi
  ) {}

  async syncNow(): Promise<SyncRunResult> {
    const auth = useAuthStore.getState();
    if (
      this.running ||
      auth.isDemoMode ||
      !auth.isAuthenticated ||
      !Config.enableOfflineSync
    ) {
      return SKIPPED;
    }

    this.running = true;
    const outbox = new SyncOutboxRepository(this.db);
    const result: SyncRunResult = {
      ran: true,
      skipped: false,
      pushed: 0,
      pulled: 0,
      fatal: null,
    };

    try {
      useSyncStore.getState().setSyncStatus('syncing');

      // Push first: our writes land before we pull, so the pull reflects
      // the freshest server state including our own just-applied ops.
      const push = await this.pushPending(outbox);
      result.pushed = push.attempted;
      if (push.fatal) {
        result.fatal = push.fatal;
        this.setSyncError(push.fatal);
        return result;
      }

      const pull = await this.pullAll(outbox);
      result.pulled = pull.applied;
      if (pull.fatal) {
        result.fatal = pull.fatal;
        this.setSyncError(pull.fatal);
        return result;
      }

      // Badge counts only ops the engine will actually push; deferred
      // local-only rows (budget/savings) get their own counter (D2).
      const [pending, localOnly] = await Promise.all([
        outbox.countSyncablePending(),
        outbox.countDeferredPending(),
      ]);
      useSyncStore.getState().setPendingCount(pending);
      useSyncStore.getState().setLocalOnlyCount(localOnly);
      useSyncStore.getState().setLastSyncedAt(new Date().toISOString());
      await useConflictStore.getState().refresh();
      return result;
    } catch (error) {
      logger.error(TAG, 'Sync run failed', error);
      result.fatal = 'error';
      useSyncStore
        .getState()
        .setSyncStatus(
          'error',
          error instanceof Error ? error.message : 'Sync failed'
        );
      return result;
    } finally {
      this.running = false;
    }
  }

  // ------------------------------------------------------------------
  // Push
  // ------------------------------------------------------------------

  private async pushPending(outbox: SyncOutboxRepository): Promise<{
    fatal: 'auth' | 'transport' | null;
    attempted: number;
  }> {
    let attempted = 0;

    for (let batch = 0; batch < MAX_PUSH_BATCHES_PER_RUN; batch++) {
      const ops = await outbox.getPendingPushOps(PUSH_BATCH_SIZE);
      if (ops.length === 0) {
        return { fatal: null, attempted };
      }
      attempted += ops.length;

      const requestOps = await this.buildPushRequest(ops, outbox);
      if (requestOps.length === 0) {
        continue;
      }

      let response: SyncPushResponse;
      try {
        response = await this.api.push(requestOps);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return { fatal: 'auth', attempted };
        }
        // Network/5xx/422: ops stay pending and are retried on the next
        // trigger — push replay is safe via client_mutation_id.
        logger.warn(TAG, 'Push request failed — ops remain pending', error);
        return { fatal: 'transport', attempted };
      }

      await this.applyPushResults(response.results, ops, outbox);
    }

    return { fatal: null, attempted };
  }

  /**
   * Converts outbox rows into wire operations. Ops are grouped per
   * entity in rowid order; `expected_revision` is predicted from the
   * local server-revision chain so a CREATE→UPDATE→DELETE sequence in
   * one batch carries 1, 2, 3… as the server will assign them.
   * Locally-impossible ops (UPDATE/DELETE with no local row) are
   * dead-lettered instead of being sent to fail remotely.
   */
  private async buildPushRequest(
    ops: SyncOutboxRecord[],
    outbox: SyncOutboxRepository
  ): Promise<SyncPushOperation[]> {
    const revisions = await this.getEntityRevisions(ops);

    const groups = new Map<string, SyncOutboxRecord[]>();
    for (const op of ops) {
      const key = `${op.entity_type}:${op.entity_id}`;
      const group = groups.get(key);
      if (group) {
        group.push(op);
      } else {
        groups.set(key, [op]);
      }
    }

    const requestOps: SyncPushOperation[] = [];

    for (const group of groups.values()) {
      const first = group[0];
      if (!first || !isSyncEntityType(first.entity_type)) {
        continue;
      }
      const key = `${first.entity_type}:${first.entity_id}`;
      const hasCreate = group.some((op) => op.operation === 'CREATE');
      const localRevision = revisions.get(key) ?? null;

      if (!hasCreate && localRevision === null) {
        for (const op of group) {
          await outbox.markDeadLetter(op.id, 'Local entity missing');
        }
        continue;
      }

      // CREATE yields server revision 1; each subsequent predicted apply
      // increments by exactly 1 (spec §1.1).
      let expected = hasCreate ? 0 : (localRevision ?? 0);

      for (const op of group) {
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(op.payload) as Record<string, unknown>;
        } catch {
          await outbox.markDeadLetter(op.id, 'Corrupt outbox payload');
          continue;
        }

        const request: SyncPushOperation = {
          client_mutation_id: op.id,
          entity_type: first.entity_type,
          entity_id: op.entity_id,
          operation: op.operation,
          client_timestamp: op.client_timestamp,
          payload,
        };

        if (op.operation === 'CREATE') {
          expected = 1;
        } else {
          request.expected_revision = expected;
          expected += 1;
        }
        requestOps.push(request);
      }
    }

    return requestOps;
  }

  private async getEntityRevisions(
    ops: SyncOutboxRecord[]
  ): Promise<Map<string, number>> {
    const idsByType = new Map<SyncEntityType, Set<string>>();
    for (const op of ops) {
      if (!isSyncEntityType(op.entity_type)) {
        continue;
      }
      let set = idsByType.get(op.entity_type);
      if (!set) {
        set = new Set();
        idsByType.set(op.entity_type, set);
      }
      set.add(op.entity_id);
    }

    const revisions = new Map<string, number>();
    for (const [type, ids] of idsByType) {
      const idList = [...ids];
      const placeholders = idList.map(() => '?').join(',');
      const rows = await this.db.getAllAsync<{ id: string; revision: number }>(
        `SELECT id, revision FROM ${TABLE_FOR[type]}
         WHERE id IN (${placeholders});`,
        idList
      );
      for (const row of rows) {
        revisions.set(`${type}:${row.id}`, row.revision);
      }
    }
    return revisions;
  }

  private async applyPushResults(
    results: SyncPushResult[],
    ops: SyncOutboxRecord[],
    outbox: SyncOutboxRepository
  ): Promise<void> {
    const byId = new Map(ops.map((op) => [op.id, op]));

    for (const result of results) {
      if (!result.client_mutation_id) {
        continue;
      }
      const op = byId.get(result.client_mutation_id);
      if (!op || !isSyncEntityType(op.entity_type)) {
        continue;
      }

      if (result.status === 'applied' || result.status === 'duplicate') {
        await outbox.removeCompleted(op.id);
        const revision = result.entity?.revision;
        if (typeof revision === 'number') {
          await this.setLocalRevision(op.entity_type, op.entity_id, revision);
        }
      } else if (result.status === 'conflict') {
        // The op is terminal — superseded by server state or impossible.
        // It is removed from the outbox and surfaced for explicit
        // resolution; it is never silently retried or auto-merged.
        await outbox.removeCompleted(op.id);
        await this.recordConflict(op, result);
        if (result.conflict?.reason === 'not_found') {
          // Edit-vs-delete: the tombstone wins (D3/D4).
          await this.applyRemoteTombstone(op.entity_type, op.entity_id);
        }
      } else {
        // rejected → retryable failure; attempts increment inside
        // updateStatus and dead-letter at 5 (spec §1.5).
        await outbox.updateStatus(
          op.id,
          'failed',
          this.summarizeErrors(result.errors)
        );
      }
    }
  }

  private summarizeErrors(
    errors: Record<string, string[]> | null | undefined
  ): string {
    if (!errors) {
      return 'Rejected by server';
    }
    return JSON.stringify(errors).slice(0, 500);
  }

  private async setLocalRevision(
    entityType: SyncEntityType,
    entityId: string,
    revision: number
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE ${TABLE_FOR[entityType]} SET revision = ? WHERE id = ?;`,
      [revision, entityId]
    );
  }

  private async applyRemoteTombstone(
    entityType: SyncEntityType,
    entityId: string
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE ${TABLE_FOR[entityType]}
       SET deleted_at = COALESCE(deleted_at, ?), synced = 1
       WHERE id = ?;`,
      [new Date().toISOString(), entityId]
    );
  }

  // ------------------------------------------------------------------
  // Pull
  // ------------------------------------------------------------------

  private async pullAll(outbox: SyncOutboxRepository): Promise<{
    fatal: 'auth' | 'transport' | null;
    applied: number;
  }> {
    let cursor = (await this.getCursor()) ?? '0';
    let applied = 0;

    for (let page = 0; page < MAX_PULL_PAGES_PER_RUN; page++) {
      let response: SyncPullResponse;
      try {
        response = await this.api.pull(cursor, PULL_PAGE_SIZE);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 409 &&
          error.code === 'cursor_invalid'
        ) {
          // Server was reset/restored — wipe synced rows (pending outbox
          // ops are preserved) and re-pull from a snapshot (spec §3.2).
          logger.warn(TAG, 'Sync cursor invalid — performing full resync');
          await this.resetForResync();
          cursor = '0';
          continue;
        }
        if (error instanceof ApiError && error.status === 401) {
          return { fatal: 'auth', applied };
        }
        logger.warn(TAG, 'Pull request failed', error);
        return { fatal: 'transport', applied };
      }

      // Entities with pending outbox work are skipped — their pending
      // push will surface any genuine divergence as an explicit conflict.
      const pendingTasks = await outbox.getPendingEntityIds('task');
      const pendingTransactions =
        await outbox.getPendingEntityIds('transaction');
      const pendingFor = (type: SyncEntityType): Set<string> =>
        type === 'task' ? pendingTasks : pendingTransactions;

      for (const change of response.changes) {
        if (
          !isSyncEntityType(change.entity_type) ||
          pendingFor(change.entity_type).has(change.entity_id)
        ) {
          continue;
        }
        if (await this.applyRemoteChange(change)) {
          applied += 1;
        }
      }

      cursor = response.cursor;
      await this.setCursor(cursor);
      if (!response.has_more) {
        return { fatal: null, applied };
      }
    }

    return { fatal: null, applied };
  }

  /**
   * Applies one pulled change. Guards: incoming revision must exceed the
   * local revision (server revisions are monotonic per entity), so
   * out-of-order or duplicate deliveries are harmless.
   */
  private async applyRemoteChange(change: SyncPullChange): Promise<boolean> {
    const table = TABLE_FOR[change.entity_type];
    const local = await this.db.getFirstAsync<{
      revision: number;
    }>(`SELECT revision FROM ${table} WHERE id = ?;`, [change.entity_id]);

    if (local && change.revision <= local.revision) {
      return false;
    }

    const columns = entityToColumns(change.entity_type, change.entity);
    if (change.operation === 'DELETE' && !columns.deleted_at) {
      columns.deleted_at = new Date().toISOString();
    }
    await this.upsertEntity(change.entity_type, columns);
    return true;
  }

  /** Server camelCase entity → local snake_case column values. */
  private upsertEntity(
    entityType: SyncEntityType,
    columns: Record<string, unknown>
  ): Promise<{ lastInsertRowId: number; changes: number }> {
    const table = TABLE_FOR[entityType];
    const keys = Object.keys(columns);
    const placeholders = keys.map(() => '?').join(',');
    const updates = keys
      .filter((key) => key !== 'id')
      .map((key) => `${key} = excluded.${key}`)
      .join(', ');

    return this.db.runAsync(
      `INSERT INTO ${table} (${keys.join(', ')})
       VALUES (${placeholders})
       ON CONFLICT(id) DO UPDATE SET ${updates};`,
      keys.map((key) => columns[key] as SQLiteBindValue)
    );
  }

  /**
   * Invalid-cursor recovery (spec §3.2): remove synced domain rows while
   * preserving every entity that still has pending outbox work — those
   * rows re-push and re-converge. Cursors are cleared so the next pull
   * is a full snapshot.
   */
  private async resetForResync(): Promise<void> {
    for (const [entityType, table] of Object.entries(TABLE_FOR) as [
      SyncEntityType,
      'tasks' | 'transactions',
    ][]) {
      await this.db.runAsync(
        `DELETE FROM ${table}
         WHERE id NOT IN (
           SELECT entity_id FROM sync_outbox
           WHERE entity_type = ?
             AND status IN ('pending', 'in_progress', 'failed')
             AND attempts < 5
         );`,
        [entityType]
      );
    }
    await this.db.runAsync('DELETE FROM sync_cursor;');
  }

  private async getCursor(): Promise<string | null> {
    const row = await this.db.getFirstAsync<SyncCursorRecord>(
      'SELECT * FROM sync_cursor WHERE entity_type = ?;',
      [CURSOR_ENTITY_TYPE]
    );
    return row?.last_cursor ?? null;
  }

  private async setCursor(cursor: string): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO sync_cursor (entity_type, last_cursor, last_sync_at)
       VALUES (?, ?, ?)
       ON CONFLICT(entity_type) DO UPDATE SET
         last_cursor = excluded.last_cursor,
         last_sync_at = excluded.last_sync_at;`,
      [CURSOR_ENTITY_TYPE, cursor, new Date().toISOString()]
    );
  }

  // ------------------------------------------------------------------
  // Conflicts (D3/D4 — explicit resolution only)
  // ------------------------------------------------------------------

  private async recordConflict(
    op: SyncOutboxRecord,
    result: SyncPushResult
  ): Promise<void> {
    const now = new Date().toISOString();
    // One open conflict per entity — a newer conflict supersedes an
    // older unresolved one for the same entity.
    await this.db.runAsync(
      `DELETE FROM sync_conflicts
       WHERE entity_type = ? AND entity_id = ? AND status = 'pending';`,
      [op.entity_type, op.entity_id]
    );

    const record: SyncConflictRecord = {
      id: generateUUID(),
      entity_type: op.entity_type,
      entity_id: op.entity_id,
      reason: result.conflict?.reason ?? 'unknown',
      server_record: result.conflict?.server_record
        ? JSON.stringify(result.conflict.server_record)
        : result.entity
          ? JSON.stringify(result.entity)
          : null,
      local_snapshot: await this.localSnapshot(op.entity_type, op.entity_id),
      outbox_id: op.id,
      status: 'pending',
      resolution: null,
      created_at: now,
      updated_at: now,
    };

    await this.db.runAsync(
      `INSERT INTO sync_conflicts (
        id, entity_type, entity_id, reason, server_record,
        local_snapshot, outbox_id, status, resolution,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        record.id,
        record.entity_type,
        record.entity_id,
        record.reason,
        record.server_record,
        record.local_snapshot,
        record.outbox_id,
        record.status,
        record.resolution,
        record.created_at,
        record.updated_at,
      ]
    );
  }

  /** Current local entity as a JSON snapshot for conflict display. */
  private async localSnapshot(
    entityType: string,
    entityId: string
  ): Promise<string | null> {
    if (!isSyncEntityType(entityType)) {
      return null;
    }
    const table = TABLE_FOR[entityType];
    const row =
      entityType === 'task'
        ? await this.db.getFirstAsync<TaskRow>(
            `SELECT * FROM ${table} WHERE id = ?;`,
            [entityId]
          )
        : await this.db.getFirstAsync<TransactionRow>(
            `SELECT * FROM ${table} WHERE id = ?;`,
            [entityId]
          );
    if (!row) {
      return null;
    }
    const domain =
      entityType === 'task'
        ? taskRowToDomain(row as TaskRow)
        : transactionRowToDomain(row as TransactionRow);
    return JSON.stringify({
      ...(domain as unknown as Record<string, unknown>),
      revision: (row as { revision: number }).revision,
    });
  }

  /**
   * Explicit conflict resolution (spec §1.5, D3/D4):
   * - keep_mine → re-enqueue the CURRENT local state as a fresh UPDATE
   *   (or DELETE for tombstoned rows); expected_revision is recomputed
   *   at push time, so it is always fresh.
   * - use_server → overwrite local state with the recorded server
   *   record (revision-guarded); absent record means remote delete.
   * - dismissed → acknowledge informational conflicts (forbidden).
   */
  async resolveConflict(
    conflictId: string,
    resolution: 'keep_mine' | 'use_server' | 'dismissed'
  ): Promise<void> {
    const conflict = await this.db.getFirstAsync<SyncConflictRecord>(
      `SELECT * FROM sync_conflicts WHERE id = ? AND status = 'pending';`,
      [conflictId]
    );
    if (!conflict || !isSyncEntityType(conflict.entity_type)) {
      return;
    }

    const entityType = conflict.entity_type;
    const outbox = new SyncOutboxRepository(this.db);

    if (resolution === 'keep_mine') {
      const snapshot = await this.localSnapshot(entityType, conflict.entity_id);
      if (snapshot) {
        const domain = JSON.parse(snapshot) as Record<string, unknown>;
        const payload = {
          version: 1,
          entity: entityType,
          [entityType === 'task' ? 'task' : 'transaction']: domain,
        };
        await outbox.enqueue({
          entityType,
          entityId: conflict.entity_id,
          operation: domain.deletedAt ? 'DELETE' : 'UPDATE',
          payload,
        });
      }
    } else if (resolution === 'use_server') {
      if (conflict.server_record) {
        const serverEntity = JSON.parse(conflict.server_record) as Record<
          string,
          unknown
        >;
        await this.applyRemoteChange({
          seq: null,
          entity_type: entityType,
          entity_id: conflict.entity_id,
          revision: Number(serverEntity.revision ?? 0),
          operation: serverEntity.deletedAt ? 'DELETE' : 'UPSERT',
          entity: serverEntity,
        });
      } else {
        // not_found / forbidden without a record → tombstone wins.
        await this.applyRemoteTombstone(entityType, conflict.entity_id);
      }
    }

    await useConflictStore.getState().markResolved(conflictId, resolution);

    if (resolution === 'keep_mine') {
      scheduleSync();
    }
  }

  private setSyncError(fatal: 'auth' | 'transport'): void {
    if (fatal === 'auth') {
      useSyncStore
        .getState()
        .setSyncStatus('error', 'Session expired — sign in again to sync');
    } else {
      useSyncStore
        .getState()
        .setSyncStatus('error', 'Offline — changes queued, will retry');
    }
  }
}

// ----------------------------------------------------------------------
// Module singleton + triggers (foreground-only per D8)
// ----------------------------------------------------------------------

let engineInstance: SyncEngine | null = null;

export const getSyncEngine = async (): Promise<SyncEngine> => {
  if (!engineInstance) {
    engineInstance = new SyncEngine(await getDatabase());
  }
  return engineInstance;
};

/** Test hook — injects an engine backed by a test database/API. */
export const setSyncEngineForTesting = (engine: SyncEngine | null) => {
  engineInstance = engine;
};

export const syncNow = async (): Promise<SyncRunResult> => {
  const engine = await getSyncEngine();
  return engine.syncNow();
};

export const resolveSyncConflict = async (
  conflictId: string,
  resolution: 'keep_mine' | 'use_server' | 'dismissed'
): Promise<void> => {
  const engine = await getSyncEngine();
  return engine.resolveConflict(conflictId, resolution);
};

let scheduledSync: ReturnType<typeof setTimeout> | null = null;

/** Debounced post-mutation / connectivity trigger (spec §7.6). */
export const scheduleSync = (delayMs = 2000): void => {
  if (scheduledSync) {
    clearTimeout(scheduledSync);
  }
  scheduledSync = setTimeout(() => {
    scheduledSync = null;
    void syncNow().catch((error) =>
      logger.warn(TAG, 'Scheduled sync failed', error)
    );
  }, delayMs);
};
