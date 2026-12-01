import {
  isValidCalendarDate,
  isValidMonth,
  monthRange,
  shiftMonth,
  currentMonthInNairobi,
  formatMonthLabel,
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

  describe('month helpers', () => {
    describe('isValidMonth', () => {
      it('accepts well-formed months', () => {
        expect(isValidMonth('2026-01')).toBe(true);
        expect(isValidMonth('2026-12')).toBe(true);
        expect(isValidMonth('2024-02')).toBe(true);
      });

      it('rejects malformed and out-of-range months', () => {
        expect(isValidMonth('2026-13')).toBe(false);
        expect(isValidMonth('2026-00')).toBe(false);
        expect(isValidMonth('2026-1')).toBe(false);
        expect(isValidMonth('26-01')).toBe(false);
        expect(isValidMonth('2026-01-01')).toBe(false);
        expect(isValidMonth('December 2026')).toBe(false);
        expect(isValidMonth('')).toBe(false);
      });
    });

    describe('monthRange', () => {
      it('returns first-of-month to first-of-next-month', () => {
        expect(monthRange('2026-12')).toEqual({
          from: '2026-12-01',
          toExclusive: '2027-01-01',
        });
        expect(monthRange('2026-01')).toEqual({
          from: '2026-01-01',
          toExclusive: '2026-02-01',
        });
        expect(monthRange('2026-02')).toEqual({
          from: '2026-02-01',
          toExclusive: '2026-03-01',
        });
      });

      it('handles the December→January year transition', () => {
        expect(monthRange('2025-12').toExclusive).toBe('2026-01-01');
      });

      it('throws on invalid months — no silent normalization', () => {
        expect(() => monthRange('2026-13')).toThrow();
        expect(() => monthRange('not-a-month')).toThrow();
      });
    });

    describe('shiftMonth', () => {
      it('shifts across month and year boundaries', () => {
        expect(shiftMonth('2026-12', 1)).toBe('2027-01');
        expect(shiftMonth('2026-01', -1)).toBe('2025-12');
        expect(shiftMonth('2026-06', 3)).toBe('2026-09');
        expect(shiftMonth('2026-06', -6)).toBe('2025-12');
        expect(shiftMonth('2026-02', 12)).toBe('2027-02');
      });

      it('throws on invalid input', () => {
        expect(() => shiftMonth('2026-00', 1)).toThrow();
      });
    });

    describe('currentMonthInNairobi / formatMonthLabel', () => {
      it('derives the current month from the Nairobi date', () => {
        expect(currentMonthInNairobi()).toBe(todayInNairobi().slice(0, 7));
        expect(currentMonthInNairobi()).toMatch(/^\d{4}-\d{2}$/);
      });

      it('formats month labels', () => {
        expect(formatMonthLabel('2026-12')).toBe('December 2026');
        expect(formatMonthLabel('2024-02')).toBe('February 2024');
        expect(() => formatMonthLabel('2026-13')).toThrow();
      });
    });
  });
});
