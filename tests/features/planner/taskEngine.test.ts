import { runMigrations } from '../../../src/database/migrationRunner';
import { migration001 } from '../../../src/database/migrations/001_initial_schema';
import { migration002 } from '../../../src/database/migrations/002_convert_transaction_amounts_to_minor_units';
import { migration003 } from '../../../src/database/migrations/003_transaction_currency_integrity';
import { migration004 } from '../../../src/database/migrations/004_task_completion_metadata';
import { migration007 } from '../../../src/database/migrations/007_task_due_time';
import { migration009 } from '../../../src/database/migrations/009_sync_engine_phase3';
import { TaskRepository } from '../../../src/features/planner/taskRepository';
import {
  TaskService,
  formatValidationError,
} from '../../../src/features/planner/taskService';
import { createRealSQLiteAdapter } from '../../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { TaskOutboxPayload } from '../../../src/features/planner/types';

const ALL_MIGRATIONS = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration007,
  migration009,
];

interface OutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  status: string;
}

describe('Phase 1.1 — Local Task Engine', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];
  let repository: TaskRepository;
  let service: TaskService;

  const outboxRows = (): OutboxRow[] =>
    nativeDb
      .prepare('SELECT * FROM sync_outbox ORDER BY rowid')
      .all() as OutboxRow[];

  const outboxPayload = (row: OutboxRow): TaskOutboxPayload =>
    JSON.parse(row.payload) as TaskOutboxPayload;

  beforeEach(async () => {
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    await runMigrations(expoDb, ALL_MIGRATIONS);
    repository = new TaskRepository(expoDb);
    service = new TaskService(repository);
  });

  afterEach(() => {
    nativeDb.close();
  });

  describe('Creation', () => {
    it('creates a valid task with defaults and one CREATE outbox record', async () => {
      const task = await service.create({ title: 'Write report' });

      expect(task.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
      expect(task.status).toBe('pending');
      expect(task.priority).toBe('medium');
      expect(task.completedAt).toBeNull();
      expect(task.deletedAt).toBeNull();
      expect(task.dueDate).toBeNull();
      expect(task.synced).toBe(false);
      expect(task.createdAt).toBe(task.updatedAt);

      const rows = outboxRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entity_type: 'task',
        entity_id: task.id,
        operation: 'CREATE',
        status: 'pending',
      });

      const payload = outboxPayload(rows[0]!);
      expect(payload.version).toBe(1);
      expect(payload.entity).toBe('task');
      expect(payload.task).toEqual(task);
    });

    it('persists optional fields and retrieves the task', async () => {
      const task = await service.create({
        title: 'Pay rent',
        description: 'Monthly rent',
        priority: 'urgent',
        dueDate: '2026-12-01',
      });

      const fetched = await service.getById(task.id);
      expect(fetched).toEqual(task);
    });
  });

  describe('Update', () => {
    it('updates permitted fields, bumps updated_at, marks unsynced, enqueues UPDATE', async () => {
      const task = await service.create({ title: 'Old title' });
      const updated = await service.update(task.id, {
        title: 'New title',
        priority: 'high',
        dueDate: '2026-12-10',
      });

      expect(updated.id).toBe(task.id);
      expect(updated.title).toBe('New title');
      expect(updated.priority).toBe('high');
      expect(updated.dueDate).toBe('2026-12-10');
      expect(updated.updatedAt >= task.updatedAt).toBe(true);
      expect(updated.synced).toBe(false);

      const rows = outboxRows();
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ operation: 'UPDATE' });
      expect(outboxPayload(rows[1]!).task).toEqual(updated);
    });

    it('can clear the due date with null', async () => {
      const task = await service.create({
        title: 'Someday',
        dueDate: '2026-12-01',
      });
      const updated = await service.update(task.id, { dueDate: null });
      expect(updated.dueDate).toBeNull();
    });

    it('can clear the description with null', async () => {
      const task = await service.create({
        title: 'Described',
        description: 'details',
      });
      expect(task.description).toBe('details');
      const updated = await service.update(task.id, { description: null });
      expect(updated.description).toBeNull();
    });

    it('persists and updates dueTime', async () => {
      const task = await service.create({
        title: 'Timed',
        dueDate: '2026-12-10',
        dueTime: '14:30',
      });
      expect(task.dueTime).toBe('14:30');
      expect((await service.getById(task.id))?.dueTime).toBe('14:30');

      const updated = await service.update(task.id, { dueTime: '09:15' });
      expect(updated.dueTime).toBe('09:15');

      const cleared = await service.update(task.id, { dueTime: null });
      expect(cleared.dueTime).toBeNull();
    });

    it('rejects a due time without a due date and malformed times', async () => {
      await expect(
        service.create({ title: 'x', dueTime: '10:00' })
      ).rejects.toThrow();
      await expect(
        service.create({ title: 'x', dueDate: '2026-12-10', dueTime: '9am' })
      ).rejects.toThrow();
    });

    it('rejects updates to missing, deleted and archived tasks', async () => {
      await expect(service.update('nope', { title: 'x' })).rejects.toThrow(
        'Task not found'
      );

      const deleted = await service.create({ title: 'gone' });
      await service.delete(deleted.id);
      await expect(service.update(deleted.id, { title: 'x' })).rejects.toThrow(
        'Task not found'
      );

      const archived = await service.create({ title: 'arch' });
      nativeDb
        .prepare("UPDATE tasks SET status = 'archived' WHERE id = ?")
        .run(archived.id);
      await expect(service.update(archived.id, { title: 'x' })).rejects.toThrow(
        'archived'
      );
    });
  });

  describe('Complete & reopen', () => {
    it('completes a task with completed_at and UPDATE event', async () => {
      const task = await service.create({ title: 'Done thing' });
      const completed = await service.complete(task.id);

      expect(completed.status).toBe('completed');
      expect(completed.completedAt).not.toBeNull();
      expect(completed.completedAt! >= task.createdAt).toBe(true);

      const rows = outboxRows();
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ operation: 'UPDATE' });
      expect(outboxPayload(rows[1]!).task.status).toBe('completed');
    });

    it('is idempotent: completing twice produces one event', async () => {
      const task = await service.create({ title: 'Once' });
      await service.complete(task.id);
      const again = await service.complete(task.id);

      expect(again.status).toBe('completed');
      expect(outboxRows()).toHaveLength(2); // CREATE + one UPDATE
    });

    it('reopens a completed task clearing completed_at', async () => {
      const task = await service.create({ title: 'Reopen me' });
      await service.complete(task.id);
      const reopened = await service.reopen(task.id);

      expect(reopened.status).toBe('pending');
      expect(reopened.completedAt).toBeNull();
      expect(outboxRows()).toHaveLength(3);
    });

    it('does not emit an event when reopening an already pending task', async () => {
      const task = await service.create({ title: 'Already pending' });
      const result = await service.reopen(task.id);

      expect(result.status).toBe('pending');
      expect(outboxRows()).toHaveLength(1); // CREATE only
    });

    it('rejects completion of deleted and archived tasks', async () => {
      const deleted = await service.create({ title: 'del' });
      await service.delete(deleted.id);
      await expect(service.complete(deleted.id)).rejects.toThrow(
        'Task not found'
      );

      const archived = await service.create({ title: 'arch' });
      nativeDb
        .prepare("UPDATE tasks SET status = 'archived' WHERE id = ?")
        .run(archived.id);
      await expect(service.complete(archived.id)).rejects.toThrow('archived');
    });
  });

  describe('Soft delete', () => {
    it('sets deleted_at, preserves the row, enqueues DELETE with snapshot', async () => {
      const task = await service.create({ title: 'Delete me' });
      const deleted = await service.delete(task.id);

      expect(deleted.deletedAt).not.toBeNull();
      expect(deleted.synced).toBe(false);

      // Row still physically present
      const raw = nativeDb
        .prepare('SELECT * FROM tasks WHERE id = ?')
        .get(task.id) as { deleted_at: string | null };
      expect(raw.deleted_at).not.toBeNull();

      const rows = outboxRows();
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ operation: 'DELETE' });
      const payload = outboxPayload(rows[1]!);
      expect(payload.task.deletedAt).not.toBeNull();
      expect(payload.task.id).toBe(task.id);

      // Hidden from normal retrieval
      expect(await service.getById(task.id)).toBeNull();
      expect(await service.list()).toHaveLength(0);
    });

    it('is idempotent: deleting twice produces one DELETE event', async () => {
      const task = await service.create({ title: 'Once' });
      await service.delete(task.id);
      await service.delete(task.id);

      const ops = outboxRows().map((r) => r.operation);
      expect(ops).toEqual(['CREATE', 'DELETE']);
    });

    it('rejects deleting a nonexistent task', async () => {
      await expect(service.delete('missing')).rejects.toThrow('Task not found');
    });
  });

  describe('Filtering', () => {
    const TODAY = '2026-11-30';

    beforeEach(async () => {
      await service.create({ title: 'due today', dueDate: TODAY });
      await service.create({ title: 'overdue', dueDate: '2026-11-29' });
      await service.create({ title: 'future', dueDate: '2026-12-01' });
      await service.create({ title: 'no date' });
      const done = await service.create({
        title: 'done today',
        dueDate: TODAY,
      });
      await service.complete(done.id);
      const archived = await service.create({
        title: 'archived',
        dueDate: TODAY,
      });
      nativeDb
        .prepare("UPDATE tasks SET status = 'archived' WHERE id = ?")
        .run(archived.id);
      const deleted = await service.create({
        title: 'deleted',
        dueDate: TODAY,
      });
      await service.delete(deleted.id);
    });

    const titles = (tasks: { title: string }[]) =>
      tasks.map((t) => t.title).sort();

    it('today: due today or overdue, excluding completed/archived/deleted', async () => {
      const tasks = await service.list({ view: 'today', today: TODAY });
      expect(titles(tasks)).toEqual(['due today', 'overdue']);
    });

    it('upcoming: due after today only', async () => {
      const tasks = await service.list({ view: 'upcoming', today: TODAY });
      expect(titles(tasks)).toEqual(['future']);
    });

    it('all: everything except deleted and archived', async () => {
      const tasks = await service.list({ view: 'all' });
      expect(titles(tasks)).toEqual([
        'done today',
        'due today',
        'future',
        'no date',
        'overdue',
      ]);
    });

    it('completed: only completed tasks', async () => {
      const tasks = await service.list({ view: 'completed' });
      expect(titles(tasks)).toEqual(['done today']);
    });

    it('orders by due date ascending with undated tasks last', async () => {
      const tasks = await service.list({ view: 'all' });
      expect(tasks[tasks.length - 1]?.title).toBe('no date');
      expect(tasks[0]?.dueDate).toBe('2026-11-29');
    });

    it('requires today for today/upcoming views and validates it', async () => {
      await expect(service.list({ view: 'today' })).rejects.toThrow('today');
      await expect(
        service.list({ view: 'upcoming', today: '2026-02-31' })
      ).rejects.toThrow();
      await expect(
        service.list({ view: 'all', today: 'bogus' })
      ).rejects.toThrow();
    });
  });

  describe('Validation', () => {
    it('rejects invalid creation input', async () => {
      await expect(service.create({ title: '' })).rejects.toThrow();
      await expect(
        service.create({ title: 'x'.repeat(121) })
      ).rejects.toThrow();
      await expect(
        service.create({ title: 'ok', description: 'x'.repeat(1001) })
      ).rejects.toThrow();
      await expect(
        service.create({ title: 'ok', priority: 'critical' as never })
      ).rejects.toThrow();
      await expect(service.create({ title: '   ' })).rejects.toThrow();
      await expect(
        service.create({ title: 'ok', status: 'completed' as never })
      ).rejects.toThrow();
    });

    it('trims whitespace around titles', async () => {
      const task = await service.create({ title: '  padded  ' });
      expect(task.title).toBe('padded');
    });

    it('rejects impossible calendar dates', async () => {
      for (const bad of [
        '2026-02-31',
        '2026-13-01',
        '2027-02-29',
        '2026-1-1',
        'not-a-date',
      ]) {
        await expect(
          service.create({ title: 'ok', dueDate: bad })
        ).rejects.toThrow();
      }
      // Leap day in a leap year is valid
      const leap = await service.create({
        title: 'leap',
        dueDate: '2028-02-29',
      });
      expect(leap.dueDate).toBe('2028-02-29');
    });

    it('rejects empty and invalid update payloads', async () => {
      const task = await service.create({ title: 't' });
      await expect(service.update(task.id, {})).rejects.toThrow();
      await expect(
        service.update(task.id, { title: 'x'.repeat(121) })
      ).rejects.toThrow();
      await expect(
        service.update(task.id, { dueDate: '2026-02-30' })
      ).rejects.toThrow();
      await expect(
        service.update(task.id, { status: 'completed' } as never)
      ).rejects.toThrow();
      await expect(
        service.update(task.id, { id: 'other' } as never)
      ).rejects.toThrow();
    });

    it('formatValidationError produces readable messages', async () => {
      let caught: unknown;
      try {
        await service.create({ title: '' });
      } catch (e) {
        caught = e;
      }
      expect(formatValidationError(caught)).toContain('required');
      expect(formatValidationError(new Error('boom'))).toBe('boom');
      expect(formatValidationError('str')).toBe('Invalid task input');
    });
  });

  describe('Atomicity (real SQLite)', () => {
    it('rolls back the task insert when outbox enqueue fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_task_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'task'
        BEGIN SELECT RAISE(ABORT, 'forced outbox failure'); END;
      `);

      await expect(service.create({ title: 'atomic' })).rejects.toThrow();

      const taskCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM tasks')
        .get() as { c: number };
      const outboxCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM sync_outbox')
        .get() as { c: number };
      expect(taskCount.c).toBe(0);
      expect(outboxCount.c).toBe(0);
    });

    it('rolls back cleanly when the task write itself fails', async () => {
      nativeDb.exec(`
        CREATE TRIGGER fail_task_insert
        BEFORE INSERT ON tasks
        BEGIN SELECT RAISE(ABORT, 'forced task write failure'); END;
      `);

      await expect(service.create({ title: 'atomic' })).rejects.toThrow();

      const outboxCount = nativeDb
        .prepare('SELECT COUNT(*) as c FROM sync_outbox')
        .get() as { c: number };
      expect(outboxCount.c).toBe(0);
    });

    it('rolls back an update when its outbox event fails', async () => {
      const task = await service.create({ title: 'before' });

      nativeDb.exec(`
        CREATE TRIGGER fail_update_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'task' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced update outbox failure'); END;
      `);

      await expect(
        service.update(task.id, { title: 'after' })
      ).rejects.toThrow();

      const row = await service.getById(task.id);
      expect(row?.title).toBe('before'); // mutation rolled back
      expect(outboxRows().map((r) => r.operation)).toEqual(['CREATE']);
    });

    it('rolls back completion when its outbox event fails', async () => {
      const task = await service.create({ title: 'to complete' });

      nativeDb.exec(`
        CREATE TRIGGER fail_complete_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'task' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced complete outbox failure'); END;
      `);

      await expect(service.complete(task.id)).rejects.toThrow();

      const row = await service.getById(task.id);
      expect(row?.status).toBe('pending'); // completion rolled back
      expect(row?.completedAt).toBeNull();
      expect(outboxRows().map((r) => r.operation)).toEqual(['CREATE']);
    });

    it('rolls back reopening when its outbox event fails', async () => {
      const task = await service.create({ title: 'to reopen' });
      await service.complete(task.id);

      nativeDb.exec(`
        CREATE TRIGGER fail_reopen_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'task' AND NEW.operation = 'UPDATE'
        BEGIN SELECT RAISE(ABORT, 'forced reopen outbox failure'); END;
      `);

      await expect(service.reopen(task.id)).rejects.toThrow();

      const row = await service.getById(task.id);
      expect(row?.status).toBe('completed'); // reopen rolled back
      expect(row?.completedAt).not.toBeNull();
      expect(outboxRows().map((r) => r.operation)).toEqual([
        'CREATE',
        'UPDATE',
      ]);
    });

    it('rolls back soft delete when its outbox event fails', async () => {
      const task = await service.create({ title: 'to delete' });

      nativeDb.exec(`
        CREATE TRIGGER fail_delete_outbox
        BEFORE INSERT ON sync_outbox
        WHEN NEW.entity_type = 'task' AND NEW.operation = 'DELETE'
        BEGIN SELECT RAISE(ABORT, 'forced delete outbox failure'); END;
      `);

      await expect(service.delete(task.id)).rejects.toThrow();

      const row = await service.getById(task.id);
      expect(row).not.toBeNull(); // still retrievable — not deleted
      expect(row?.deletedAt).toBeNull();
      expect(outboxRows().map((r) => r.operation)).toEqual(['CREATE']);
    });
  });
});
