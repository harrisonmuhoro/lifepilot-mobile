import {
  usePlannerStore,
  setPlannerServiceForTesting,
} from '../../src/stores/plannerStore';
import { TaskService } from '../../src/features/planner/taskService';
import type { Task } from '../../src/features/planner/types';
import { isValidCalendarDate } from '../../src/utils/dates';
import { logger } from '../../src/utils/logger';

const sampleTask: Task = {
  id: 't1',
  title: 'Sample',
  description: null,
  status: 'pending',
  priority: 'medium',
  dueDate: null,
  dueTime: null,
  completedAt: null,
  synced: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
};

const makeService = () =>
  ({
    list: jest.fn().mockResolvedValue([sampleTask]),
    create: jest.fn().mockResolvedValue(sampleTask),
    update: jest.fn().mockResolvedValue(sampleTask),
    complete: jest.fn().mockResolvedValue(sampleTask),
    reopen: jest.fn().mockResolvedValue(sampleTask),
    delete: jest.fn().mockResolvedValue(sampleTask),
    getById: jest.fn().mockResolvedValue(sampleTask),
  }) as unknown as TaskService;

describe('plannerStore', () => {
  beforeEach(() => {
    setPlannerServiceForTesting(makeService());
    usePlannerStore.setState({
      tasks: [],
      view: 'today',
      isLoading: false,
      isMutating: false,
      error: null,
    });
  });

  afterAll(() => {
    setPlannerServiceForTesting(null);
  });

  it('loadTasks lists with the current view and a valid Nairobi today', async () => {
    const listMock = jest.fn().mockResolvedValue([sampleTask]);
    setPlannerServiceForTesting({
      list: listMock,
    } as unknown as TaskService);

    await usePlannerStore.getState().loadTasks();

    expect(listMock).toHaveBeenCalledTimes(1);
    const options = listMock.mock.calls[0][0];
    expect(options.view).toBe('today');
    expect(isValidCalendarDate(options.today)).toBe(true);
    expect(usePlannerStore.getState().tasks).toEqual([sampleTask]);
    expect(usePlannerStore.getState().error).toBeNull();
  });

  it('setView switches the filter and reloads', async () => {
    const listMock = jest.fn().mockResolvedValue([]);
    setPlannerServiceForTesting({ list: listMock } as unknown as TaskService);

    await usePlannerStore.getState().setView('all');

    expect(usePlannerStore.getState().view).toBe('all');
    expect(listMock.mock.calls[0][0].view).toBe('all');
  });

  it('createTask delegates to the service and refreshes the list', async () => {
    const service = {
      list: jest.fn().mockResolvedValue([sampleTask]),
      create: jest.fn().mockResolvedValue(sampleTask),
    } as unknown as TaskService;
    setPlannerServiceForTesting(service);

    await usePlannerStore.getState().createTask({ title: 'New' });

    expect(service.create).toHaveBeenCalledWith({ title: 'New' });
    expect(service.list).toHaveBeenCalled();
    expect(usePlannerStore.getState().isMutating).toBe(false);
  });

  it('resolves the mutation even when the post-mutation refresh fails', async () => {
    const service = {
      list: jest.fn().mockRejectedValue(new Error('refresh broke')),
      create: jest.fn().mockResolvedValue(sampleTask),
    } as unknown as TaskService;
    setPlannerServiceForTesting(service);

    const result = await usePlannerStore
      .getState()
      .createTask({ title: 'New' });

    // The write persisted — the caller must see success, not a false
    // failure that could tempt a duplicate-creating retry.
    expect(result).toEqual(sampleTask);
    expect(usePlannerStore.getState().error).toBe(
      'Saved, but the task list could not be refreshed.'
    );
    expect(usePlannerStore.getState().isMutating).toBe(false);
  });

  it('rejects and logs when the mutation itself fails', async () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const service = {
      list: jest.fn().mockResolvedValue([sampleTask]),
      complete: jest.fn().mockRejectedValue(new Error('write failed')),
    } as unknown as TaskService;
    setPlannerServiceForTesting(service);

    await expect(usePlannerStore.getState().completeTask('t1')).rejects.toThrow(
      'write failed'
    );

    expect(errorSpy).toHaveBeenCalledWith(
      'PlannerStore',
      expect.stringContaining('complete'),
      expect.any(Error)
    );
    // A failed mutation must not trigger a list refresh.
    expect(service.list).not.toHaveBeenCalled();
    expect(usePlannerStore.getState().isMutating).toBe(false);
    errorSpy.mockRestore();
  });

  it('records load errors without throwing', async () => {
    setPlannerServiceForTesting({
      list: jest.fn().mockRejectedValue(new Error('db gone')),
    } as unknown as TaskService);

    await usePlannerStore.getState().loadTasks();

    expect(usePlannerStore.getState().error).toBe('db gone');
    expect(usePlannerStore.getState().isLoading).toBe(false);
  });
});
