import { create } from 'zustand';
import { getDatabase } from '../database/sqlite';
import { TaskRepository } from '../features/planner/taskRepository';
import { TaskService } from '../features/planner/taskService';
import type {
  Task,
  TaskListOptions,
  TaskListView,
} from '../features/planner/types';
import type {
  TaskCreateRequest,
  TaskUpdateRequest,
} from '../schemas/taskSchemas';
import { todayInNairobi } from '../utils/dates';
import { logger } from '../utils/logger';
import { reconcileTaskReminders } from '../services/notifications/taskReminders';
import { scheduleSync } from '../services/sync/syncEngine';

const TAG = 'PlannerStore';

let serviceInstance: TaskService | null = null;

/** Lazily builds the service on the shared singleton DB connection. */
const ensureService = async (): Promise<TaskService> => {
  if (!serviceInstance) {
    const db = await getDatabase();
    serviceInstance = new TaskService(new TaskRepository(db));
  }
  return serviceInstance;
};

/** Test hook — injects a service (e.g. backed by the sqlite test adapter). */
export const setPlannerServiceForTesting = (service: TaskService | null) => {
  serviceInstance = service;
};

interface PlannerState {
  tasks: Task[];
  view: TaskListView;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  /** All non-archived tasks for the Home dashboard snapshot. */
  dashboardTasks: Task[];
  dashboardLoading: boolean;
  dashboardError: string | null;
  loadTasks: () => Promise<void>;
  /** Loads every non-archived task for the dashboard and reconciles
   *  local due-date reminders against the persisted task list. */
  loadDashboard: () => Promise<void>;
  setView: (view: TaskListView) => Promise<void>;
  createTask: (input: TaskCreateRequest) => Promise<Task>;
  updateTask: (id: string, input: TaskUpdateRequest) => Promise<Task>;
  completeTask: (id: string) => Promise<Task>;
  reopenTask: (id: string) => Promise<Task>;
  deleteTask: (id: string) => Promise<Task>;
}

const listOptions = (view: TaskListView): TaskListOptions => ({
  view,
  today: todayInNairobi(),
});

export const usePlannerStore = create<PlannerState>((set, get) => {
  const refresh = async () => {
    const service = await ensureService();
    const tasks = await service.list(listOptions(get().view));
    set({ tasks, error: null });
  };

  const mutate = async <T>(
    operation: string,
    action: (service: TaskService) => Promise<T>
  ) => {
    set({ isMutating: true });
    try {
      const service = await ensureService();
      let result: T;
      try {
        result = await action(service);
      } catch (err) {
        // Log operation context only — never task titles/descriptions.
        logger.error(TAG, `Task ${operation} failed`, err);
        throw err;
      }
      try {
        await refresh();
      } catch (err) {
        // The mutation already persisted. A refresh failure must not
        // surface as a failed mutation — retrying could duplicate it
        // (e.g. create). Surface the stale list instead.
        logger.error(
          TAG,
          `Task ${operation} persisted but list refresh failed`,
          err
        );
        set({
          error: 'Saved, but the task list could not be refreshed.',
        });
      }
      // Keep the dashboard snapshot and scheduled reminders in sync.
      // Best-effort: failures are logged inside loadDashboard and must
      // never fail the mutation that already persisted.
      void get().loadDashboard();
      // Phase 3: debounce a foreground sync after every persisted
      // mutation (D8 — no background fetch).
      scheduleSync();
      return result;
    } finally {
      set({ isMutating: false });
    }
  };

  return {
    tasks: [],
    view: 'today',
    isLoading: false,
    isMutating: false,
    error: null,
    dashboardTasks: [],
    dashboardLoading: false,
    dashboardError: null,

    loadTasks: async () => {
      set({ isLoading: true, error: null });
      try {
        await refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to load tasks';
        logger.error(TAG, 'Failed to load tasks', err);
        set({ error: message });
      } finally {
        set({ isLoading: false });
      }
    },

    loadDashboard: async () => {
      set({ dashboardLoading: true, dashboardError: null });
      try {
        const service = await ensureService();
        const all = await service.list({
          view: 'all',
          today: todayInNairobi(),
        });
        set({ dashboardTasks: all, dashboardError: null });
        // Reminder sync is best-effort and internally non-throwing.
        void reconcileTaskReminders(all);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to load dashboard';
        logger.error(TAG, 'Failed to load dashboard tasks', err);
        set({ dashboardError: message });
      } finally {
        set({ dashboardLoading: false });
      }
    },

    setView: async (view) => {
      set({ view });
      await get().loadTasks();
    },

    createTask: (input) => mutate('create', (service) => service.create(input)),

    updateTask: (id, input) =>
      mutate(`update:${id}`, (service) => service.update(id, input)),

    completeTask: (id) =>
      mutate(`complete:${id}`, (service) => service.complete(id)),

    reopenTask: (id) => mutate(`reopen:${id}`, (service) => service.reopen(id)),

    deleteTask: (id) => mutate(`delete:${id}`, (service) => service.delete(id)),
  };
});
