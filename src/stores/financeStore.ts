import { create } from 'zustand';
import { getDatabase } from '../database/sqlite';
import { BudgetRepository } from '../features/finance/budgetRepository';
import { BudgetService } from '../features/finance/budgetService';
import { SavingsContributionRepository } from '../features/finance/savingsContributionRepository';
import { SavingsService } from '../features/finance/savingsService';
import { SavingsTargetRepository } from '../features/finance/savingsTargetRepository';
import { TransactionRepository } from '../features/finance/transactionRepository';
import { TransactionService } from '../features/finance/transactionService';
import type {
  Budget,
  BudgetEnvelope,
  CurrencyExpenseBreakdown,
  MonthlyFinancialSummary,
  SavingsContribution,
  SavingsTarget,
  SavingsTargetProgress,
  Transaction,
  TransactionHistoryPage,
  TransactionListOptions,
  TransactionType,
} from '../features/finance/types';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from '../schemas/financeSchemas';
import type {
  BudgetCreateRequest,
  BudgetUpdateRequest,
  SavingsContributionCreateRequest,
  SavingsContributionUpdateRequest,
  SavingsTargetCreateRequest,
  SavingsTargetListOptions,
  SavingsTargetUpdateRequest,
  TransactionCategory,
  TransactionCreateRequest,
  TransactionDatePreset,
  TransactionHistoryQueryInput,
  TransactionUpdateRequest,
} from '../schemas/financeSchemas';
import { currentMonthInNairobi, isValidMonth } from '../utils/dates';
import { ensureExchangeRates } from '../services/rates/exchangeRates';
import { scheduleSync } from '../services/sync/syncEngine';
import { logger } from '../utils/logger';

const TAG = 'FinanceStore';

let serviceInstance: TransactionService | null = null;
let budgetServiceInstance: BudgetService | null = null;
let savingsServiceInstance: SavingsService | null = null;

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

/** Lazily builds the savings service (target + contribution repos). */
const ensureSavingsService = async (): Promise<SavingsService> => {
  if (!savingsServiceInstance) {
    const db = await getDatabase();
    savingsServiceInstance = new SavingsService(
      new SavingsTargetRepository(db),
      new SavingsContributionRepository(db)
    );
  }
  return savingsServiceInstance;
};

/** Test hook — injects a savings service for store tests. */
export const setSavingsServiceForTesting = (service: SavingsService | null) => {
  savingsServiceInstance = service;
};

export type TransactionFilter = 'all' | TransactionType;

/** Lifecycle filter for the savings overview. 'all' includes archived. */
export type SavingsFilter = 'active' | 'completed' | 'archived' | 'all';

