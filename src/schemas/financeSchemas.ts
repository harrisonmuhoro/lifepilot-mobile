import { z } from 'zod';
import { isoDateSchema } from './taskSchemas';

/**
 * Phase 2 decision: only income and expense are supported. 'transfer'
 * requires a proper account/double-entry model and is deferred — no
 * incomplete transfer records may be created.
 */
export const transactionTypeEnum = z.enum(['income', 'expense']);

/**
 * Central category taxonomy (Phase 2 decision: fixed, validated set — no
 * user-defined categories table yet). Values are stored verbatim in
 * `transactions.category`; the design leaves room for a categories table
 * later without restructuring the engine.
 */
export const INCOME_CATEGORIES = [
  'salary',
  'business',
  'freelance',
  'investment',
  'gift',
  'other',
] as const;

export const EXPENSE_CATEGORIES = [
  'food',
  'transport',
  'housing',
  'utilities',
  'healthcare',
  'education',
  'entertainment',
  'shopping',
  'personal_care',
  'other',
] as const;

export const incomeCategoryEnum = z.enum(INCOME_CATEGORIES);
export const expenseCategoryEnum = z.enum(EXPENSE_CATEGORIES);
export type IncomeCategory = z.infer<typeof incomeCategoryEnum>;
export type ExpenseCategory = z.infer<typeof expenseCategoryEnum>;
export type TransactionCategory = IncomeCategory | ExpenseCategory;

/** ISO-4217-shaped code: exactly 3 ASCII letters, normalized to uppercase. */
const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code');

const amountMinorSchema = z
  .number({ invalid_type_error: 'Amount in minor units must be an integer' })
  .int('Amount in minor units must be an integer')
  .positive('Amount must be greater than zero')
  .refine((n) => Number.isSafeInteger(n), 'Amount must be a safe integer');

export const transactionSchema = z.object({
  amount_minor: amountMinorSchema,
  type: transactionTypeEnum,
  category: z.string().min(1, 'Category is required'),
  description: z
    .string()
    .max(255, 'Description cannot exceed 255 characters')
    .optional(),
  date: isoDateSchema,
  currency: currencyCodeSchema.default('KES'),
});

export type TransactionFormData = z.infer<typeof transactionSchema>;

const transactionCreateBase = {
  amountMinor: amountMinorSchema,
  description: z
    .string()
    .max(255, 'Description cannot exceed 255 characters')
    .optional(),
  // Calendar-valid YYYY-MM-DD — rejects impossible dates like 2026-02-31.
  date: isoDateSchema,
  // KES default for new records; historical NULL currencies are never
  // produced here — NULL only exists on pre-existing rows.
  currency: currencyCodeSchema.default('KES'),
};

/**
 * Creation input (camelCase domain shape). A discriminated union enforces
 * that the category belongs to the transaction's type — an income
 * transaction cannot carry an expense category and vice versa.
 */
export const transactionCreateSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...transactionCreateBase,
      type: z.literal('income'),
      category: incomeCategoryEnum,
    })
    .strict(),
  z
    .object({
      ...transactionCreateBase,
      type: z.literal('expense'),
      category: expenseCategoryEnum,
    })
    .strict(),
]);

export type TransactionCreateInput = z.infer<typeof transactionCreateSchema>;
/** Caller-facing create payload — `currency` optional (defaults to KES). */
export type TransactionCreateRequest = z.input<typeof transactionCreateSchema>;

/**
 * Update input: partial field changes only. IDs, sync flags and
 * timestamps are not updatable here. `category` accepts either taxonomy
 * member because the effective type may also change — the repository
 * validates the merged (type, category) pair before persisting, so an
 * update can never produce an invalid combination.
 */
export const transactionUpdateSchema = z
  .object({
    amountMinor: amountMinorSchema.optional(),
    type: transactionTypeEnum.optional(),
    category: z.union([incomeCategoryEnum, expenseCategoryEnum]).optional(),
    // Nullable so callers can explicitly clear a description.
    description: z
      .string()
      .max(255, 'Description cannot exceed 255 characters')
      .nullable()
      .optional(),
    date: isoDateSchema.optional(),
    currency: currencyCodeSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Update must contain at least one field',
  });

