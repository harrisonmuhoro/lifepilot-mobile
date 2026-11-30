import { z } from 'zod';

export const transactionTypeEnum = z.enum(['income', 'expense', 'transfer']);

export const transactionSchema = z.object({
  amount_minor: z
    .number({ invalid_type_error: 'Amount in minor units must be an integer' })
    .int('Amount in minor units must be an integer')
    .positive('Amount must be greater than zero'),
  type: transactionTypeEnum,
  category: z.string().min(1, 'Category is required'),
  description: z
    .string()
    .max(255, 'Description cannot exceed 255 characters')
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  currency: z
    .string()
    .length(3, 'Currency must be a 3-letter ISO code')
    .default('KES'),
});

export type TransactionFormData = z.infer<typeof transactionSchema>;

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
