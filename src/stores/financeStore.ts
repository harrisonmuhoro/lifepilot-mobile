import { create } from 'zustand';
import { getDatabase } from '../database/sqlite';
import { TransactionRepository } from '../features/finance/transactionRepository';
import { TransactionService } from '../features/finance/transactionService';
import type {
  MonthlyFinancialSummary,
  Transaction,
  TransactionListOptions,
  TransactionType,
} from '../features/finance/types';
import type {
  TransactionCreateRequest,
  TransactionUpdateRequest,
} from '../schemas/financeSchemas';
import { currentMonthInNairobi, isValidMonth } from '../utils/dates';
import { logger } from '../utils/logger';

const TAG = 'FinanceStore';

let serviceInstance: TransactionService | null = null;

/** Lazily builds the service on the shared singleton DB connection. */
const ensureService = async (): Promise<TransactionService> => {
  if (!serviceInstance) {
    const db = await getDatabase();
    serviceInstance = new TransactionService(new TransactionRepository(db));
  }
  return serviceInstance;
};

/** Test hook — injects a service (e.g. backed by the sqlite test adapter). */
export const setFinanceServiceForTesting = (
  service: TransactionService | null
) => {
  serviceInstance = service;
};

export type TransactionFilter = 'all' | TransactionType;

interface FinanceState {
  transactions: Transaction[];
  filter: TransactionFilter;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  refreshWarning: string | null;
  /** Selected summary month (YYYY-MM, Africa/Nairobi calendar). */
  summaryMonth: string;
  summary: MonthlyFinancialSummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  loadTransactions: () => Promise<void>;
  setFilter: (filter: TransactionFilter) => Promise<void>;
  createTransaction: (input: TransactionCreateRequest) => Promise<Transaction>;
  updateTransaction: (
    id: string,
    input: TransactionUpdateRequest
  ) => Promise<Transaction>;
  deleteTransaction: (id: string) => Promise<Transaction>;
  /** (Re)loads the summary for the currently selected month. */
  loadSummary: () => Promise<void>;
  /** Selects a month and loads its summary; stale responses are dropped. */
  setSummaryMonth: (month: string) => Promise<void>;
  clearError: () => void;
}

const listOptions = (filter: TransactionFilter): TransactionListOptions => ({
  type: filter === 'all' ? undefined : filter,
});

export const useFinanceStore = create<FinanceState>((set, get) => {
  // Monotonic sequence for summary loads — only the newest request may
  // write state, so rapid month switching never shows stale figures.
  let summarySeq = 0;

  const loadSummaryFor = async (month: string) => {
    const seq = ++summarySeq;
    set({ summaryMonth: month, summaryLoading: true, summaryError: null });
    try {
      const service = await ensureService();
      const summary = await service.getMonthlySummary(month);
      if (seq !== summarySeq) return; // superseded by a newer selection
      set({ summary, summaryLoading: false });
    } catch (err) {
      if (seq !== summarySeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load summary';
      logger.error(TAG, 'Failed to load monthly summary', err);
      set({ summaryError: message, summaryLoading: false });
    }
  };

  const refresh = async () => {
    const service = await ensureService();
    const transactions = await service.list(listOptions(get().filter));
    set({ transactions, error: null, refreshWarning: null });
  };

  const mutate = async <T>(
    operation: string,
    action: (service: TransactionService) => Promise<T>
  ) => {
    // Duplicate-submission guard: a second mutation while one is in
    // flight is rejected rather than queued — the UI also disables
    // controls via isMutating, this is the enforcement layer.
    if (get().isMutating) {
      throw new Error('A transaction change is already in progress.');
    }
    set({ isMutating: true });
    try {
      const service = await ensureService();
      let result: T;
      try {
        result = await action(service);
      } catch (err) {
        // Log operation context only — never amounts/descriptions.
        logger.error(TAG, `Transaction ${operation} failed`, err);
        throw err;
      }
      try {
        await refresh();
      } catch (err) {
        // The mutation already persisted. A refresh failure must not
        // surface as a failed mutation — retrying could duplicate it.
        logger.error(
          TAG,
          `Transaction ${operation} persisted but list refresh failed`,
          err
        );
        set({
          refreshWarning:
            'Saved, but the transaction list could not be refreshed.',
        });
      }
      return result;
    } finally {
      set({ isMutating: false });
    }
  };

  return {
    transactions: [],
    filter: 'all',
    isLoading: false,
    isMutating: false,
    error: null,
    refreshWarning: null,
    summaryMonth: currentMonthInNairobi(),
    summary: null,
    summaryLoading: false,
    summaryError: null,

    loadTransactions: async () => {
      set({ isLoading: true, error: null });
      try {
        await refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to load transactions';
        logger.error(TAG, 'Failed to load transactions', err);
        set({ error: message });
      } finally {
        set({ isLoading: false });
      }
    },

    setFilter: async (filter) => {
      set({ filter });
      await get().loadTransactions();
    },

    createTransaction: (input) =>
      mutate('create', (service) => service.create(input)),

    updateTransaction: (id, input) =>
      mutate(`update:${id}`, (service) => service.update(id, input)),

    deleteTransaction: (id) =>
      mutate(`delete:${id}`, (service) => service.delete(id)),

    loadSummary: () => loadSummaryFor(get().summaryMonth),

    setSummaryMonth: async (month) => {
      if (!isValidMonth(month)) {
        set({ summaryError: 'Invalid month' });
        return;
      }
      await loadSummaryFor(month);
    },

    clearError: () =>
      set({ error: null, refreshWarning: null, summaryError: null }),
  };
});
