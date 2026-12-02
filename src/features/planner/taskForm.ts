import { dueTimeSchema, isoDateSchema } from '../../schemas/taskSchemas';
import { addDays } from '../../utils/dates';

export type DueChoice = 'none' | 'today' | 'tomorrow' | 'nextWeek' | 'custom';

const PRESET_DAYS: Record<Exclude<DueChoice, 'custom'>, number | null> = {
  none: null,
  today: 0,
  tomorrow: 1,
  nextWeek: 7,
};

/**
 * Resolves the form's due-date selection to a YYYY-MM-DD string, null
 * (no due date), for use with TaskService create/update. Throws on an
 * invalid custom date so the form can surface a validation error.
 */
export const resolveDueDate = (
  choice: DueChoice,
  customDate: string,
  today: string
): string | null => {
  if (choice === 'custom') {
    const trimmed = customDate.trim();
    if (!trimmed) {
      throw new Error('Enter a due date or choose No date');
    }
    const parsed = isoDateSchema.safeParse(trimmed);
    if (!parsed.success) {
      throw new Error('Due date must be a valid date in YYYY-MM-DD format');
    }
    return trimmed;
  }
  const days = PRESET_DAYS[choice];
  return days === null ? null : addDays(today, days);
};

/**
 * Resolves the optional due-time field. Empty string means "no time"
 * (reminders fall back to 09:00). Throws on a malformed value so the
 * form can surface a validation error.
 */
export const resolveDueTime = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = dueTimeSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new Error('Due time must be in HH:MM format');
  }
  return trimmed;
};

/**
 * True when the resolved due date/time is already in the past relative
 * to `today` (YYYY-MM-DD) and `nowMinutes` (minutes since local midnight).
 * A bare due date (no time) is only "past" when the date itself is
 * before today — a task due today is valid all day. When a time is set
 * on today's date, the time must still be in the future.
 */
export const dueIsInPast = (
  dueDate: string | null,
  dueTime: string | null,
  today: string,
  nowMinutes: number
): boolean => {
  if (!dueDate) return false;
  if (dueDate < today) return true;
  if (dueDate > today || !dueTime) return false;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(dueTime);
  if (!match) return false;
  return Number(match[1]) * 60 + Number(match[2]) < nowMinutes;
};
