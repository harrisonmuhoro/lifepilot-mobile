import { resolveDueDate } from '../../../src/features/planner/taskForm';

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