export type TransactionUpdateInput = z.infer<typeof transactionUpdateSchema>;
/** Caller-facing update payload — all fields optional. */
export type TransactionUpdateRequest = z.input<typeof transactionUpdateSchema>;

/**
 * Calendar month selector value: YYYY-MM with a real month number.
 * Boundary arithmetic lives in utils/dates (monthRange).
 */
export const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format');

/**
 * List/filter options for transaction history. All fields optional;
 * `limit` is bounded so history queries can never be unbounded.
 */
export const transactionListOptionsSchema = z
  .object({
    type: transactionTypeEnum.optional(),
    category: z.string().min(1).optional(),
    currency: currencyCodeSchema.optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    limit: z.number().int().min(1).max(500).default(200),
  })
  .strict();

export type TransactionListOptionsInput = z.infer<
  typeof transactionListOptionsSchema
>;

/**
 * Date-range presets for the transaction-history screen. 'custom'
 * requires explicit `from`/`to`; the other presets resolve to concrete
 * calendar bounds in the service layer (Africa/Nairobi months).
 */
export const TRANSACTION_DATE_PRESETS = [
  'all',
  'this_month',
  'last_month',
  'custom',
] as const;
export const transactionDatePresetEnum = z.enum(TRANSACTION_DATE_PRESETS);
export type TransactionDatePreset = z.infer<typeof transactionDatePresetEnum>;

/** 'unknown' is an explicit filter for NULL-currency (unlabeled) rows. */
const historyCurrencySchema = z.union([
  currencyCodeSchema,
  z.literal('unknown'),
]);

/**
 * Transaction-history query (Phase 2.7). Filtering, searching and
 * pagination all happen in SQLite — the client never loads the full
 * history to filter in JavaScript. `cursor` is an opaque keyset token
 * returned by the repository; `limit` is page-bounded.
 */
export const transactionHistoryQuerySchema = z
  .object({
    type: transactionTypeEnum.optional(),
    category: z.union([incomeCategoryEnum, expenseCategoryEnum]).optional(),
    currency: historyCurrencySchema.optional(),
    /** Case-insensitive match against description and category. */
    search: z.string().trim().max(100).optional(),
    datePreset: transactionDatePresetEnum.default('all'),
    /** Required (and only meaningful) when datePreset is 'custom'. */
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    /** Page size — bounded so a page can never be unbounded. */
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    // A category must belong to the selected type's taxonomy.
    if (data.type === 'income' && data.category) {
      if (!incomeCategoryEnum.safeParse(data.category).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: 'Category is not valid for income',
        });
      }
    }
    if (data.type === 'expense' && data.category) {
      if (!expenseCategoryEnum.safeParse(data.category).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: 'Category is not valid for expense',
        });
      }
    }
    if (data.datePreset === 'custom') {
      if (!data.from || !data.to) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: 'Custom date range requires from and to',
        });
      } else if (data.from > data.to) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['to'],
          message: 'End date cannot precede start date',
        });
      }
    }
  });

export type TransactionHistoryQueryInput = z.input<
  typeof transactionHistoryQuerySchema
>;
export type TransactionHistoryQuery = z.infer<
  typeof transactionHistoryQuerySchema
>;

/**
 * Budget envelopes (Phase 2.5). A budget is a monthly spending plan for
 * ONE expense category in ONE explicit currency — never an account
 * balance, never a restriction on recording expenses.
 */
export const budgetCreateSchema = z
  .object({
    month: monthSchema,
    // Expense categories only — income categories are rejected by the enum.
    category: expenseCategoryEnum,
    amountMinor: amountMinorSchema,
    // Explicit currency required in storage; KES is the create default.
    currency: currencyCodeSchema.default('KES'),
  })
  .strict();

export type BudgetCreateInput = z.infer<typeof budgetCreateSchema>;
export type BudgetCreateRequest = z.input<typeof budgetCreateSchema>;

