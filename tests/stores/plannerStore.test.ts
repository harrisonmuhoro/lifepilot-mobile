import {
  usePlannerStore,
  setPlannerServiceForTesting,
} from '../../src/stores/plannerStore';
import { TaskService } from '../../src/features/planner/taskService';
import type { Task } from '../../src/features/planner/types';
import { isValidCalendarDate } from '../../src/utils/dates';

const sampleTask: Task = {
  id: 't1',
  title: 'Sample',
  description: null,
  status: 'pending',
  priority: 'medium',
  dueDate: null,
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

  it('records load errors without throwing', async () => {
    setPlannerServiceForTesting({
      list: jest.fn().mockRejectedValue(new Error('db gone')),
    } as unknown as TaskService);

    await usePlannerStore.getState().loadTasks();

    expect(usePlannerStore.getState().error).toBe('db gone');
    expect(usePlannerStore.getState().isLoading).toBe(false);
  });
});