/** Filter state for the dedicated transaction-history screen. */
export interface HistoryFilters {
  type?: TransactionType;
  category?: TransactionCategory;
  /** ISO code, or 'unknown' for NULL-currency rows. */
  currency?: string;
  datePreset: TransactionDatePreset;
  from?: string;
  to?: string;
  /** Raw search text; blank means unfiltered. */
  search: string;
}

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
  /** Savings targets with derived progress for the selected filter. */
  savingsTargets: SavingsTargetProgress[];
  savingsLoading: boolean;
  savingsError: string | null;
  isSavingsMutating: boolean;
  savingsRefreshWarning: string | null;
  savingsFilter: SavingsFilter;
  /** Contribution history for the target currently open in details. */
  contributions: SavingsContribution[];
  contributionsTargetId: string | null;
  contributionsLoading: boolean;
  contributionsError: string | null;
  /** Single-target progress for the details screen (any status). */
  targetDetail: SavingsTargetProgress | null;
  targetDetailLoading: boolean;
  targetDetailError: string | null;
  /** Bounded recent-activity list for the Finance overview. */
  recentTransactions: Transaction[];
  recentLoading: boolean;
  recentError: string | null;
  /** Expense-category breakdown for the selected summary month. */
  expenseBreakdown: CurrencyExpenseBreakdown[];
  breakdownLoading: boolean;
  breakdownError: string | null;
  /** Distinct currencies for the history filter (null until loaded). */
  historyCurrencies: { codes: string[]; hasUnknown: boolean } | null;
  /** Latest exchange rates (USD base) for KES estimates — display only. */
  exchangeRates: { rates: Record<string, number>; fetchedAt: string } | null;
  exchangeRatesLoading: boolean;
  /** Transaction-history screen state. */
  historyFilters: HistoryFilters;
  historyItems: Transaction[];
  historyNextCursor: string | null;
  historyLoading: boolean;
  historyLoadingMore: boolean;
  historyError: string | null;
  /** True once the first history page has loaded — gates refreshes. */
  historyLoaded: boolean;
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
  /** Loads savings overview for a filter (defaults to savingsFilter). */
  loadSavings: (filter?: SavingsFilter) => Promise<void>;
  setSavingsFilter: (filter: SavingsFilter) => Promise<void>;
  createSavingsTarget: (
    input: SavingsTargetCreateRequest
  ) => Promise<SavingsTarget>;
  updateSavingsTarget: (
    id: string,
    input: SavingsTargetUpdateRequest
  ) => Promise<SavingsTarget>;
  completeSavingsTarget: (id: string) => Promise<SavingsTarget>;
  reactivateSavingsTarget: (id: string) => Promise<SavingsTarget>;
  archiveSavingsTarget: (id: string) => Promise<SavingsTarget>;
  deleteSavingsTarget: (id: string) => Promise<SavingsTarget>;
  /** Loads contribution history for one target (newest first). */
  loadContributions: (targetId: string) => Promise<void>;
  /** Loads one target's progress regardless of the list filter. */
  loadTargetDetail: (targetId: string) => Promise<void>;
  addContribution: (
    input: SavingsContributionCreateRequest
  ) => Promise<SavingsContribution>;
  updateContribution: (
    id: string,
    input: SavingsContributionUpdateRequest
  ) => Promise<SavingsContribution>;
  deleteContribution: (id: string) => Promise<SavingsContribution>;
  /** Loads the bounded recent-transactions list for the overview. */
  loadRecent: () => Promise<void>;
  /** Loads the expense-category breakdown for the summary month. */
  loadBreakdown: () => Promise<void>;
  /** Loads distinct currencies for the history filter. */
  loadHistoryCurrencies: () => Promise<void>;
  /** Loads (or refreshes) exchange rates for KES estimates. */
  loadExchangeRates: () => Promise<void>;
  /** Updates history filters and reloads from the first page. */
  setHistoryFilters: (patch: Partial<HistoryFilters>) => Promise<void>;
  /** Sets the raw search text; pair with reloadHistory (debounced). */
  setHistorySearch: (search: string) => void;
  /** (Re)loads the first page of filtered history. */
  reloadHistory: () => Promise<void>;
  /** Appends the next page using the stored cursor. */
  loadMoreHistory: () => Promise<void>;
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
  // Stale-response guards for breakdown, recent and history loads.
  let breakdownSeq = 0;
  let recentSeq = 0;
  let historySeq = 0;
  // Same guard for single-target detail loads.
  let targetDetailSeq = 0;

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
      // Category breakdown follows the same selected month.
      void loadBreakdownFor(month);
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
      // Transaction changes affect every derived financial view —
      // refresh them best-effort; a refresh failure must never look
      // like a failed mutation.
      if (get().budgetsLoaded) {
        void loadBudgetsFor(get().summaryMonth);
      }
      void refreshDerivedAfterMutation();
      // Phase 3: transaction mutations are sync-scoped — debounce a
      // foreground sync (D8). Budget/savings mutations have their own
      // mutate path and are deferred scope (D2).
      scheduleSync();
      return result;
    } finally {
      set({ isMutating: false });
    }
  };

  /** Best-effort refresh of every view derived from transactions. */
  const refreshDerivedAfterMutation = async () => {
    try {
      const service = await ensureService();
      const month = get().summaryMonth;
      const tasks: Promise<unknown>[] = [];

      // Monthly summary (always relevant on the Finance tab).
      tasks.push(
        service
          .getMonthlySummary(month)
          .then((summary) => set({ summary, summaryError: null }))
          .catch((err) => {
            logger.error(TAG, 'Summary refresh after mutation failed', err);
            set({
              summaryError:
                err instanceof Error ? err.message : 'Failed to load summary',
            });
          })
      );
      tasks.push(loadBreakdownFor(month));
      tasks.push(loadRecentFor());
      if (get().historyLoaded) {
        tasks.push(loadHistoryPage(false));
      }
      await Promise.all(tasks);
    } catch (err) {
      // A refresh failure must never surface as a mutation failure.
      logger.error(TAG, 'Derived refresh after mutation failed', err);
    }
  };

  const loadBreakdownFor = async (month: string) => {
    const seq = ++breakdownSeq;
    set({ breakdownLoading: true, breakdownError: null });
    try {
      const service = await ensureService();
      const expenseBreakdown = await service.getExpenseBreakdown(month);
      if (seq !== breakdownSeq) return;
      set({ expenseBreakdown, breakdownLoading: false });
    } catch (err) {
      if (seq !== breakdownSeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load breakdown';
      logger.error(TAG, 'Failed to load expense breakdown', err);
      set({ breakdownError: message, breakdownLoading: false });
    }
  };

  const loadRecentFor = async () => {
    const seq = ++recentSeq;
    set({ recentLoading: true, recentError: null });
    try {
      const service = await ensureService();
      const recentTransactions = await service.getRecentTransactions(5);
      if (seq !== recentSeq) return;
      set({ recentTransactions, recentLoading: false });
    } catch (err) {
      if (seq !== recentSeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load recent';
      logger.error(TAG, 'Failed to load recent transactions', err);
      set({ recentError: message, recentLoading: false });
    }
  };

  const historyQueryFor = (
    filters: HistoryFilters,
    cursor?: string
  ): TransactionHistoryQueryInput => ({
    type: filters.type,
    category: filters.category,
    currency: filters.currency,
    search:
      filters.search.trim().length > 0 ? filters.search.trim() : undefined,
    datePreset: filters.datePreset,
    from: filters.datePreset === 'custom' ? filters.from : undefined,
    to: filters.datePreset === 'custom' ? filters.to : undefined,
    limit: 50,
    cursor,
  });

  /** Loads one history page; append=false replaces, true appends. */
  const loadHistoryPage = async (append: boolean) => {
    const seq = ++historySeq;
    const filters = get().historyFilters;
    const cursor = append ? (get().historyNextCursor ?? undefined) : undefined;
    if (append && !cursor) return;
    set({
      historyLoading: append ? get().historyLoading : true,
      historyLoadingMore: append,
      historyError: null,
    });
    try {
      const service = await ensureService();
      const page: TransactionHistoryPage = await service.searchTransactions(
        historyQueryFor(filters, cursor)
      );
      if (seq !== historySeq) return;
      set({
        historyItems: append
          ? [...get().historyItems, ...page.items]
          : page.items,
        historyNextCursor: page.nextCursor,
        historyLoading: false,
        historyLoadingMore: false,
        historyError: null,
        historyLoaded: true,
      });
    } catch (err) {
      if (seq !== historySeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load history';
      logger.error(TAG, 'Failed to load transaction history', err);
      set({
        historyError: message,
        historyLoading: false,
        historyLoadingMore: false,
      });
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

  // Monotonic sequence for savings overview loads — only the newest
  // request may write state.
  let savingsSeq = 0;

  const savingsOptionsFor = (
    filter: SavingsFilter
  ): SavingsTargetListOptions =>
    filter === 'all'
      ? { includeArchived: true, limit: 200 }
      : { status: filter, includeArchived: false, limit: 200 };

  const loadSavingsFor = async (filter: SavingsFilter) => {
    const seq = ++savingsSeq;
    set({ savingsLoading: true, savingsError: null });
    try {
      const service = await ensureSavingsService();
      const savingsTargets = await service.getSavingsOverview(
        savingsOptionsFor(filter)
      );
      if (seq !== savingsSeq) return;
      set({
        savingsTargets,
        savingsFilter: filter,
        savingsLoading: false,
        savingsError: null,
        savingsRefreshWarning: null,
      });
    } catch (err) {
      if (seq !== savingsSeq) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load savings';
      logger.error(TAG, 'Failed to load savings', err);
      // Keep previously loaded targets — a failed refresh must not
      // blank out data the user can still see and act on.
      set({ savingsError: message, savingsLoading: false });
    }
  };

  const loadContributionsFor = async (targetId: string) => {
    try {
      const service = await ensureSavingsService();
      const contributions = await service.listContributions(targetId);
      // Only write if this target is still the selected one.
      if (get().contributionsTargetId === targetId) {
        set({
          contributions,
          contributionsLoading: false,
          contributionsError: null,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load contributions';
      logger.error(TAG, 'Failed to load contributions', err);
      if (get().contributionsTargetId === targetId) {
        set({ contributionsError: message, contributionsLoading: false });
      }
    }
  };

  const refreshSavingsAfterMutation = async (targetId?: string) => {
    // Reload the overview for the current filter.
    const overviewSeq = ++savingsSeq;
    try {
      const service = await ensureSavingsService();
      const savingsTargets = await service.getSavingsOverview(
        savingsOptionsFor(get().savingsFilter)
      );
      if (overviewSeq === savingsSeq) {
        set({ savingsTargets, savingsLoading: false });
      }
    } catch (err) {
      logger.error(TAG, 'Savings persisted but overview refresh failed', err);
      if (overviewSeq === savingsSeq) {
        set({
          savingsRefreshWarning:
            'Saved, but the savings list could not be refreshed.',
          savingsLoading: false,
        });
      }
    }
    // If contribution history is open for the affected target, refresh it.
    if (targetId && get().contributionsTargetId === targetId) {
      await loadContributionsFor(targetId);
    }
    // If the details screen is showing the affected target, refresh it.
    const detail = get().targetDetail;
    if (detail && (!targetId || detail.target.id === targetId)) {
      try {
        const service = await ensureSavingsService();
        const progress = await service.getTargetProgress(detail.target.id);
        set({ targetDetail: progress });
      } catch (err) {
        logger.error(TAG, 'Failed to refresh savings target detail', err);
      }
    }
  };

  const mutateSavings = async <T>(
    operation: string,
    action: (service: SavingsService) => Promise<T>,
    affectedTargetId?: string | (() => string | undefined)
  ) => {
    if (get().isSavingsMutating) {
      throw new Error('A savings change is already in progress.');
    }
    set({ isSavingsMutating: true });
    try {
      const service = await ensureSavingsService();
      let result: T;
      try {
        result = await action(service);
      } catch (err) {
        logger.error(TAG, `Savings ${operation} failed`, err);
        throw err;
      }
      // Refresh is best-effort: a persisted write must never look
      // failed because the follow-up read failed.
      try {
        const targetId =
          typeof affectedTargetId === 'function'
            ? affectedTargetId()
            : affectedTargetId;
        await refreshSavingsAfterMutation(targetId);
      } catch (err) {
        logger.error(
          TAG,
          `Savings ${operation} persisted but refresh failed`,
          err
        );
      }
      return result;
    } finally {
      set({ isSavingsMutating: false });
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
    savingsTargets: [],
    savingsLoading: false,
    savingsError: null,
    isSavingsMutating: false,
    savingsRefreshWarning: null,
    savingsFilter: 'active',
    contributions: [],
    contributionsTargetId: null,
    contributionsLoading: false,
    contributionsError: null,
    targetDetail: null,
    targetDetailLoading: false,
    targetDetailError: null,
    recentTransactions: [],
    recentLoading: false,
    recentError: null,
    expenseBreakdown: [],
    breakdownLoading: false,
    breakdownError: null,
    historyCurrencies: null,
    exchangeRates: null,
    exchangeRatesLoading: false,
    historyFilters: { datePreset: 'all', search: '' },
    historyItems: [],
    historyNextCursor: null,
    historyLoading: false,
    historyLoadingMore: false,
    historyError: null,
    historyLoaded: false,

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

    loadSavings: (filter) => loadSavingsFor(filter ?? get().savingsFilter),

    setSavingsFilter: async (filter) => {
      await loadSavingsFor(filter);
    },

    createSavingsTarget: (input) =>
      mutateSavings('target:create', (service) => service.createTarget(input)),

    updateSavingsTarget: (id, input) =>
      mutateSavings(
        `target:update:${id}`,
        (service) => service.updateTarget(id, input),
        id
      ),

    completeSavingsTarget: (id) =>
      mutateSavings(
        `target:complete:${id}`,
        (service) => service.completeTarget(id),
        id
      ),

    reactivateSavingsTarget: (id) =>
      mutateSavings(
        `target:reactivate:${id}`,
        (service) => service.reactivateTarget(id),
        id
      ),

    archiveSavingsTarget: (id) =>
      mutateSavings(
        `target:archive:${id}`,
        (service) => service.archiveTarget(id),
        id
      ),

    deleteSavingsTarget: async (id) => {
      const result = await mutateSavings(
        `target:delete:${id}`,
        (service) => service.deleteTarget(id),
        id
      );
      // A deleted target can no longer be loaded — clear stale detail.
      if (get().targetDetail?.target.id === id) {
        set({ targetDetail: null });
      }
      return result;
    },

    loadContributions: async (targetId) => {
      set({
        contributionsTargetId: targetId,
        contributionsLoading: true,
        contributionsError: null,
      });
      await loadContributionsFor(targetId);
    },

    loadTargetDetail: async (targetId) => {
      const seq = ++targetDetailSeq;
      set({ targetDetailLoading: true, targetDetailError: null });
      try {
        const service = await ensureSavingsService();
        const progress = await service.getTargetProgress(targetId);
        if (seq !== targetDetailSeq) return; // superseded by a newer load
        set({ targetDetail: progress, targetDetailLoading: false });
      } catch (err) {
        if (seq !== targetDetailSeq) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load target';
        logger.error(TAG, 'Failed to load savings target', err);
        set({ targetDetailError: message, targetDetailLoading: false });
      }
    },

    addContribution: (input) =>
      mutateSavings(
        'contribution:create',
        (service) => service.addContribution(input),
        input.targetId
      ),

    updateContribution: (id, input) => {
      let targetId: string | undefined;
      return mutateSavings(
        `contribution:update:${id}`,
        async (service) => {
          const updated = await service.updateContribution(id, input);
          targetId = updated.targetId;
          return updated;
        },
        () => targetId
      );
    },

    deleteContribution: (id) => {
      let targetId: string | undefined;
      return mutateSavings(
        `contribution:delete:${id}`,
        async (service) => {
          const deleted = await service.deleteContribution(id);
          targetId = deleted.targetId;
          return deleted;
        },
        () => targetId
      );
    },

    loadRecent: () => loadRecentFor(),

    loadBreakdown: () => loadBreakdownFor(get().summaryMonth),

    loadHistoryCurrencies: async () => {
      try {
        const service = await ensureService();
        const historyCurrencies = await service.getTransactionCurrencies();
        set({ historyCurrencies });
      } catch (err) {
        logger.error(TAG, 'Failed to load history currencies', err);
      }
    },

    loadExchangeRates: async () => {
      set({ exchangeRatesLoading: true });
      try {
        const db = await getDatabase();
        const payload = await ensureExchangeRates(db);
        if (payload) {
          set({
            exchangeRates: {
              rates: payload.rates,
              fetchedAt: payload.fetchedAt,
            },
          });
        }
      } catch (err) {
        // Estimates are best-effort — never surface as a finance error.
        logger.warn(TAG, 'Failed to load exchange rates', err);
      } finally {
        set({ exchangeRatesLoading: false });
      }
    },

    setHistoryFilters: async (patch) => {
      // Changing type can invalidate the selected category — reconcile.
      const next = { ...get().historyFilters, ...patch };
      if (patch.type !== undefined && patch.category === undefined) {
        const incomeCategories = new Set<string>(INCOME_CATEGORIES);
        const expenseCategories = new Set<string>(EXPENSE_CATEGORIES);
        const valid =
          next.type === 'income'
            ? incomeCategories.has(next.category ?? '')
            : next.type === 'expense'
              ? expenseCategories.has(next.category ?? '')
              : next.category !== undefined;
        if (!valid) next.category = undefined;
      }
      set({ historyFilters: next });
      await loadHistoryPage(false);
    },

    setHistorySearch: (search) => {
      set({ historyFilters: { ...get().historyFilters, search } });
    },

    reloadHistory: () => loadHistoryPage(false),

    loadMoreHistory: () => loadHistoryPage(true),

    clearError: () =>
      set({
        error: null,
        refreshWarning: null,
        summaryError: null,
        budgetsError: null,
        budgetRefreshWarning: null,
        savingsError: null,
        savingsRefreshWarning: null,
        contributionsError: null,
        recentError: null,
        breakdownError: null,
        historyError: null,
      }),
  };
});
