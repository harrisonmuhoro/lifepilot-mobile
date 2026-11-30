import { ZodError } from 'zod';
import {
  taskCreateSchema,
  taskUpdateSchema,
  isoDateSchema,
  type TaskCreateInput,
  type TaskUpdateInput,
} from '../../schemas/taskSchemas';
import { TaskRepository } from './taskRepository';
import type { Task, TaskListOptions } from './types';

/**
 * Domain orchestration boundary for tasks. Validates all input, delegates
 * persistence to TaskRepository, and normalizes errors. No SQL, no network,
 * no notifications, no recurrence — those belong to later phases.
 */
export class TaskService {
  constructor(private readonly repository: TaskRepository) {}

  async create(rawInput: unknown): Promise<Task> {
    const input: TaskCreateInput = taskCreateSchema.parse(rawInput);
    return this.repository.create(input);
  }

  async getById(id: string): Promise<Task | null> {
    return this.repository.getById(id);
  }

  async list(rawOptions: TaskListOptions = {}): Promise<Task[]> {
    const view = rawOptions.view ?? 'all';
    if ((view === 'today' || view === 'upcoming') && !rawOptions.today) {
      throw new Error(`'${view}' view requires a 'today' date`);
    }
    if (rawOptions.today !== undefined) {
      isoDateSchema.parse(rawOptions.today);
    }
    return this.repository.list(rawOptions);
  }

  async update(id: string, rawInput: unknown): Promise<Task> {
    const input: TaskUpdateInput = taskUpdateSchema.parse(rawInput);
    return this.repository.update(id, input);
  }

  async complete(id: string): Promise<Task> {
    return this.repository.complete(id);
  }

  async reopen(id: string): Promise<Task> {
    return this.repository.reopen(id);
  }

  async delete(id: string): Promise<Task> {
    return this.repository.delete(id);
  }
}

/** Converts a ZodError into a single readable message for UI display. */
export const formatValidationError = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join('; ');
  }
  return error instanceof Error ? error.message : 'Invalid task input';
};
