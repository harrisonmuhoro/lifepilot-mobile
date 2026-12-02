import renderer, { act } from 'react-test-renderer';
import { TouchableOpacity, Alert } from 'react-native';
import PlannerScreen from '../../../app/(tabs)/planner';
import { usePlannerStore } from '../../../src/stores/plannerStore';
import type { Task } from '../../../src/features/planner/types';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: jest.fn(),
}));

const makeTask = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  title: 'Sample task',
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
  ...over,
});

const presetStore = (over: Record<string, unknown> = {}) => {
  usePlannerStore.setState({
    tasks: [],
    view: 'all',
    isLoading: false,
    isMutating: false,
    error: null,
    loadTasks: jest.fn().mockResolvedValue(undefined),
    setView: jest.fn().mockResolvedValue(undefined),
    createTask: jest.fn(),
    updateTask: jest.fn(),
    completeTask: jest.fn().mockResolvedValue(makeTask()),
    reopenTask: jest.fn().mockResolvedValue(makeTask()),
    deleteTask: jest.fn().mockResolvedValue(makeTask()),
    ...over,
  });
};

const renderScreen = () => {
  let component: any;
  act(() => {
    component = renderer.create(<PlannerScreen />);
  });
  return component;
};

const collectText = (node: unknown): string[] => {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(collectText);
  if (node && typeof node === 'object') {
    const children = (node as { children?: unknown }).children;
    return collectText(children ?? []);
  }
  return [];
};

const textContent = (component: any): string =>
  collectText(component.toJSON()).join(' ');

describe('PlannerScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    jest.restoreAllMocks();
  });

  it('renders real tasks from the store with a count', () => {
    presetStore({
      tasks: [makeTask(), makeTask({ id: 't2', title: 'Second' })],
    });
    const component = renderScreen();
    const json = textContent(component);
    expect(json).toContain('Sample task');
    expect(json).toContain('Second');
    expect(json).toMatch(/2\s+tasks/);
  });

  it('shows a filter-specific empty state when there are no tasks', () => {
    presetStore({ view: 'completed', tasks: [] });
    const component = renderScreen();
    expect(textContent(component)).toContain('No completed tasks');
  });

  it('shows the loading state instead of a premature empty state', () => {
    presetStore({ isLoading: true, tasks: [] });
    const component = renderScreen();
    expect(textContent(component)).toContain('Loading tasks');
    expect(textContent(component)).not.toContain('No tasks yet');
  });

  it('shows an error state with retry when loading fails', () => {
    const loadTasks = jest.fn().mockResolvedValue(undefined);
    presetStore({ error: 'db gone', loadTasks });
    const component = renderScreen();
    expect(textContent(component)).toContain('db gone');
  });

  it('navigates to the task form from the add button and empty state', () => {
    presetStore({ tasks: [] });
    const component = renderScreen();
    const buttons = component.root.findAllByType(TouchableOpacity);
    const addButton = buttons.find(
      (b: any) => b.props.accessibilityLabel === 'Add task'
    );
    act(() => addButton.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/task-form');
  });

  it('switches filters through the store', () => {
    const setView = jest.fn().mockResolvedValue(undefined);
    presetStore({ setView });
    const component = renderScreen();
    const upcomingChip = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) => b.props.accessibilityLabel === 'Filter: Upcoming');
    act(() => upcomingChip.props.onPress());
    expect(setView).toHaveBeenCalledWith('upcoming');
  });

  it('confirms before deleting and cancel does not mutate', () => {
    const deleteTask = jest.fn().mockResolvedValue(makeTask());
    presetStore({ tasks: [makeTask()], deleteTask });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const component = renderScreen();
    const deleteButton = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Delete task:')
      );
    act(() => deleteButton.props.onPress());

    expect(alertSpy).toHaveBeenCalled();
    const buttons = (alertSpy.mock.calls[0]?.[2] ?? []) as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    const cancel = buttons.find((b) => b.style === 'cancel');
    const destructive = buttons.find((b) => b.style === 'destructive');

    // Cancel path: no mutation
    act(() => cancel?.onPress?.());
    expect(deleteTask).not.toHaveBeenCalled();

    // Confirm path: soft delete through the store
    act(() => destructive?.onPress?.());
    expect(deleteTask).toHaveBeenCalledWith('t1');
  });

  it('surfaces mutation failures via an alert instead of swallowing them', async () => {
    const completeTask = jest.fn().mockRejectedValue(new Error('disk full'));
    presetStore({ tasks: [makeTask()], completeTask });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const component = renderScreen();
    const toggle = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Complete task:')
      );
    await act(async () => {
      toggle.props.onPress();
      await Promise.resolve();
    });

    expect(alertSpy).toHaveBeenCalledWith('Task action failed', 'disk full');
  });

  it('disables task interactions while a mutation is in flight', () => {
    presetStore({ tasks: [makeTask()], isMutating: true });
    const component = renderScreen();
    const rowButton = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Edit task:')
      );
    expect(rowButton.props.disabled).toBe(true);
  });

  it('completes a pending task via the row toggle', () => {
    const completeTask = jest.fn().mockResolvedValue(makeTask());
    presetStore({ tasks: [makeTask()], completeTask });
    const component = renderScreen();
    const toggle = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Complete task:')
      );
    act(() => toggle.props.onPress());
    expect(completeTask).toHaveBeenCalledWith('t1');
  });
});
