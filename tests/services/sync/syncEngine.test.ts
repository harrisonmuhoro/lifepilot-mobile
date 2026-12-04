import type { SQLiteDatabase } from 'expo-sqlite';
import { runMigrations } from '../../../src/database/migrationRunner';
import { migrations } from '../../../src/database/migrations';
import { SyncOutboxRepository } from '../../../src/database/repositories/syncOutboxRepository';
import { SyncEngine } from '../../../src/services/sync/syncEngine';
import { ApiError } from '../../../src/services/api/apiErrors';
import type {
  SyncPullResponse,
  SyncPushOperation,
  SyncPushResponse,
} from '../../../src/services/api/apiTypes';
import type { SyncApi } from '../../../src/services/sync/syncApi';
import { useAuthStore } from '../../../src/stores/authStore';
import { useConflictStore } from '../../../src/stores/conflictStore';
import { useSyncStore } from '../../../src/stores/syncStore';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';

// conflictStore.refresh() resolves getDatabase() — point it at the test DB.
let mockExpoDb: SQLiteDatabase;
jest.mock('../../../src/database/sqlite', () => ({
  getDatabase: jest.fn(async () => mockExpoDb),
  withTransaction: jest.fn(async (_db: unknown, fn: () => Promise<unknown>) =>
    fn()
  ),
}));

const TASK_ID = '11111111-1111-4111-8111-111111111111';

const NOW = '2026-01-01T00:00:00.000Z';

const emptyPull = (cursor = '0'): SyncPullResponse => ({
  cursor,
  has_more: false,
  changes: [],
  server_time: NOW,
});

const serverTask = (over: Record<string, unknown> = {}) => ({
  id: TASK_ID,
  title: 'Server title',
  description: null,
  status: 'pending',
  priority: 'high',
  dueDate: null,
  dueTime: null,
  completedAt: null,
  synced: true,
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  revision: 1,
  userId: 1,
  ...over,
});

const taskPayload = (over: Record<string, unknown> = {}) => ({
  version: 1,
  entity: 'task',
  task: {
    id: TASK_ID,
    title: 'Local title',
    description: null,
    status: 'pending',
    priority: 'medium',
    dueDate: null,
    dueTime: null,
    completedAt: null,
    synced: false,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...over,
  },
});

