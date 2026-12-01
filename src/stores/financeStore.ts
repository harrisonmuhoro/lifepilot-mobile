import { create } from 'zustand';
import { getDatabase } from '../database/sqlite';
import { BudgetRepository } from '../features/finance/budgetRepository';
import { BudgetService } from '../features/finance/budgetService';
import { TransactionRepository } from '../features/finance/transactionRepository';
import { TransactionService } from '../features/finance/transactionService';
import type {
  Budget,
  BudgetEnvelope,
  MonthlyFinancialSummary,
  Transaction,
  TransactionListOptions,
  TransactionType,
} from '../features/finance/types';
import type {
  BudgetCreateRequest,
  BudgetUpdateRequest,
  TransactionCreateRequest,
  TransactionUpdateRequest,
} from '../schemas/financeSchemas';
import { currentMonthInNairobi, isValidMonth } from '../utils/dates';
import { logger } from '../utils/logger';

const TAG = 'FinanceStore';

let serviceInstance: TransactionService | null = null;
let budgetServiceInstance: BudgetService | null = null;

/** Lazily builds the service on the shared singleton DB connection. */
const ensureService = async (): Promise<TransactionService> => {
  if (!serviceInstance) {
    const db = await getDatabase();
    serviceInstance = new TransactionService(new TransactionRepository(db));
  }
  return serviceInstance;
};

/** Lazily builds the budget service (budget + transaction repos). */
const ensureBudgetService = async (): Promise<BudgetService> => {
  if (!budgetServiceInstance) {
    const db = await getDatabase();
    budgetServiceInstance = new BudgetService(
      new BudgetRepository(db),
      new TransactionRepository(db)
    );
  }
  return budgetServiceInstance;
};

/** Test hook — injects a service (e.g. backed by the sqlite test adapter). */
export const setFinanceServiceForTesting = (
  service: TransactionService | null
) => {
  serviceInstance = service;
};

/** Test hook — injects a budget service for store tests. */
export const setBudgetServiceForTesting = (service: BudgetService | null) => {
  budgetServiceInstance = service;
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
  /** Budget envelopes for the selected month (same month as summary). */
  budgets: BudgetEnvelope[];
  budgetsLoading: boolean;
  budgetsError: string | null;
  isBudgetMutating: boolean;
  budgetRefreshWarning: string | null;
  /** True once budgets have been fetched at least once — gates the
   *  post-transaction-mutation budget refresh. */
  budgetsLoaded: boolean;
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
  /** Selects a month and loads its summary + budgets; stale dropped. */
  setSummaryMonth: (month: string) => Promise<void>;
  /** Loads budget envelopes for a month (defaults to summaryMonth). */
  loadBudgets: (month?: string) => Promise<void>;
  /** Reloads budgets for the current month after external changes. */
  refreshBudgets: () => Promise<void>;
  createBudget: (input: BudgetCreateRequest) => Promise<Budget>;
  updateBudget: (id: string, input: BudgetUpdateRequest) => Promise<Budget>;
  deleteBudget: (id: string) => Promise<Budget>;
  clearError: () => void;
}

const listOptions = (filter: TransactionFilter): TransactionListOptions => ({
  type: filter === 'all' ? undefined : filter,
});

export const useFinanceStore = create<FinanceState>((set, get) => {
  // Monotonic sequence for summary loads — only the newest request may
  // write state, so rapid month switching never shows stale figures.
  let summarySeq = 0;
  // Same stale-response guard for budget loads.
  let budgetSeq = 0;

  const loadBudgetsFor = async (month: string) => {
    const seq = ++budgetSeq;
    set({ budgetsLoading: true, budgetsError: null });
    try {
      const service = await ensureBudgetService();
      const budgets = await service.getMonthlyBudgets(month);
      if (seq !== budgetSeq) return;
      set({
        budgets,
        budgetsLoading: false,
        budgetsLoaded: true,
        budgetRefreshWarning: null,
      });
    } catch (err) {
      if (seq !== budgetSeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load budgets';
      logger.error(TAG, 'Failed to load budgets', err);
      // Keep previously loaded envelopes — a failed refresh must not
      // blank out budgets the user can still see and act on.
      set({ budgetsError: message, budgetsLoading: false });
    }
  };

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
      // Transaction changes affect budget spending — refresh envelopes
      // if they have been loaded, without disturbing this mutation.
      if (get().budgetsLoaded) {
        void loadBudgetsFor(get().summaryMonth);
      }
      return result;
    } finally {
      set({ isMutating: false });
    }
  };

  const mutateBudget = async <T>(
    operation: string,
    action: (service: BudgetService) => Promise<T>
  ) => {
    if (get().isBudgetMutating) {
      throw new Error('A budget change is already in progress.');
    }
    set({ isBudgetMutating: true });
    try {
      const service = await ensureBudgetService();
      let result: T;
      try {
        result = await action(service);
      } catch (err) {
        logger.error(TAG, `Budget ${operation} failed`, err);
        throw err;
      }
      // Refresh envelopes for the selected month. A refresh failure
      // after a persisted write must not look like a failed mutation.
      const seq = ++budgetSeq;
      try {
        const budgets = await service.getMonthlyBudgets(get().summaryMonth);
        if (seq === budgetSeq) {
          set({
            budgets,
            budgetsLoading: false,
            budgetsLoaded: true,
            budgetsError: null,
            budgetRefreshWarning: null,
          });
        }
      } catch (err) {
        logger.error(
          TAG,
          `Budget ${operation} persisted but envelope refresh failed`,
          err
        );
        if (seq === budgetSeq) {
          set({
            budgetRefreshWarning:
              'Saved, but the budget list could not be refreshed.',
            budgetsLoading: false,
          });
        }
      }
      return result;
    } finally {
      set({ isBudgetMutating: false });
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
    budgets: [],
    budgetsLoading: false,
    budgetsError: null,
    isBudgetMutating: false,
    budgetRefreshWarning: null,
    budgetsLoaded: false,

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
      // Budgets follow the same selected month — one month selector.
      await loadBudgetsFor(month);
    },

    loadBudgets: (month) => loadBudgetsFor(month ?? get().summaryMonth),

    refreshBudgets: () => loadBudgetsFor(get().summaryMonth),

    createBudget: (input) =>
      mutateBudget('create', (service) => service.createBudget(input)),

    updateBudget: (id, input) =>
      mutateBudget(`update:${id}`, (service) =>
        service.updateBudget(id, input)
      ),

    deleteBudget: (id) =>
      mutateBudget(`delete:${id}`, (service) => service.deleteBudget(id)),

    clearError: () =>
      set({
        error: null,
        refreshWarning: null,
        summaryError: null,
        budgetsError: null,
        budgetRefreshWarning: null,
      }),
  };
});
