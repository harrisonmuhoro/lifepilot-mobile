import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  expenseCategoryEnum,
  incomeCategoryEnum,
  transactionCreateSchema,
  type TransactionCategory,
  type TransactionCreateRequest,
} from '../../schemas/financeSchemas';
import { isoDateSchema } from '../../schemas/taskSchemas';
import type { TransactionType } from './types';
import { addDays } from '../../utils/dates';
import { toMinorUnits } from '../../schemas/financeSchemas';

/** Human-readable label for a stored snake_case category value. */
export const categoryLabel = (category: string): string => {
  const words = category.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The fixed category options valid for a transaction type. */
export const categoriesForType = (
  type: TransactionType
): readonly TransactionCategory[] =>
  type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

/** True when `category` belongs to `type`'s taxonomy. */
export const isCategoryValidForType = (
  type: TransactionType,
  category: string
): boolean =>
  type === 'income'
    ? incomeCategoryEnum.safeParse(category).success
    : expenseCategoryEnum.safeParse(category).success;

/**
 * Parses a major-unit amount string (e.g. "1250.50") into integer minor
 * units. Rejects empty, zero, negative, malformed and >2-decimal input —
 * all conversion goes through toMinorUnits (no float math).
 */
export const parseAmountInput = (input: string): number => {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Amount is required');
  }
  const minor = toMinorUnits(trimmed);
  if (minor <= 0) {
    throw new Error('Amount must be greater than zero');
  }
  return minor;
};

/**
 * Converts stored integer minor units back to a major-unit input string
 * (e.g. 125050 → "1250.50") using integer arithmetic only.
 */
export const minorToMajorInput = (minorUnits: number): string => {
  if (!Number.isSafeInteger(minorUnits) || minorUnits < 0) {
    throw new Error('Invalid minor-unit amount');
  }
  const whole = Math.floor(minorUnits / 100);
  const cents = minorUnits % 100;
  return `${whole}.${String(cents).padStart(2, '0')}`;
};

export type TransactionDateChoice = 'today' | 'yesterday' | 'custom';

/**
 * Resolves the form's date selection to a required YYYY-MM-DD string.
 * Unlike task due dates there is no "no date" option — every transaction
 * needs a calendar date. Throws on invalid custom input.
 */
export const resolveTransactionDate = (
  choice: TransactionDateChoice,
  customDate: string,
  today: string
): string => {
  if (choice === 'custom') {
    const trimmed = customDate.trim();
    if (!trimmed) {
      throw new Error('Enter a date or choose a preset');
    }
    const parsed = isoDateSchema.safeParse(trimmed);
    if (!parsed.success) {
      throw new Error('Date must be a valid date in YYYY-MM-DD format');
    }
    return trimmed;
  }
  return choice === 'today' ? today : addDays(today, -1);
};

/** Infers the date choice for edit-mode prefill from a stored date. */
export const dateChoiceFor = (
  date: string,
  today: string
): TransactionDateChoice => {
  if (date === today) return 'today';
  if (date === addDays(today, -1)) return 'yesterday';
  return 'custom';
};

export interface TransactionFormFields {
  amountMinor: number;
  type: TransactionType;
  category: TransactionCategory;
  description?: string;
  date: string;
  /** Omit to let the schema apply the KES default (create) or preserve
   *  an existing value (update). */
  currency?: string;
}

/**
 * Builds a create payload and validates it through the discriminated
 * union schema, so the returned value always satisfies the
 * type↔category contract regardless of how the form state was built.
 */
export const buildCreatePayload = (
  fields: TransactionFormFields
): TransactionCreateRequest =>
  transactionCreateSchema.parse({
    amountMinor: fields.amountMinor,
    type: fields.type,
    category: fields.category,
    description: fields.description,
    date: fields.date,
    ...(fields.currency ? { currency: fields.currency } : {}),
  });