describe('SyncEngine (Phase 3)', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let outbox: SyncOutboxRepository;
  let engine: SyncEngine;
  let pushMock: jest.MockedFunction<SyncApi['push']>;
  let pullMock: jest.MockedFunction<SyncApi['pull']>;

  const insertTask = async (
    id: string,
    over: { title?: string; revision?: number; synced?: number } = {}
  ) => {
    await expoDb.runAsync(
      `INSERT INTO tasks (
        id, title, description, status, priority, due_date, due_time,
        completed_at, synced, revision, created_at, updated_at, deleted_at
      ) VALUES (?, ?, NULL, 'pending', 'medium', NULL, NULL, NULL, ?, ?, ?, ?, NULL);`,
      [id, over.title ?? 'Task', over.synced ?? 0, over.revision ?? 0, NOW, NOW]
    );
  };

  const taskRow = async (id: string) =>
    expoDb.getFirstAsync<{
      revision: number;
      synced: number;
      title: string;
      deleted_at: string | null;
    }>('SELECT * FROM tasks WHERE id = ?;', [id]);

  const conflictRows = () =>
    nativeDb.prepare('SELECT * FROM sync_conflicts ORDER BY rowid').all() as {
      id: string;
      reason: string;
      status: string;
      resolution: string | null;
      entity_id: string;
    }[];

  const outboxRows = () =>
    nativeDb.prepare('SELECT * FROM sync_outbox ORDER BY rowid').all() as {
      id: string;
      status: string;
      attempts: number;
    }[];

  beforeEach(async () => {
    // Fake timers so resolveConflict's debounced scheduleSync() can never
    // fire a real network sync against the unmocked apiClient mid-suite.
    jest.useFakeTimers();
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    mockExpoDb = expoDb;
    await runMigrations(expoDb, migrations);

    outbox = new SyncOutboxRepository(expoDb);

    pushMock = jest.fn(
      async (_ops: SyncPushOperation[]): Promise<SyncPushResponse> => ({
        results: [],
        server_time: NOW,
      })
    );
    pullMock = jest.fn(
      async (_cursor: string, _limit?: number): Promise<SyncPullResponse> =>
        emptyPull()
    );
    const api: SyncApi = { push: pushMock, pull: pullMock };
    engine = new SyncEngine(expoDb, api);

    useAuthStore.setState({
      isAuthenticated: true,
      isDemoMode: false,
      token: 'test-token',
      user: null,
    });
    useConflictStore.setState({ conflicts: [], error: null });
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    useAuthStore.setState({
      isAuthenticated: false,
      isDemoMode: false,
      token: null,
      user: null,
    });
  });

  it('skips entirely in demo mode', async () => {
    useAuthStore.setState({ isDemoMode: true });
    const result = await engine.syncNow();
    expect(result.skipped).toBe(true);
    expect(pushMock).not.toHaveBeenCalled();
    expect(pullMock).not.toHaveBeenCalled();
  });

  it('pushes a pending CREATE and records the server revision', async () => {
    await insertTask(TASK_ID, { revision: 0 });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'CREATE',
      payload: taskPayload(),
    });

    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'applied',
          entity: serverTask({ revision: 1 }),
        },
      ],
      server_time: NOW,
    });

    const result = await engine.syncNow();

    expect(result.ran).toBe(true);
    expect(result.pushed).toBe(1);
    expect(outboxRows()).toHaveLength(0);
    expect((await taskRow(TASK_ID))?.revision).toBe(1);

    // CREATE carries no expected_revision.
    const sent = pushMock.mock.calls[0]![0];
    expect(sent).toHaveLength(1);
    expect(sent[0]!.client_mutation_id).toBe(op.id);
    expect(sent[0]!.expected_revision).toBeUndefined();
    expect(sent[0]!.entity_type).toBe('task');
  });

  it('chains expected_revision across ops for one entity in a batch', async () => {
    await insertTask(TASK_ID, { revision: 4, synced: 1 });
    await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'v5' }),
    });
    await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'v6' }),
    });

    pushMock.mockImplementationOnce(async (ops) => ({
      results: ops.map((o) => ({
        client_mutation_id: o.client_mutation_id,
        status: 'applied' as const,
        entity: serverTask({ revision: 5 }),
      })),
      server_time: NOW,
    }));

    await engine.syncNow();

    const sent = pushMock.mock.calls[0]![0];
    expect(sent.map((o) => o.expected_revision)).toEqual([4, 5]);
    expect(outboxRows()).toHaveLength(0);
  });

  it('records an explicit conflict on stale_revision and clears the outbox', async () => {
    await insertTask(TASK_ID, { revision: 2, synced: 1 });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'Local edit' }),
    });

    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'conflict',
          entity: serverTask({ revision: 7, title: 'Remote' }),
          conflict: {
            reason: 'stale_revision',
            server_record: serverTask({ revision: 7, title: 'Remote' }),
          },
        },
      ],
      server_time: NOW,
    });

    await engine.syncNow();

    // Op is terminal — removed from outbox, never retried silently.
    expect(outboxRows()).toHaveLength(0);
    // Local row untouched pending explicit resolution.
    expect((await taskRow(TASK_ID))?.revision).toBe(2);
    expect((await taskRow(TASK_ID))?.title).toBe('Task');

    const conflicts = conflictRows();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.reason).toBe('stale_revision');
    expect(conflicts[0]!.status).toBe('pending');
    expect(conflicts[0]!.entity_id).toBe(TASK_ID);
    await useConflictStore.getState().refresh();
    expect(useConflictStore.getState().conflicts).toHaveLength(1);
  });

  it('pulls remote changes into local rows and persists the cursor', async () => {
    await insertTask(TASK_ID, { revision: 1, synced: 1 });
    pullMock.mockResolvedValueOnce({
      cursor: '42',
      has_more: false,
      changes: [
        {
          seq: 41,
          entity_type: 'task',
          entity_id: TASK_ID,
          revision: 2,
          operation: 'UPDATE',
          entity: serverTask({ revision: 2, title: 'Pulled' }),
        },
      ],
      server_time: NOW,
    });

    const result = await engine.syncNow();

    expect(result.pulled).toBe(1);
    const row = await taskRow(TASK_ID);
    expect(row?.title).toBe('Pulled');
    expect(row?.revision).toBe(2);
    expect(row?.synced).toBe(1);

    const cursor = await expoDb.getFirstAsync<{ last_cursor: string }>(
      "SELECT * FROM sync_cursor WHERE entity_type = '__global__';"
    );
    expect(cursor?.last_cursor).toBe('42');
  });

  it('ignores pull changes at or below the local revision', async () => {
    await insertTask(TASK_ID, { revision: 5, synced: 1, title: 'Newer' });
    pullMock.mockResolvedValueOnce({
      cursor: '9',
      has_more: false,
      changes: [
        {
          seq: 8,
          entity_type: 'task',
          entity_id: TASK_ID,
          revision: 3,
          operation: 'UPDATE',
          entity: serverTask({ revision: 3, title: 'Older' }),
        },
      ],
      server_time: NOW,
    });

    const result = await engine.syncNow();
    expect(result.pulled).toBe(0);
    expect((await taskRow(TASK_ID))?.title).toBe('Newer');
    expect((await taskRow(TASK_ID))?.revision).toBe(5);
  });

  it('does not let pull overwrite an entity with pending outbox work', async () => {
    await insertTask(TASK_ID, { revision: 1, synced: 1 });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'Local edit' }),
    });

    // Push rejects → op stays pending (failed, attempts < 5), so the pull
    // must skip this entity rather than clobber unsynced local intent.
    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'rejected',
          errors: { title: ['Invalid'] },
        },
      ],
      server_time: NOW,
    });
    pullMock.mockResolvedValueOnce({
      cursor: '7',
      has_more: false,
      changes: [
        {
          seq: 6,
          entity_type: 'task',
          entity_id: TASK_ID,
          revision: 9,
          operation: 'UPDATE',
          entity: serverTask({ revision: 9, title: 'Remote' }),
        },
      ],
      server_time: NOW,
    });

    const result = await engine.syncNow();
    expect(result.pulled).toBe(0);
    expect((await taskRow(TASK_ID))?.title).toBe('Task');
    expect((await taskRow(TASK_ID))?.revision).toBe(1);
    // Rejected op remains retryable.
    expect(outboxRows()).toHaveLength(1);
    expect(outboxRows()[0]!.attempts).toBe(1);
  });

  it('treats a 401 as fatal auth — ops stay pending for the next sign-in', async () => {
    await insertTask(TASK_ID, { revision: 0 });
    await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'CREATE',
      payload: taskPayload(),
    });
    pushMock.mockRejectedValueOnce(
      new ApiError('Unauthorized', { status: 401 })
    );

    const result = await engine.syncNow();
    expect(result.fatal).toBe('auth');
    expect(result.pulled).toBe(0);
    expect(pullMock).not.toHaveBeenCalled();
    expect(outboxRows()).toHaveLength(1);
  });

  it('dead-letters UPDATE/DELETE ops whose local row is gone', async () => {
    const ghostId = '33333333-3333-4333-8333-333333333333';
    await outbox.enqueue({
      entityType: 'task',
      entityId: ghostId,
      operation: 'UPDATE',
      payload: taskPayload({ id: ghostId }),
    });

    await engine.syncNow();

    expect(pushMock).not.toHaveBeenCalled();
    const rows = outboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('failed');
    expect(rows[0]!.attempts).toBe(5);
  });

  it('resolveConflict(keep_mine) re-enqueues the local state', async () => {
    await insertTask(TASK_ID, { revision: 2, synced: 1, title: 'Mine' });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'Mine' }),
    });
    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'conflict',
          entity: serverTask({ revision: 7 }),
          conflict: { reason: 'stale_revision' },
        },
      ],
      server_time: NOW,
    });
    await engine.syncNow();

    const conflict = conflictRows()[0]!;
    await engine.resolveConflict(conflict.id, 'keep_mine');

    const rows = conflictRows();
    expect(rows[0]!.status).toBe('resolved');
    expect(rows[0]!.resolution).toBe('keep_mine');
    // A fresh UPDATE op exists for the same entity.
    const pending = await outbox.getPendingPushOps(10);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.operation).toBe('UPDATE');
    expect(pending[0]!.entity_id).toBe(TASK_ID);
  });

  it('resolveConflict(use_server) applies the recorded server record', async () => {
    await insertTask(TASK_ID, { revision: 2, synced: 1, title: 'Mine' });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'Mine' }),
    });
    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'conflict',
          entity: serverTask({ revision: 7, title: 'Theirs' }),
          conflict: {
            reason: 'stale_revision',
            server_record: serverTask({ revision: 7, title: 'Theirs' }),
          },
        },
      ],
      server_time: NOW,
    });
    await engine.syncNow();

    const conflict = conflictRows()[0]!;
    await engine.resolveConflict(conflict.id, 'use_server');

    const row = await taskRow(TASK_ID);
    expect(row?.title).toBe('Theirs');
    expect(row?.revision).toBe(7);
    expect(conflictRows()[0]!.status).toBe('resolved');
  });

  it('tombstones the local row when the server reports not_found (edit-vs-delete)', async () => {
    await insertTask(TASK_ID, { revision: 3, synced: 1 });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'UPDATE',
      payload: taskPayload({ title: 'Edit after remote delete' }),
    });

    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'conflict',
          conflict: { reason: 'not_found' },
        },
      ],
      server_time: NOW,
    });

    await engine.syncNow();

    expect(outboxRows()).toHaveLength(0);
    const row = await taskRow(TASK_ID);
    expect(row?.deleted_at).not.toBeNull();
    // A pending conflict is still recorded for audit/UX.
    expect(conflictRows()[0]!.reason).toBe('not_found');
  });

  it('recovers from cursor_invalid by wiping synced rows and re-pulling', async () => {
    await insertTask(TASK_ID, { revision: 5, synced: 1 });
    // A second entity with pending outbox work must survive the wipe.
    const pendingId = '44444444-4444-4444-8444-444444444444';
    await insertTask(pendingId, { revision: 0 });
    await outbox.enqueue({
      entityType: 'task',
      entityId: pendingId,
      operation: 'CREATE',
      payload: taskPayload({ id: pendingId }),
    });
    await expoDb.runAsync(
      `INSERT INTO sync_cursor (entity_type, last_cursor, last_sync_at)
       VALUES ('__global__', '999', ?);`,
      [NOW]
    );

    pullMock
      .mockRejectedValueOnce(
        new ApiError('Cursor invalid', { status: 409, code: 'cursor_invalid' })
      )
      .mockResolvedValueOnce(emptyPull('0'));

    const result = await engine.syncNow();

    expect(result.fatal).toBeNull();
    // Synced row wiped; pending-outbox entity preserved.
    expect(await taskRow(TASK_ID)).toBeNull();
    expect(await taskRow(pendingId)).not.toBeNull();
    // Cursor cleared then re-established by the snapshot pull.
    expect(pullMock.mock.calls[1]![0]).toBe('0');
    const cursor = await expoDb.getFirstAsync<{ last_cursor: string }>(
      "SELECT * FROM sync_cursor WHERE entity_type = '__global__';"
    );
    expect(cursor?.last_cursor).toBe('0');
  });

  it('follows has_more across pull pages until caught up', async () => {
    await insertTask(TASK_ID, { revision: 1, synced: 1 });
    const TASK_ID_B = '55555555-5555-4555-8555-555555555555';
    await insertTask(TASK_ID_B, { revision: 1, synced: 1 });

    pullMock
      .mockResolvedValueOnce({
        cursor: '5',
        has_more: true,
        changes: [
          {
            seq: 4,
            entity_type: 'task',
            entity_id: TASK_ID,
            revision: 2,
            operation: 'UPDATE',
            entity: serverTask({ revision: 2, title: 'Page1' }),
          },
        ],
        server_time: NOW,
      })
      .mockResolvedValueOnce({
        cursor: '9',
        has_more: false,
        changes: [
          {
            seq: 8,
            entity_type: 'task',
            entity_id: TASK_ID_B,
            revision: 2,
            operation: 'UPDATE',
            entity: serverTask({
              id: TASK_ID_B,
              revision: 2,
              title: 'Page2',
            }),
          },
        ],
        server_time: NOW,
      });

    const result = await engine.syncNow();

    expect(result.pulled).toBe(2);
    expect(pullMock).toHaveBeenCalledTimes(2);
    expect(pullMock.mock.calls[1]![0]).toBe('5');
    expect((await taskRow(TASK_ID))?.title).toBe('Page1');
    expect((await taskRow(TASK_ID_B))?.title).toBe('Page2');
    const cursor = await expoDb.getFirstAsync<{ last_cursor: string }>(
      "SELECT * FROM sync_cursor WHERE entity_type = '__global__';"
    );
    expect(cursor?.last_cursor).toBe('9');
  });

  it('never pushes deferred entity types and reports them as local-only (D2)', async () => {
    await outbox.enqueue({
      entityType: 'budget',
      entityId: 'budget-1',
      operation: 'UPDATE',
      payload: { version: 1, entity: 'budget', budget: {} },
    });
    await outbox.enqueue({
      entityType: 'savings_contribution',
      entityId: 'contrib-1',
      operation: 'CREATE',
      payload: { version: 1, entity: 'savings_contribution' },
    });

    const result = await engine.syncNow();

    // Pull still runs; push is skipped entirely — deferred rows are
    // never transmitted, never dead-lettered, never discarded.
    expect(pushMock).not.toHaveBeenCalled();
    expect(pullMock).toHaveBeenCalled();
    expect(result.pulled).toBe(0);
    expect(outboxRows()).toHaveLength(2);
    expect(outboxRows().every((r) => r.status === 'pending')).toBe(true);

    // Badge distinguishes "waiting to sync" from "local-only".
    expect(useSyncStore.getState().pendingCount).toBe(0);
    expect(useSyncStore.getState().localOnlyCount).toBe(2);
  });

  it('counts syncable and deferred pending rows separately', async () => {
    await insertTask(TASK_ID, { revision: 0 });
    const op = await outbox.enqueue({
      entityType: 'task',
      entityId: TASK_ID,
      operation: 'CREATE',
      payload: taskPayload(),
    });
    await outbox.enqueue({
      entityType: 'budget',
      entityId: 'budget-1',
      operation: 'UPDATE',
      payload: {},
    });
    pushMock.mockResolvedValueOnce({
      results: [
        {
          client_mutation_id: op.id,
          status: 'applied',
          entity: serverTask({ revision: 1 }),
        },
      ],
      server_time: NOW,
    });

    await engine.syncNow();

    expect(useSyncStore.getState().pendingCount).toBe(0); // task pushed
    expect(useSyncStore.getState().localOnlyCount).toBe(1); // budget remains
  });

  it('paginates pull changes beyond the 500-per-page server limit', async () => {
    await insertTask(TASK_ID, { revision: 1, synced: 1 });

    // 520 changes (revisions 2..521 — local starts at 1) exceeding
    // PULL_PAGE_SIZE, so the engine must follow has_more pages.
    const page = (
      startRevision: number,
      count: number,
      cursor: string,
      hasMore: boolean
    ) => ({
      cursor,
      has_more: hasMore,
      changes: Array.from({ length: count }, (_, i) => {
        const revision = startRevision + i;
        return {
          seq: revision,
          entity_type: 'task' as const,
          entity_id: TASK_ID,
          revision,
          operation: 'UPDATE' as const,
          entity: serverTask({ revision, title: `rev-${revision}` }),
        };
      }),
      server_time: NOW,
    });

    pullMock
      .mockResolvedValueOnce(page(2, 500, '501', true))
      .mockResolvedValueOnce(page(502, 20, '521', false));

    const result = await engine.syncNow();

    expect(pullMock).toHaveBeenCalledTimes(2);
    expect(pullMock.mock.calls[0]![1]).toBe(500); // limit param
    expect(result.pulled).toBe(520);
    expect((await taskRow(TASK_ID))?.revision).toBe(521);
    const cursor = await expoDb.getFirstAsync<{ last_cursor: string }>(
      "SELECT * FROM sync_cursor WHERE entity_type = '__global__';"
    );
    expect(cursor?.last_cursor).toBe('521');
  });
});