/**
 * Budget update: partial changes to the envelope identity/limit.
 * id/created_at/updated_at/deleted_at/synced are never updatable.
 * The repository validates the merged (month, category, currency)
 * identity against other active budgets before persisting.
 */
export const budgetUpdateSchema = z
  .object({
    month: monthSchema.optional(),
    category: expenseCategoryEnum.optional(),
    amountMinor: amountMinorSchema.optional(),
    currency: currencyCodeSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Update must contain at least one field',
  });

export type BudgetUpdateInput = z.infer<typeof budgetUpdateSchema>;
export type BudgetUpdateRequest = z.input<typeof budgetUpdateSchema>;

/**
 * Converts a major currency string or number (e.g. "1250.50" or 1250.5) to integer minor units (e.g. 125050)
 * without floating-point arithmetic errors.
 * Accepts only explicit decimal monetary formats: optional negative sign, integer part, optional 1-2 decimal places.
 * Strictly rejects scientific notation (1e3), hex (0x10), leading '+', malformed strings ('.50', '12.'), NaN, Infinity, and unsafe integers.
 */
export const toMinorUnits = (majorAmount: number | string): number => {
  if (
    majorAmount === null ||
    majorAmount === undefined ||
    (typeof majorAmount === 'string' && majorAmount.trim() === '')
  ) {
    throw new Error('Monetary amount cannot be empty');
  }

  let strValue: string;

  if (typeof majorAmount === 'number') {
    if (Number.isNaN(majorAmount)) {
      throw new Error('Invalid monetary amount format');
    }
    if (!Number.isFinite(majorAmount)) {
      throw new Error('Amount must be a finite number');
    }
    strValue = majorAmount.toString();
  } else {
    strValue = majorAmount.trim();
  }

  // Reject scientific notation (1e3), hex notation (0x10), or explicit '+' prefix (+12.50)
  if (
    strValue.includes('e') ||
    strValue.includes('E') ||
    strValue.includes('x') ||
    strValue.includes('X') ||
    strValue.startsWith('+')
  ) {
    throw new Error('Invalid monetary amount format');
  }

  // Strict decimal monetary regex: optional negative sign, at least 1 leading digit, optional '.' with 1 or 2 decimal digits
  const decimalMonetaryRegex = /^-?\d+(\.\d{1,2})?$/;
  if (!decimalMonetaryRegex.test(strValue)) {
    if (/^-?\d+\.\d{3,}$/.test(strValue)) {
      throw new Error('Monetary amount cannot have more than 2 decimal places');
    }
    throw new Error('Invalid monetary amount format');
  }

  const isNegative = strValue.startsWith('-');
  const cleanStr = isNegative ? strValue.slice(1) : strValue;
  const parts = cleanStr.split('.');
  const wholeStr = parts[0] ?? '0';
  const whole = parseInt(wholeStr, 10);
  const centsStr = (parts[1] ?? '00').padEnd(2, '0').slice(0, 2);
  const cents = parseInt(centsStr, 10);

  const minorUnits = whole * 100 + cents;
  const result = isNegative ? -minorUnits : minorUnits;

  if (!Number.isSafeInteger(result)) {
    throw new Error('Amount exceeds maximum safe numeric bound');
  }

  return result;
};

/**
 * Formats integer minor units (e.g. 125050) to display string (e.g. "KES 1,250.50").
 * Requires a safe integer minor unit value; non-integers, NaN, or non-finite values are rejected with an Error.
 */
export const formatMinorUnits = (
  minorUnits: number,
  currency: string = 'KES'
): string => {
  if (
    typeof minorUnits !== 'number' ||
    !Number.isInteger(minorUnits) ||
    !Number.isSafeInteger(minorUnits)
  ) {
    throw new Error('Amount in minor units must be a safe integer');
  }

  const absUnits = Math.abs(minorUnits);
  const whole = Math.floor(absUnits / 100);
  const cents = (absUnits % 100).toString().padStart(2, '0');
  const formattedWhole = whole.toLocaleString('en-US');
  const sign = minorUnits < 0 ? '-' : '';
  return `${sign}${currency} ${formattedWhole}.${cents}`;
};

