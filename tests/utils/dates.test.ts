import {
  isValidCalendarDate,
  todayInNairobi,
  addDays,
  formatDueDate,
} from '../../src/utils/dates';

describe('dates utils', () => {
  describe('todayInNairobi', () => {
    it('returns a valid YYYY-MM-DD calendar date', () => {
      const today = todayInNairobi();
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(isValidCalendarDate(today)).toBe(true);
    });
  });

  describe('addDays', () => {
    it('adds days within a month', () => {
      expect(addDays('2026-12-10', 5)).toBe('2026-12-15');
    });

    it('crosses month boundaries', () => {
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
      expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    });

    it('handles leap years', () => {
      expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
      expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    });

    it('supports negative offsets', () => {
      expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    });

    it('rejects invalid input', () => {
      expect(() => addDays('not-a-date', 1)).toThrow();
    });
  });

  describe('formatDueDate', () => {
    const today = '2026-12-10';

    it('returns null for no due date', () => {
      expect(formatDueDate(null, today)).toBeNull();
    });

    it('labels overdue, today and tomorrow for active tasks', () => {
      expect(formatDueDate('2026-12-09', today)).toBe('Overdue');
      expect(formatDueDate('2026-12-10', today)).toBe('Today');
      expect(formatDueDate('2026-12-11', today)).toBe('Tomorrow');
    });

    it('does not label completed tasks as overdue/today/tomorrow', () => {
      expect(formatDueDate('2026-12-09', today, true)).toBe('Dec 9');
      expect(formatDueDate('2026-12-10', today, true)).toBe('Dec 10');
    });

    it('formats future dates with month name', () => {
      expect(formatDueDate('2026-12-25', today)).toBe('Dec 25');
      expect(formatDueDate('2027-01-05', today)).toBe('Jan 5, 2027');
    });
  });
});
