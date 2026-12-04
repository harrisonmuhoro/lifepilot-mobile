import { Migration } from '../../types/database';
import { migration001 } from './001_initial_schema';
import { migration002 } from './002_convert_transaction_amounts_to_minor_units';
import { migration003 } from './003_transaction_currency_integrity';
import { migration004 } from './004_task_completion_metadata';
import { migration005 } from './005_budget_envelopes';
import { migration006 } from './006_savings_targets';
import { migration007 } from './007_task_due_time';
import { migration008 } from './008_exchange_rates_cache';
import { migration009 } from './009_sync_engine_phase3';

/**
 * List of all database migrations in sequential order.
 * Historical migrations are immutable once released.
 */
export const migrations: Migration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration007,
  migration008,
  migration009,
];
