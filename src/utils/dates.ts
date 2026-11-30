/**
 * Date helpers for LifePilot.
 *
 * Date-only values (due dates) are stored as YYYY-MM-DD calendar dates and
 * must never be round-tripped through UTC parsing, which can shift the day.
 * All validation here is pure calendar arithmetic — no timezone conversion.
 */

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number => {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
};

/**
 * Returns true when `value` is a real calendar date in YYYY-MM-DD format.
 * Rejects malformed strings and impossible dates (e.g. 2026-02-31,
 * 2027-02-29, 2026-13-01) without any UTC conversion.
 */
export const isValidCalendarDate = (value: string): boolean => {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
};

const NAIROBI_TZ = 'Africa/Nairobi';

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toIsoDate = (year: number, month: number, day: number): string =>
  `${year}-${pad2(month)}-${pad2(day)}`;

/**
 * Returns today's calendar date (YYYY-MM-DD) in Africa/Nairobi — the single
 * source of truth for "today" across the app. Uses Intl so it stays correct
 * regardless of the device's own timezone.
 */
export const todayInNairobi = (): string => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NAIROBI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const get = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  return toIsoDate(
    Number(get('year')),
    Number(get('month')),
    Number(get('day'))
  );
};

/**
 * Adds `n` days to a YYYY-MM-DD calendar date. Uses UTC arithmetic purely as
 * a day counter — components are extracted and reassembled manually so no
 * local/UTC day shift can occur.
 */
export const addDays = (isoDate: string, n: number): string => {
  const match = ISO_DATE_REGEX.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const shifted = new Date(Date.UTC(year, month - 1, day + n));
  return toIsoDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate()
  );
};

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Human-readable due-date label for task rows.
 * Returns null when there is no due date. `today` must be supplied by the
 * caller (todayInNairobi) so the function stays pure and testable.
 */
export const formatDueDate = (
  dueDate: string | null,
  today: string,
  completed = false
): string | null => {
  if (!dueDate) return null;

  if (!completed) {
    if (dueDate < today) return 'Overdue';
    if (dueDate === today) return 'Today';
    if (dueDate === addDays(today, 1)) return 'Tomorrow';
  }

  const match = ISO_DATE_REGEX.exec(dueDate);
  if (!match) return dueDate;
  const month = MONTH_LABELS[Number(match[2]) - 1];
  const day = Number(match[3]);
  const year = Number(match[1]);
  const todayYear = Number(ISO_DATE_REGEX.exec(today)?.[1]);
  return year === todayYear ? `${month} ${day}` : `${month} ${day}, ${year}`;
};
