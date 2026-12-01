import {
  buildCreatePayload,
  categoriesForType,
  categoryLabel,
  dateChoiceFor,
  isCategoryValidForType,
  minorToMajorInput,
  parseAmountInput,
  resolveTransactionDate,
} from '../../../src/features/finance/transactionForm';
import {
  INCOME_CATEGORIES,
  EXPENSE_CATEGORIES,
} from '../../../src/schemas/financeSchemas';

const TODAY = '2026-12-10';

describe('categoryLabel', () => {
  it('humanizes snake_case categories', () => {
    expect(categoryLabel('personal_care')).toBe('Personal care');
    expect(categoryLabel('salary')).toBe('Salary');
  });
});

describe('categoriesForType / isCategoryValidForType', () => {
  it('returns the fixed taxonomy per type', () => {
    expect(categoriesForType('income')).toEqual(INCOME_CATEGORIES);
    expect(categoriesForType('expense')).toEqual(EXPENSE_CATEGORIES);
  });

  it('validates categories against the selected type', () => {
    expect(isCategoryValidForType('income', 'salary')).toBe(true);
    expect(isCategoryValidForType('income', 'food')).toBe(false);
    expect(isCategoryValidForType('expense', 'food')).toBe(true);
    expect(isCategoryValidForType('expense', 'salary')).toBe(false);
    expect(isCategoryValidForType('expense', 'bribes')).toBe(false);
  });
});

describe('parseAmountInput', () => {
  it('parses major units to integer minor units', () => {
    expect(parseAmountInput('1250.50')).toBe(125050);
    expect(parseAmountInput('42')).toBe(4200);
    expect(parseAmountInput(' 7.05 ')).toBe(705);
    expect(parseAmountInput('0.01')).toBe(1);
  });

  it('rejects empty input', () => {
    expect(() => parseAmountInput('')).toThrow('Amount is required');
    expect(() => parseAmountInput('   ')).toThrow('Amount is required');
  });

  it('rejects zero and negative amounts', () => {
    expect(() => parseAmountInput('0')).toThrow('greater than zero');
    expect(() => parseAmountInput('0.00')).toThrow('greater than zero');
    expect(() => parseAmountInput('-5')).toThrow('greater than zero');
  });

  it('rejects malformed and >2-decimal values', () => {
    expect(() => parseAmountInput('abc')).toThrow();
    expect(() => parseAmountInput('12.345')).toThrow(
      'more than 2 decimal places'
    );
    expect(() => parseAmountInput('1e3')).toThrow();
    expect(() => parseAmountInput('.50')).toThrow();
  });
});

describe('minorToMajorInput', () => {
  it('formats minor units as a major-unit input string', () => {
    expect(minorToMajorInput(125050)).toBe('1250.50');
    expect(minorToMajorInput(5)).toBe('0.05');
    expect(minorToMajorInput(4200)).toBe('42.00');
  });

  it('round-trips with parseAmountInput', () => {
    expect(parseAmountInput(minorToMajorInput(999999))).toBe(999999);
  });

  it('rejects unsafe or negative values', () => {
    expect(() => minorToMajorInput(-1)).toThrow();
    expect(() => minorToMajorInput(1.5)).toThrow();
    expect(() => minorToMajorInput(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });
});

describe('resolveTransactionDate', () => {
  it('resolves presets relative to the supplied today', () => {
    expect(resolveTransactionDate('today', '', TODAY)).toBe(TODAY);
    expect(resolveTransactionDate('yesterday', '', TODAY)).toBe('2026-12-09');
    expect(resolveTransactionDate('yesterday', '', '2026-01-01')).toBe(
      '2025-12-31'
    );
  });

  it('accepts a valid custom date', () => {
    expect(resolveTransactionDate('custom', ' 2028-02-29 ', TODAY)).toBe(
      '2028-02-29'
    );
  });

  it('rejects empty and invalid custom dates', () => {
    expect(() => resolveTransactionDate('custom', '  ', TODAY)).toThrow(
      'Enter a date'
    );
    expect(() => resolveTransactionDate('custom', '2026-02-31', TODAY)).toThrow(
      'valid date'
    );
    expect(() => resolveTransactionDate('custom', '17/11/2026', TODAY)).toThrow(
      'valid date'
    );
  });
});

describe('dateChoiceFor', () => {
  it('maps stored dates back to preset choices', () => {
    expect(dateChoiceFor(TODAY, TODAY)).toBe('today');
    expect(dateChoiceFor('2026-12-09', TODAY)).toBe('yesterday');
    expect(dateChoiceFor('2026-11-01', TODAY)).toBe('custom');
  });
});

describe('buildCreatePayload', () => {
  const base = {
    amountMinor: 125050,
    description: 'Lunch',
    date: '2026-11-17',
  };

  it('builds a valid expense payload with KES default', () => {
    const payload = buildCreatePayload({
      ...base,
      type: 'expense',
      category: 'food',
    });
    expect(payload.type).toBe('expense');
    expect(payload.category).toBe('food');
    expect(payload.currency).toBe('KES');
  });

  it('builds a valid income payload with explicit currency', () => {
    const payload = buildCreatePayload({
      ...base,
      type: 'income',
      category: 'salary',
      currency: 'usd',
    });
    expect(payload.currency).toBe('USD');
  });

  it('rejects a type/category mismatch regardless of form state', () => {
    expect(() =>
      buildCreatePayload({ ...base, type: 'income', category: 'food' })
    ).toThrow();
    expect(() =>
      buildCreatePayload({ ...base, type: 'expense', category: 'salary' })
    ).toThrow();
  });

  it('rejects invalid amounts and dates', () => {
    expect(() =>
      buildCreatePayload({
        ...base,
        amountMinor: 0,
        type: 'expense',
        category: 'food',
      })
    ).toThrow();
    expect(() =>
      buildCreatePayload({
        ...base,
        date: '2026-02-31',
        type: 'expense',
        category: 'food',
      })
    ).toThrow();
  });
});
