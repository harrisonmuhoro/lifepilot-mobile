import { getDatabase, withTransaction } from '../../database/sqlite';
import { secureStorage } from '../storage/secureStorage';
import { logger } from '../../utils/logger';

const TAG = 'LocalData';

/**
 * All user-owned local tables wiped on logout / account switch (D7).
 * `exchange_rates_cache` is deliberately kept — it is a global,
 * non-personal market-data cache shared across accounts.
 */
const DOMAIN_TABLES = [
  'tasks',
  'transactions',
  'budgets',
  'savings_targets',
  'savings_contributions',
  'sync_outbox',
  'sync_conflicts',
] as const;

/**
 * Wipes every trace of the departing account's local dataset: domain
 * rows, outbox, conflicts and sync cursors. Never called without an
 * explicit user confirmation or an account-switch detection (D7).
 */
export const wipeLocalAccountData = async (): Promise<void> => {
  const db = await getDatabase();

  await withTransaction(db, async () => {
    for (const table of DOMAIN_TABLES) {
      await db.runAsync(`DELETE FROM ${table};`);
    }
    await db.runAsync('DELETE FROM sync_cursor;');
  });

  await secureStorage.clearAccountId();
  logger.info(TAG, 'Local account data wiped');
};
