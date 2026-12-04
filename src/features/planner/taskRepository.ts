import type { SQLiteDatabase } from 'expo-sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
import { withTransaction } from '../../database/sqlite';
import { generateUUID } from '../../utils/uuid';
import { isValidCalendarDate } from '../../utils/dates';
import {
  taskCreateSchema,
  taskUpdateSchema,
  type TaskCreateInput,
  type TaskUpdateInput,
} from '../../schemas/taskSchemas';
import {
  taskRowToDomain,
  type Task,
  type TaskListOptions,
  type TaskOutboxPayload,
  type TaskRow,
} from './types';

const ENTITY_TYPE = 'task';

const nowIso = (): string => new Date().toISOString();

/**
 * Local-first task persistence. Every mutation writes the entity change and
 * its sync_outbox record inside a single SQLite transaction — if either
 * fails, both roll back. The repository never performs network I/O.
 */
export class TaskRepository {
  private readonly outbox: SyncOutboxRepository;

  constructor(private readonly db: SQLiteDatabase) {
    this.outbox = new SyncOutboxRepository(db);
  }

  private async getRow(id: string): Promise<TaskRow | null> {
    return this.db.getFirstAsync<TaskRow>(
      'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL;',
      [id]
    );
  }

  /** Includes soft-deleted rows; used only for idempotent delete. */
  private async getRowIncludingDeleted(id: string): Promise<TaskRow | null> {
    return this.db.getFirstAsync<TaskRow>('SELECT * FROM tasks WHERE id = ?;', [
      id,
    ]);
  }

  private async enqueueTaskEvent(
    operation: 'CREATE' | 'UPDATE' | 'DELETE',
    task: Task
  ): Promise<void> {
    const payload: TaskOutboxPayload = {
      version: 1,
      entity: ENTITY_TYPE,
      task,
    };
    await this.outbox.enqueue({
      entityType: ENTITY_TYPE,
      entityId: task.id,
      operation,
      payload: { ...payload },
    });
  }

  /** Fetches a non-deleted row and enforces mutation preconditions. */
  private async requireMutableRow(id: string): Promise<TaskRow> {
    const row = await this.getRowIncludingDeleted(id);
    if (!row || row.deleted_at !== null) {
      throw new Error(`Task not found: ${id}`);
    }
    if (row.status === 'archived') {
      throw new Error(`Task is archived: ${id}`);
    }
    return row;
  }

