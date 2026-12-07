import { getDatabase, withTransaction } from '../../database/sqlite';
import { SyncOutboxRepository } from '../../database/repositories/syncOutboxRepository';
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

/** Snapshot of what a destructive local-data action would destroy (D7). */
export interface LocalDataSummary {
  /** Rows in user-owned domain tables (tasks/transactions/budgets/savings*). */
  domainRows: number;
  /** Non-terminal outbox ops the Phase 3 engine will actually push. */
  syncablePending: number;
  /** Non-terminal outbox ops for deferred types — local-only in Phase 3. */
  deferredPending: number;
  /** syncablePending + deferredPending. */
  unsyncedTotal: number;
}

/** User-owned data tables counted for loss warnings (excludes outbox/cursor). */
const COUNTED_DATA_TABLES = [
  'tasks',
  'transactions',
  'budgets',
  'savings_targets',
  'savings_contributions',
] as const;

/** Counts rows across all user-owned domain tables. */
export const countDomainRows = async (): Promise<number> => {
  const db = await getDatabase();
  let total = 0;
  for (const table of COUNTED_DATA_TABLES) {
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${table};`
    );
    total += row?.count ?? 0;
  }
  return total;
};

/**
 * Inspects local state before logout or account switch so the UI can
 * state exactly what would be lost — including deferred local-only
 * outbox records, which are never synced in Phase 3 but are still data.
 */
export const getLocalDataSummary = async (): Promise<LocalDataSummary> => {
  const db = await getDatabase();
  const outbox = new SyncOutboxRepository(db);
  const [domainRows, syncablePending, deferredPending] = await Promise.all([
    countDomainRows(),
    outbox.countSyncablePending(),
    outbox.countDeferredPending(),
  ]);
  return {
    domainRows,
    syncablePending,
    deferredPending,
    unsyncedTotal: syncablePending + deferredPending,
  };
};

/**
 * Warning body for destructive local-data actions (logout, account
 * switch). Distinguishes ops waiting to sync from deferred local-only
 * records so users are not told deferred rows are "waiting to sync".
 */
export const localDataLossWarning = (summary: LocalDataSummary): string => {
  const parts: string[] = [];
  if (summary.syncablePending > 0) {
    parts.push(
      `${summary.syncablePending} unsynced change${summary.syncablePending === 1 ? '' : 's'} waiting to sync`
    );
  }
  if (summary.deferredPending > 0) {
    parts.push(
      `${summary.deferredPending} local-only item${summary.deferredPending === 1 ? '' : 's'} (budgets/savings — not synced in this version)`
    );
  }
  const lossLine =
    parts.length > 0 ? `${parts.join(' and ')} will be lost.\n\n` : '';
  const itemWord = summary.domainRows === 1 ? 'item' : 'items';
  return (
    `${lossLine}All local LifePilot data (${summary.domainRows} ${itemWord}) ` +
    'will be permanently removed from this device. This cannot be undone.'
  );
};
