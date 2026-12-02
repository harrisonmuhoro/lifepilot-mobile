import renderer, { act } from 'react-test-renderer';
import { TouchableOpacity } from 'react-native';
import { TaskRow } from '../../../src/components/planner/TaskRow';
import type { Task } from '../../../src/features/planner/types';

const baseTask: Task = {
  id: 'task-1',
  title: 'Buy groceries',
  description: null,
  status: 'pending',
  priority: 'high',
  dueDate: '2026-12-15',
  dueTime: null,
  completedAt: null,
  synced: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
};

const TODAY = '2026-12-10';

describe('TaskRow', () => {
  it('renders title, priority badge and due label', () => {
    let component: any;
    act(() => {
      component = renderer.create(<TaskRow task={baseTask} today={TODAY} />);
    });
    const json = JSON.stringify(component.toJSON());
    expect(json).toContain('Buy groceries');
    expect(json).toContain('high');
    expect(json).toContain('Dec 15');
  });

  it('shows Overdue for past-due active tasks', () => {
    const overdue = { ...baseTask, dueDate: '2026-12-01' };
    let component: any;
    act(() => {
      component = renderer.create(<TaskRow task={overdue} today={TODAY} />);
    });
    expect(JSON.stringify(component.toJSON())).toContain('Overdue');
  });

  it('invokes onPress with the task when the row is tapped', () => {
    const onPress = jest.fn();
    let component: any;
    act(() => {
      component = renderer.create(
        <TaskRow task={baseTask} today={TODAY} onPress={onPress} />
      );
    });
    const row = component.root.findAllByType(TouchableOpacity)[0];
    act(() => row.props.onPress());
    expect(onPress).toHaveBeenCalledWith(baseTask);
  });

  it('invokes onComplete for pending tasks and onReopen for completed ones', () => {
    const onComplete = jest.fn();
    const onReopen = jest.fn();
    const completed = {
      ...baseTask,
      status: 'completed' as const,
      completedAt: '2026-12-10T10:00:00.000Z',
    };

    let pending: any;
    act(() => {
      pending = renderer.create(
        <TaskRow task={baseTask} today={TODAY} onComplete={onComplete} />
      );
    });
    const pendingToggle = pending.root.findAllByType(TouchableOpacity)[1];
    act(() => pendingToggle.props.onPress());
    expect(onComplete).toHaveBeenCalledWith(baseTask);

    let done: any;
    act(() => {
      done = renderer.create(
        <TaskRow task={completed} today={TODAY} onReopen={onReopen} />
      );
    });
    const doneToggle = done.root.findAllByType(TouchableOpacity)[1];
    act(() => doneToggle.props.onPress());
    expect(onReopen).toHaveBeenCalledWith(completed);
  });
});
