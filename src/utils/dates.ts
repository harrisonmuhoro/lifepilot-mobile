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
