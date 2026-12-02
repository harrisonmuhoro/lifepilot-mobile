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

const ISO_MONTH_REGEX = /^(\d{4})-(\d{2})$/;

/**
 * Returns true when `value` is a well-formed calendar month in YYYY-MM
 * format with a real month number (01–12). Year 0000 is accepted —
 * proleptic calendar arithmetic stays consistent.
 */
export const isValidMonth = (value: string): boolean => {
  const match = ISO_MONTH_REGEX.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
};

/**
 * Resolves a YYYY-MM month to its half-open date range:
 * `from` = first day of the month (inclusive),
 * `toExclusive` = first day of the following month (exclusive).
 * Pure calendar arithmetic — December rolls into the next year.
 */
export const monthRange = (
  month: string
): { from: string; toExclusive: string } => {
  const match = ISO_MONTH_REGEX.exec(month);
  if (!match || !isValidMonth(month)) {
    throw new Error(`Invalid month: ${month}`);
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  const nextYear = monthNum === 12 ? year + 1 : year;
  const nextMonth = monthNum === 12 ? 1 : monthNum + 1;
  return {
    from: `${month}-01`,
    toExclusive: `${nextYear}-${pad2(nextMonth)}-01`,
  };
};

/** Current calendar month (YYYY-MM) in Africa/Nairobi. */
export const currentMonthInNairobi = (): string => todayInNairobi().slice(0, 7);

/**
 * Shifts a YYYY-MM month by `delta` months (negative = earlier).
 * Pure calendar arithmetic across year boundaries.
 */
export const shiftMonth = (month: string, delta: number): string => {
  const match = ISO_MONTH_REGEX.exec(month);
  if (!match || !isValidMonth(month)) {
    throw new Error(`Invalid month: ${month}`);
  }
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  const year = Math.floor(total / 12);
  const monthNum = (total % 12) + 1;
  return `${String(year).padStart(4, '0')}-${pad2(monthNum)}`;
};

const FULL_MONTH_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-12" → "December 2026". Throws on invalid month input. */
export const formatMonthLabel = (month: string): string => {
  const match = ISO_MONTH_REGEX.exec(month);
  if (!match || !isValidMonth(month)) {
    throw new Error(`Invalid month: ${month}`);
  }
  const monthNum = Number(match[2]);
  return `${FULL_MONTH_LABELS[monthNum - 1]} ${match[1]}`;
};

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "14:30" → "2:30 PM". Returns the input unchanged when malformed. */
export const formatTime12 = (hhmm: string): string => {
  const match = TIME_REGEX.exec(hhmm);
  if (!match) return hhmm;
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${match[2]} ${suffix}`;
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

/**
 * Current time in Africa/Nairobi as minutes since local midnight.
 * Used for "is this due time already past today" checks. Device clock
 * is converted via Intl so the result is correct regardless of the
 * device's own timezone.
 */
export const nairobiMinutesNow = (now: Date = new Date()): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NAIROBI_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? '0';
  // Intl can emit "24" for midnight in some locales — normalize.
  const hour = Number(get('hour')) % 24;
  return hour * 60 + Number(get('minute'));
};

/**
 * Returns the Africa/Nairobi calendar date (YYYY-MM-DD) of an ISO-8601
 * timestamp. Used to determine whether a task was completed "today".
 */
export const nairobiDateOf = (isoTimestamp: string): string | null => {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NAIROBI_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));

  const get = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  return toIsoDate(
    Number(get('year')),
    Number(get('month')),
    Number(get('day'))
  );
};
