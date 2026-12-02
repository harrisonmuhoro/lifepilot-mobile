import {
  planReminderSync,
  reminderTriggerFor,
} from '../../src/services/notifications/taskReminders';
import type { Task } from '../../src/features/planner/types';

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  title: 'Call supplier',
  description: null,
  status: 'pending',
  priority: 'medium',
  dueDate: '2026-12-10',
  dueTime: null,
  completedAt: null,
  synced: true,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  deletedAt: null,
  ...over,
});

describe('reminderTriggerFor', () => {
  it('returns 09:00 local on the due date for a future date', () => {
    const now = new Date(2026, 11, 1, 12, 0, 0); // Dec 1, noon local
    const trigger = reminderTriggerFor('2026-12-10', null, now);
    expect(trigger).not.toBeNull();
    expect(trigger!.getFullYear()).toBe(2026);
    expect(trigger!.getMonth()).toBe(11);
    expect(trigger!.getDate()).toBe(10);
    expect(trigger!.getHours()).toBe(9);
    expect(trigger!.getMinutes()).toBe(0);
  });

  it('keeps today 09:00 when it is still in the future', () => {
    const now = new Date(2026, 11, 10, 8, 0, 0);
    const trigger = reminderTriggerFor('2026-12-10', null, now);
    expect(trigger!.getDate()).toBe(10);
    expect(trigger!.getHours()).toBe(9);
  });

  it('rolls to tomorrow 09:00 when today 09:00 already passed', () => {
    const now = new Date(2026, 11, 10, 15, 0, 0);
    const trigger = reminderTriggerFor('2026-12-10', null, now);
    expect(trigger!.getDate()).toBe(11);
    expect(trigger!.getHours()).toBe(9);
  });

  it('returns null for invalid dates', () => {
    expect(reminderTriggerFor('not-a-date')).toBeNull();
    expect(reminderTriggerFor('2026-02-31')).toBeNull();
  });

  it('fires at the due time when one is set', () => {
    const now = new Date(2026, 11, 1, 12, 0, 0);
    const trigger = reminderTriggerFor('2026-12-10', '14:30', now);
    expect(trigger!.getDate()).toBe(10);
    expect(trigger!.getHours()).toBe(14);
    expect(trigger!.getMinutes()).toBe(30);
  });

  it('rolls a passed due time to the next day at the same time', () => {
    const now = new Date(2026, 11, 10, 15, 0, 0);
    const trigger = reminderTriggerFor('2026-12-10', '14:30', now);
    expect(trigger!.getDate()).toBe(11);
    expect(trigger!.getHours()).toBe(14);
    expect(trigger!.getMinutes()).toBe(30);
  });

  it('ignores malformed due times and falls back to 09:00', () => {
    const now = new Date(2026, 11, 1, 12, 0, 0);
    const trigger = reminderTriggerFor('2026-12-10', '9am', now);
    expect(trigger!.getHours()).toBe(9);
    expect(trigger!.getMinutes()).toBe(0);
  });
});

describe('planReminderSync', () => {
  const now = new Date(2026, 11, 1, 12, 0, 0);

  it('schedules a reminder for a pending task with a due date', () => {
    const plan = planReminderSync([task()], [], now);
    expect(plan.toSchedule).toHaveLength(1);
    expect(plan.toSchedule[0]?.taskId).toBe('t1');
    expect(plan.toCancel).toHaveLength(0);
  });

  it('skips tasks without a due date or already completed', () => {
    const plan = planReminderSync(
      [task({ dueDate: null }), task({ id: 't2', status: 'completed' })],
      [],
      now
    );
    expect(plan.toSchedule).toHaveLength(0);
  });

  it('cancels reminders for tasks no longer pending', () => {
    const scheduled = [
      {
        identifier: 'task-reminder-t1',
        trigger: { type: 'date', timestamp: 1765430400000 },
      },
    ];
    const plan = planReminderSync(
      [task({ status: 'completed' })],
      scheduled,
      now
    );
    expect(plan.toCancel).toEqual(['task-reminder-t1']);
    expect(plan.toSchedule).toHaveLength(0);
  });

  it('reschedules when the due date changed', () => {
    const oldTrigger = reminderTriggerFor('2026-12-05', null, now)!;
    const scheduled = [
      {
        identifier: 'task-reminder-t1',
        trigger: { type: 'date', timestamp: oldTrigger.getTime() },
      },
    ];
    const plan = planReminderSync([task()], scheduled, now);
    expect(plan.toSchedule).toHaveLength(1);
    expect(plan.toSchedule[0]?.trigger.getTime()).not.toBe(
      oldTrigger.getTime()
    );
  });

  it('does not touch notifications owned by other features', () => {
    const scheduled = [
      { identifier: 'finance-reminder-x', trigger: { timestamp: 123 } },
      { identifier: 'task-reminder-t9', trigger: { timestamp: 123 } },
    ];
    const plan = planReminderSync([], scheduled, now);
    // Only task-reminder-* ids are managed; t9 has no matching task.
    expect(plan.toCancel).toEqual(['task-reminder-t9']);
  });

  it('accepts second-precision timestamps from native triggers', () => {
    const trigger = reminderTriggerFor('2026-12-10', null, now)!;
    const seconds = Math.floor(trigger.getTime() / 1000);
    const scheduled = [
      {
        identifier: 'task-reminder-t1',
        trigger: { type: 'date', timestamp: seconds },
      },
    ];
    const plan = planReminderSync([task()], scheduled, now);
    expect(plan.toSchedule).toHaveLength(0);
  });
});
