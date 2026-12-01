import { isoDateSchema } from '../../schemas/taskSchemas';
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
