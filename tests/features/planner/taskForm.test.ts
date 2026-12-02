import {
  dueIsInPast,
  resolveDueDate,
  resolveDueTime,
} from '../../../src/features/planner/taskForm';

const TODAY = '2026-12-10';

describe('resolveDueDate', () => {
  it('returns null for no date', () => {
    expect(resolveDueDate('none', '', TODAY)).toBeNull();
  });

  it('resolves presets relative to the supplied today', () => {
    expect(resolveDueDate('today', '', TODAY)).toBe('2026-12-10');
    expect(resolveDueDate('tomorrow', '', TODAY)).toBe('2026-12-11');
    expect(resolveDueDate('nextWeek', '', TODAY)).toBe('2026-12-17');
  });

  it('handles month boundaries in presets', () => {
    expect(resolveDueDate('tomorrow', '', '2026-12-31')).toBe('2027-01-01');
  });

  it('accepts a valid custom date', () => {
    expect(resolveDueDate('custom', ' 2028-02-29 ', TODAY)).toBe('2028-02-29');
  });

  it('rejects empty custom input — Pick date requires a date', () => {
    expect(() => resolveDueDate('custom', '   ', TODAY)).toThrow(
      'Enter a due date'
    );
  });

  it('rejects invalid custom dates', () => {
    expect(() => resolveDueDate('custom', '2026-02-31', TODAY)).toThrow();
    expect(() => resolveDueDate('custom', 'not-a-date', TODAY)).toThrow();
  });
});

describe('resolveDueTime', () => {
  it('returns null for empty input', () => {
    expect(resolveDueTime('')).toBeNull();
    expect(resolveDueTime('   ')).toBeNull();
  });

  it('accepts valid 24-hour HH:MM values', () => {
    expect(resolveDueTime('09:30')).toBe('09:30');
    expect(resolveDueTime('23:59')).toBe('23:59');
    expect(resolveDueTime('00:00')).toBe('00:00');
  });

  it('rejects malformed times', () => {
    expect(() => resolveDueTime('9am')).toThrow('HH:MM');
    expect(() => resolveDueTime('24:00')).toThrow('HH:MM');
    expect(() => resolveDueTime('12:60')).toThrow('HH:MM');
    expect(() => resolveDueTime('14:30:00')).toThrow('HH:MM');
  });
});

describe('dueIsInPast', () => {
  const TODAY = '2026-12-10';
  const NOON = 12 * 60;

  it('is never past when there is no due date', () => {
    expect(dueIsInPast(null, '09:00', TODAY, NOON)).toBe(false);
    expect(dueIsInPast(null, null, TODAY, NOON)).toBe(false);
  });

  it('is past when the due date is before today', () => {
    expect(dueIsInPast('2026-12-09', null, TODAY, NOON)).toBe(true);
    expect(dueIsInPast('2026-12-09', '23:59', TODAY, NOON)).toBe(true);
  });

  it('is not past for a future date, with or without time', () => {
    expect(dueIsInPast('2026-12-11', null, TODAY, NOON)).toBe(false);
    expect(dueIsInPast('2026-12-11', '00:01', TODAY, NOON)).toBe(false);
  });

  it('today without a time is valid all day', () => {
    expect(dueIsInPast(TODAY, null, TODAY, NOON)).toBe(false);
  });

  it('today with a future time is valid', () => {
    expect(dueIsInPast(TODAY, '13:00', TODAY, NOON)).toBe(false);
  });

  it('today with a past time is rejected', () => {
    expect(dueIsInPast(TODAY, '11:59', TODAY, NOON)).toBe(true);
    expect(dueIsInPast(TODAY, '00:00', TODAY, NOON)).toBe(true);
  });
});
