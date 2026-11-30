import { z } from 'zod';
import { isValidCalendarDate } from '../utils/dates';

export const taskPriorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);
export const taskStatusEnum = z.enum([
  'pending',
  'in_progress',
  'completed',
  'archived',
]);

/**
 * Calendar-valid YYYY-MM-DD date. The regex alone accepts impossible dates
 * like 2026-02-31; the refinement checks real calendar arithmetic.
 */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine(isValidCalendarDate, 'Date must be a valid calendar date');

const taskFields = {
  title: z
    .string()
    .trim()
    .min(1, 'Task title is required')
    .max(120, 'Title cannot exceed 120 characters'),
  description: z
    .string()
    .max(1000, 'Description cannot exceed 1000 characters')
    .optional(),
  priority: taskPriorityEnum.default('medium'),
  dueDate: isoDateSchema.optional(),
};

export const taskSchema = z.object({
  ...taskFields,
  status: taskStatusEnum.default('pending'),
});

export type TaskFormData = z.infer<typeof taskSchema>;

/**
 * Creation input: callers cannot choose status — new tasks always start as
 * `pending` with `completed_at = NULL` (enforced by the repository).
 */
export const taskCreateSchema = z.object(taskFields).strict();

export type TaskCreateInput = z.infer<typeof taskCreateSchema>;
/** Caller-facing create payload — `priority` optional (schema defaults it). */
export type TaskCreateRequest = z.input<typeof taskCreateSchema>;

/**
 * Update input: partial field changes only. IDs, status, sync flags,
 * timestamps and deletion metadata are not updatable here — completion and
 * reopening go through dedicated domain operations.
 */
export const taskUpdateSchema = z
  .object({
    title: taskFields.title.optional(),
    // Nullable so callers can explicitly clear a description to null,
    // matching the nullable domain model.
    description: z
      .string()
      .max(1000, 'Description cannot exceed 1000 characters')
      .nullable()
      .optional(),
    priority: taskPriorityEnum.optional(),
    dueDate: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Update must contain at least one field',
  });

export type TaskUpdateInput = z.infer<typeof taskUpdateSchema>;
/** Caller-facing update payload — all fields optional. */
export type TaskUpdateRequest = z.input<typeof taskUpdateSchema>;
