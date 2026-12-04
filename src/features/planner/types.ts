import { taskPriorityEnum, taskStatusEnum } from '../../schemas/taskSchemas';
import type { z } from 'zod';

export type TaskStatus = z.infer<typeof taskStatusEnum>;
export type TaskPriority = z.infer<typeof taskPriorityEnum>;

/**
 * Domain model for a LifePilot task. UI components must only ever see this
 * camelCase shape — raw SQLite rows never leave the repository layer.
 */
export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null; // YYYY-MM-DD
  dueTime: string | null; // HH:MM (24-hour, device-local) or null
  completedAt: string | null; // ISO-8601 timestamp
  synced: boolean;
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
  deletedAt: string | null; // ISO-8601 timestamp
}

/** Raw `tasks` table row (snake_case). Internal to the repository. */
export interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  due_date: string | null;
  due_time: string | null;
  completed_at: string | null;
  synced: number;
  /** Last server-issued revision (0 = never synced). Server-owned. */
  revision: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export const taskRowToDomain = (row: TaskRow): Task => ({
  id: row.id,
  title: row.title,
  description: row.description,
  status: row.status as TaskStatus,
  priority: row.priority as TaskPriority,
  dueDate: row.due_date,
  dueTime: row.due_time ?? null,
  completedAt: row.completed_at,
  synced: row.synced === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
});

/** Deterministic list views supported by the Planner filter contract. */
export type TaskListView = 'today' | 'upcoming' | 'all' | 'completed';

export interface TaskListOptions {
  view?: TaskListView;
  /**
   * Current local date as YYYY-MM-DD (Africa/Nairobi). Required for the
   * 'today' and 'upcoming' views so filtering stays deterministic and
   * testable — the repository never reads the system clock.
   */
  today?: string;
}

/**
 * Outbox payload contract for task entities (entity_type = 'task').
 * Versioned so Phase 3 sync can evolve the shape safely.
 */
export interface TaskOutboxPayload {
  version: 1;
  entity: 'task';
  task: Task;
}