  async create(rawInput: TaskCreateInput): Promise<Task> {
    const input = taskCreateSchema.parse(rawInput);
    const id = generateUUID();
    const timestamp = nowIso();

    const task: Task = {
      id,
      title: input.title,
      description: input.description ?? null,
      status: 'pending',
      priority: input.priority,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      completedAt: null,
      synced: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };

    await withTransaction(this.db, async () => {
      await this.db.runAsync(
        `INSERT INTO tasks (
          id, title, description, status, priority, due_date, due_time,
          completed_at, synced, revision, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          task.id,
          task.title,
          task.description,
          task.status,
          task.priority,
          task.dueDate,
          task.dueTime,
          task.completedAt,
          0,
          0,
          task.createdAt,
          task.updatedAt,
          task.deletedAt,
        ]
      );
      await this.enqueueTaskEvent('CREATE', task);
    });

    return task;
  }

  async getById(id: string): Promise<Task | null> {
    const row = await this.getRow(id);
    return row ? taskRowToDomain(row) : null;
  }

  async list(options: TaskListOptions = {}): Promise<Task[]> {
    const view = options.view ?? 'all';
    const today = options.today;

    if ((view === 'today' || view === 'upcoming') && !today) {
      throw new Error(`'${view}' view requires a 'today' date`);
    }
    if (today !== undefined && !isValidCalendarDate(today)) {
      throw new Error(`Invalid 'today' date: ${today}`);
    }

    const conditions: string[] = ['deleted_at IS NULL'];
    const params: (string | null)[] = [];

    switch (view) {
      case 'today':
        conditions.push(
          "status NOT IN ('completed', 'archived')",
          'due_date IS NOT NULL',
          'due_date <= ?'
        );
        params.push(today as string);
        break;
      case 'upcoming':
        conditions.push(
          "status NOT IN ('completed', 'archived')",
          'due_date IS NOT NULL',
          'due_date > ?'
        );
        params.push(today as string);
        break;
      case 'all':
        conditions.push("status != 'archived'");
        break;
      case 'completed':
        conditions.push("status = 'completed'");
        break;
    }

    const rows = await this.db.getAllAsync<TaskRow>(
      `SELECT * FROM tasks
       WHERE ${conditions.join(' AND ')}
       ORDER BY due_date IS NULL, due_date ASC, created_at ASC;`,
      params
    );
    return rows.map(taskRowToDomain);
  }

  async update(id: string, rawInput: TaskUpdateInput): Promise<Task> {
    const input = taskUpdateSchema.parse(rawInput);

    // Read, validate, mutate and enqueue inside ONE transaction so the
    // outbox snapshot always reflects the state actually written — no
    // read-then-write race window.
    return withTransaction(this.db, async () => {
      const row = await this.requireMutableRow(id);

      const setClauses: string[] = [];
      const params: (string | number | null)[] = [];

      const assign = (column: string, value: string | number | null) => {
        setClauses.push(`${column} = ?`);
        params.push(value);
      };

      if (input.title !== undefined) assign('title', input.title);
      if (input.description !== undefined)
        assign('description', input.description);
      if (input.priority !== undefined) assign('priority', input.priority);
      if (input.dueDate !== undefined) assign('due_date', input.dueDate);
      if (input.dueTime !== undefined) assign('due_time', input.dueTime);

      const timestamp = nowIso();
      assign('updated_at', timestamp);
      assign('synced', 0);

      const updated: Task = {
        ...taskRowToDomain(row),
        title: input.title ?? row.title,
        description:
          input.description !== undefined ? input.description : row.description,
        priority: (input.priority ?? row.priority) as Task['priority'],
        dueDate: input.dueDate !== undefined ? input.dueDate : row.due_date,
        dueTime: input.dueTime !== undefined ? input.dueTime : row.due_time,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE tasks SET ${setClauses.join(', ')} WHERE id = ?;`,
        [...params, id]
      );
      await this.enqueueTaskEvent('UPDATE', updated);
      return updated;
    });
  }

  async complete(id: string): Promise<Task> {
    return withTransaction(this.db, async () => {
      const row = await this.requireMutableRow(id);

      if (row.status === 'completed') {
        // Idempotent: already completed — no duplicate outbox event.
        return taskRowToDomain(row);
      }

      const timestamp = nowIso();
      const completed: Task = {
        ...taskRowToDomain(row),
        status: 'completed',
        completedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE tasks
         SET status = 'completed', completed_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueTaskEvent('UPDATE', completed);
      return completed;
    });
  }

  async reopen(id: string): Promise<Task> {
    return withTransaction(this.db, async () => {
      const row = await this.requireMutableRow(id);

      if (row.status === 'pending' && row.completed_at === null) {
        // Idempotent: already pending — no unnecessary outbox event.
        return taskRowToDomain(row);
      }

      const timestamp = nowIso();
      const reopened: Task = {
        ...taskRowToDomain(row),
        status: 'pending',
        completedAt: null,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE tasks
         SET status = 'pending', completed_at = NULL, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, id]
      );
      await this.enqueueTaskEvent('UPDATE', reopened);
      return reopened;
    });
  }

  async delete(id: string): Promise<Task> {
    return withTransaction(this.db, async () => {
      const row = await this.getRowIncludingDeleted(id);
      if (!row) {
        throw new Error(`Task not found: ${id}`);
      }
      if (row.deleted_at !== null) {
        // Idempotent: already deleted — no duplicate outbox event.
        return taskRowToDomain(row);
      }

      const timestamp = nowIso();
      const deleted: Task = {
        ...taskRowToDomain(row),
        deletedAt: timestamp,
        updatedAt: timestamp,
        synced: false,
      };

      await this.db.runAsync(
        `UPDATE tasks
         SET deleted_at = ?, updated_at = ?, synced = 0
         WHERE id = ?;`,
        [timestamp, timestamp, id]
      );
      await this.enqueueTaskEvent('DELETE', deleted);
      return deleted;
    });
  }
}