/**
 * Savings targets and contributions (Phase 2.6). Progress is derived
 * ONLY from explicitly recorded contributions — never inferred from
 * income, expenses, net cash flow or unspent budgets.
 */
export const SAVINGS_TARGET_STATUSES = [
  'active',
  'completed',
  'archived',
] as const;
export const savingsTargetStatusEnum = z.enum(SAVINGS_TARGET_STATUSES);
export type SavingsTargetStatus = z.infer<typeof savingsTargetStatusEnum>;

const savingsNameSchema = z
  .string()
  .trim()
  .min(1, 'Target name is required')
  .max(100, 'Target name must be 100 characters or fewer');

// Nullable so callers can explicitly clear a description; undefined
// means "not provided" — matching the transaction update contract.
const savingsDescriptionSchema = z
  .string()
  .trim()
  .max(500, 'Description must be 500 characters or fewer')
  .nullable()
  .optional();

const targetDateSchema = isoDateSchema.nullish();

export const savingsTargetCreateSchema = z
  .object({
    name: savingsNameSchema,
    description: savingsDescriptionSchema,
    targetAmountMinor: amountMinorSchema,
    currency: currencyCodeSchema.default('KES'),
    targetDate: targetDateSchema,
  })
  .strict();
export type SavingsTargetCreateInput = z.infer<
  typeof savingsTargetCreateSchema
>;
export type SavingsTargetCreateRequest = z.input<
  typeof savingsTargetCreateSchema
>;

/**
 * Target update: name/description/amount/currency/targetDate only.
 * Status changes go through explicit lifecycle actions, never this
 * patch. Currency changes are additionally guarded at the service
 * layer once active contributions exist.
 */
export const savingsTargetUpdateSchema = z
  .object({
    name: savingsNameSchema.optional(),
    description: savingsDescriptionSchema.optional(),
    targetAmountMinor: amountMinorSchema.optional(),
    currency: currencyCodeSchema.optional(),
    targetDate: targetDateSchema,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Update must contain at least one field',
  });
export type SavingsTargetUpdateInput = z.infer<
  typeof savingsTargetUpdateSchema
>;
export type SavingsTargetUpdateRequest = z.input<
  typeof savingsTargetUpdateSchema
>;

export const savingsContributionCreateSchema = z
  .object({
    targetId: z.string().min(1, 'Target is required'),
    amountMinor: amountMinorSchema,
    contributionDate: isoDateSchema,
    description: savingsDescriptionSchema,
  })
  .strict();
export type SavingsContributionCreateInput = z.infer<
  typeof savingsContributionCreateSchema
>;
export type SavingsContributionCreateRequest = z.input<
  typeof savingsContributionCreateSchema
>;

/**
 * Contribution correction: amount/date/description only — a
 * contribution can never be reassigned to another target.
 */
export const savingsContributionUpdateSchema = z
  .object({
    amountMinor: amountMinorSchema.optional(),
    contributionDate: isoDateSchema.optional(),
    description: savingsDescriptionSchema,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Update must contain at least one field',
  });
export type SavingsContributionUpdateInput = z.infer<
  typeof savingsContributionUpdateSchema
>;
export type SavingsContributionUpdateRequest = z.input<
  typeof savingsContributionUpdateSchema
>;

/** Target list filter — archived targets never appear by default. */
export const savingsTargetListSchema = z
  .object({
    status: savingsTargetStatusEnum.optional(),
    includeArchived: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(200),
  })
  .strict();
export type SavingsTargetListOptions = z.infer<typeof savingsTargetListSchema>;
export type SavingsTargetListOptionsInput = z.input<
  typeof savingsTargetListSchema
>;

/** Contribution history filter for one target. */
export const savingsContributionListSchema = z
  .object({
    limit: z.number().int().min(1).max(500).default(100),
  })
  .strict();
export type SavingsContributionListOptions = z.infer<
  typeof savingsContributionListSchema
>;
export type SavingsContributionListOptionsInput = z.input<
  typeof savingsContributionListSchema
>;
