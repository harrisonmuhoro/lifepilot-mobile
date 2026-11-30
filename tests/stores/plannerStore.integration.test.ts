import { runMigrations } from '../../src/database/migrationRunner';
import { migrations } from '../../src/database/migrations';
import { TaskRepository } from '../../src/features/planner/taskRepository';
import { TaskService } from '../../src/features/planner/taskService';
import {
  usePlannerStore,
  setPlannerServiceForTesting,
} from '../../src/stores/plannerStore';
import { createRealSQLiteAdapter } from '../helpers/sqliteAdapter';
import { todayInNairobi, addDays } from '../../src/utils/dates';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Integration tests: the planner store's application layer backed by a real
 * SQLite database (better-sqlite3) with all migrations applied — proving the
 * UI-facing store produces correct data and outbox events end to end.
 */
describe('plannerStore — real SQLite integration', () => {
  let expoDb: SQLiteDatabase;
  let nativeDb: ReturnType<typeof createRealSQLiteAdapter>['nativeDb'];

  const outboxCount = (): number =>
    (
      nativeDb.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get() as {
        c: number;
      }
    ).c;

  const resetStore = () =>
    usePlannerStore.setState({
      tasks: [],
      view: 'today',
      isLoading: false,
      isMutating: false,
      error: null,
    });

  beforeEach(async () => {
    const adapter = createRealSQLiteAdapter();
    expoDb = adapter.expoDb;
    nativeDb = adapter.nativeDb;
    await runMigrations(expoDb, migrations);
    setPlannerServiceForTesting(new TaskService(new TaskRepository(expoDb)));
    resetStore();
  });

  afterEach(() => {
    nativeDb.close();
    setPlannerServiceForTesting(null);
  });

  it('creates a task through the store and lists it in the Today view', async () => {
    const today = todayInNairobi();
    await usePlannerStore.getState().createTask({
      title: 'Integration task',
      dueDate: today,
    });

    const state = usePlannerStore.getState();
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0]?.title).toBe('Integration task');
    expect(state.tasks[0]?.status).toBe('pending');
    expect(outboxCount()).toBe(1);
  });

  it('moves a completed task out of Today and into Completed', async () => {
    const today = todayInNairobi();
    const task = await usePlannerStore
      .getState()
      .createTask({ title: 'Do it', dueDate: today });

    await usePlannerStore.getState().completeTask(task.id);
    expect(usePlannerStore.getState().tasks).toHaveLength(0); // Today view

    await usePlannerStore.getState().setView('completed');
    const state = usePlannerStore.getState();
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0]?.status).toBe('completed');
    expect(state.tasks[0]?.completedAt).not.toBeNull();
    expect(outboxCount()).toBe(2); // CREATE + UPDATE, no duplicates
  });

  it('reopens a completed task back into pending', async () => {
    const task = await usePlannerStore
      .getState()
      .createTask({ title: 'Reopen me' });
    await usePlannerStore.getState().completeTask(task.id);
    await usePlannerStore.getState().setView('all');

    await usePlannerStore.getState().reopenTask(task.id);
    const reopened = usePlannerStore
      .getState()
      .tasks.find((t) => t.id === task.id);
    expect(reopened?.status).toBe('pending');
    expect(reopened?.completedAt).toBeNull();
  });

  it('soft-deletes a task and hides it from all views', async () => {
    const task = await usePlannerStore
      .getState()
      .createTask({ title: 'Delete me' });

    await usePlannerStore.getState().deleteTask(task.id);
    expect(usePlannerStore.getState().tasks).toHaveLength(0);

    // Row still exists physically (soft delete)
    const row = nativeDb
      .prepare('SELECT deleted_at FROM tasks WHERE id = ?')
      .get(task.id) as { deleted_at: string | null };
    expect(row.deleted_at).not.toBeNull();
  });

  it('Upcoming view excludes today and overdue, includes future dates', async () => {
    const today = todayInNairobi();
    await usePlannerStore.getState().createTask({
      title: 'Due today',
      dueDate: today,
    });
    await usePlannerStore.getState().createTask({
      title: 'Overdue',
      dueDate: addDays(today, -3),
    });
    await usePlannerStore.getState().createTask({
      title: 'Future',
      dueDate: addDays(today, 5),
    });
    await usePlannerStore.getState().createTask({ title: 'No date' });

    await usePlannerStore.getState().setView('upcoming');
    const titles = usePlannerStore.getState().tasks.map((t) => t.title);
    expect(titles).toEqual(['Future']);
  });

  it('Today view includes overdue and today but excludes undated/future', async () => {
    const today = todayInNairobi();
    await usePlannerStore.getState().createTask({
      title: 'Today task',
      dueDate: today,
    });
    await usePlannerStore.getState().createTask({
      title: 'Overdue task',
      dueDate: addDays(today, -2),
    });
    await usePlannerStore.getState().createTask({
      title: 'Future task',
      dueDate: addDays(today, 4),
    });
    await usePlannerStore.getState().createTask({ title: 'Undated' });

    await usePlannerStore.getState().loadTasks();
    const titles = usePlannerStore.getState().tasks.map((t) => t.title);
    expect(titles.sort()).toEqual(['Overdue task', 'Today task']);
  });

  it('rejects invalid input without writing to the database', async () => {
    await expect(
      usePlannerStore.getState().createTask({ title: '' })
    ).rejects.toThrow();
    expect(outboxCount()).toBe(0);
    expect(usePlannerStore.getState().tasks).toHaveLength(0);
  });
});
