import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import type { Task } from '../../features/planner/types';
import { isValidCalendarDate } from '../../utils/dates';
import { logger } from '../../utils/logger';

const TAG = 'TaskReminders';
const CHANNEL_ID = 'task-reminders';
const REMINDER_HOUR = 9; // fallback 09:00 device-local when no due time
const IDENTIFIER_PREFIX = 'task-reminder-';

const identifierFor = (taskId: string): string =>
  `${IDENTIFIER_PREFIX}${taskId}`;

const taskIdFromIdentifier = (identifier: string): string | null =>
  identifier.startsWith(IDENTIFIER_PREFIX)
    ? identifier.slice(IDENTIFIER_PREFIX.length)
    : null;

/**
 * Builds the local Date for a task's reminder: the due time (HH:MM) on
 * the due date, or 09:00 when the task has no time. If that moment has
 * already passed, reminders roll to the next day at the same time so a
 * missed task still nudges the user once.
 */
export const reminderTriggerFor = (
  dueDate: string,
  dueTime?: string | null,
  now: Date = new Date()
): Date | null => {
  if (!isValidCalendarDate(dueDate)) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate);
  if (!match) return null;
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(dueTime ?? '');
  const hour = timeMatch ? Number(timeMatch[1]) : REMINDER_HOUR;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const trigger = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    hour,
    minute,
    0,
    0
  );
  if (trigger.getTime() <= now.getTime()) {
    trigger.setDate(trigger.getDate() + 1);
  }
  return trigger;
};

interface DesiredReminder {
  taskId: string;
  trigger: Date;
}

/** Normalizes a scheduled trigger's fire time to epoch milliseconds.
 * Native date triggers may report `timestamp` in seconds or `date` in ms
 * depending on platform/version — accept both shapes defensively. */
const triggerTimeMs = (trigger: unknown): number | null => {
  if (typeof trigger !== 'object' || trigger === null) return null;
  const t = trigger as { timestamp?: unknown; date?: unknown };
  const raw =
    typeof t.timestamp === 'number'
      ? t.timestamp
      : typeof t.date === 'number'
        ? t.date
        : null;
  if (raw === null) return null;
  // Heuristic: values below ~2001-09 in ms are almost certainly seconds.
  return raw < 1_000_000_000_000 ? raw * 1000 : raw;
};

/**
 * Pure diff between desired reminders (pending tasks with a due date)
 * and currently scheduled ones. Exported for tests — no native calls.
 */
export const planReminderSync = (
  tasks: Task[],
  scheduled: { identifier: string; trigger?: unknown }[],
  now: Date = new Date()
): { toSchedule: DesiredReminder[]; toCancel: string[] } => {
  const desired = new Map<string, DesiredReminder>();
  for (const task of tasks) {
    if (task.status !== 'pending' || !task.dueDate) continue;
    const trigger = reminderTriggerFor(task.dueDate, task.dueTime, now);
    if (trigger) desired.set(task.id, { taskId: task.id, trigger });
  }

  const scheduledByTask = new Map<string, number>();
  for (const item of scheduled) {
    const taskId = taskIdFromIdentifier(item.identifier);
    const ms = triggerTimeMs(item.trigger);
    if (taskId && ms !== null) {
      scheduledByTask.set(taskId, ms);
    }
  }

  const toSchedule: DesiredReminder[] = [];
  const toCancel: string[] = [];

  for (const [taskId, want] of desired) {
    const have = scheduledByTask.get(taskId);
    // Reschedule when missing or the trigger moved (e.g. due date edited).
    if (have === undefined || have !== want.trigger.getTime()) {
      toSchedule.push(want);
    }
  }
  for (const taskId of scheduledByTask.keys()) {
    if (!desired.has(taskId)) {
      toCancel.push(identifierFor(taskId));
    }
  }
  return { toSchedule, toCancel };
};

interface NotificationAccess {
  allowed: boolean;
  channelReady: boolean;
}

const ensureChannelAndPermission = async (): Promise<NotificationAccess> => {
  let channelReady = Platform.OS !== 'android';
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Task reminders',
        importance: AndroidImportance.DEFAULT,
      });
      channelReady = true;
    }
  } catch (err) {
    // Expo Go's notification channel manager can throw a native NPE;
    // reminders still work via the default channel, so continue.
    logger.warn(TAG, 'Failed to create notification channel', err);
  }
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) return { allowed: true, channelReady };
    if (!existing.canAskAgain) return { allowed: false, channelReady };
    const requested = await Notifications.requestPermissionsAsync();
    return { allowed: requested.granted, channelReady };
  } catch (err) {
    logger.error(TAG, 'Notification permission check failed', err);
    return { allowed: false, channelReady };
  }
};

/**
 * Reconciles scheduled local notifications with the current task list:
 * schedules 09:00 reminders for pending tasks with a due date and cancels
 * reminders for completed/deleted/re-dated tasks. Never throws — reminder
 * failure must not break task workflows. Returns true when synced.
 */
export const reconcileTaskReminders = async (
  tasks: Task[]
): Promise<boolean> => {
  try {
    const access = await ensureChannelAndPermission();
    if (!access.allowed) return false;

    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const plan = planReminderSync(tasks, scheduled);

    await Promise.all(
      plan.toCancel.map((id) =>
        Notifications.cancelScheduledNotificationAsync(id).catch(() => {})
      )
    );

    for (const { taskId, trigger } of plan.toSchedule) {
      const task = tasks.find((t) => t.id === taskId);
      await Notifications.scheduleNotificationAsync({
        identifier: identifierFor(taskId),
        content: {
          title: 'Task reminder',
          body: task?.title ?? 'You have a task due',
          sound: true,
          data: { taskId },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: trigger,
          ...(access.channelReady ? { channelId: CHANNEL_ID } : {}),
        },
      });
    }
    return true;
  } catch (err) {
    logger.error(TAG, 'Failed to reconcile task reminders', err);
    return false;
  }
};
