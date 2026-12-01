import {
  useFinanceStore,
  setFinanceServiceForTesting,
  setBudgetServiceForTesting,
} from '../../src/stores/financeStore';
import { TransactionService } from '../../src/features/finance/transactionService';
import { BudgetService } from '../../src/features/finance/budgetService';
import type {
  Budget,
  BudgetEnvelope,
  Transaction,
} from '../../src/features/finance/types';
import { logger } from '../../src/utils/logger';

const sampleTransaction: Transaction = {
  id: 'txn-1',
  amountMinor: 125050,
  type: 'expense',
  category: 'food',
  description: null,
  date: '2026-11-17',
  currency: 'KES',
  synced: false,
  createdAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:00:00.000Z',
  deletedAt: null,
};

const sampleSummary = {
  month: '2026-12',
  currencies: [
    {
      currency: 'KES',
      incomeMinor: 8500000,
      expenseMinor: 175050,
      netCashFlowMinor: 8324950,
    },
  ],
};

const makeService = () =>
  ({
    list: jest.fn().mockResolvedValue([sampleTransaction]),
    create: jest.fn().mockResolvedValue(sampleTransaction),
    update: jest.fn().mockResolvedValue(sampleTransaction),
    delete: jest.fn().mockResolvedValue(sampleTransaction),
    getById: jest.fn().mockResolvedValue(sampleTransaction),
    getMonthlySummary: jest.fn().mockResolvedValue(sampleSummary),
  }) as unknown as TransactionService;

const sampleBudget: Budget = {
  id: 'budget-1',
  month: '2026-12',
  category: 'food',
  amountMinor: 1500000,
  currency: 'KES',
  synced: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
};

const sampleEnvelope: BudgetEnvelope = {
  budget: sampleBudget,
  spentMinor: 400000,
  remainingMinor: 1100000,
  overspentMinor: 0,
  utilizationPercent: 27,
  isOverBudget: false,
};

const makeBudgetService = () =>
  ({
    getMonthlyBudgets: jest.fn().mockResolvedValue([sampleEnvelope]),
    getCurrentMonthBudgets: jest.fn().mockResolvedValue([sampleEnvelope]),
    createBudget: jest.fn().mockResolvedValue(sampleBudget),
    updateBudget: jest.fn().mockResolvedValue(sampleBudget),
    deleteBudget: jest.fn().mockResolvedValue(sampleBudget),
    getBudgetById: jest.fn().mockResolvedValue(sampleBudget),
  }) as unknown as BudgetService;

const resetStore = () => {
  useFinanceStore.setState({
    transactions: [],
    filter: 'all',
    isLoading: false,
    isMutating: false,
    error: null,
    refreshWarning: null,
    summaryMonth: '2026-12',
    summary: null,
    summaryLoading: false,
    summaryError: null,
    budgets: [],
    budgetsLoading: false,
    budgetsError: null,
    isBudgetMutating: false,
    budgetRefreshWarning: null,
    budgetsLoaded: false,
  });
};

describe('financeStore', () => {
  beforeEach(() => {
    setFinanceServiceForTesting(makeService());
    setBudgetServiceForTesting(makeBudgetService());
    resetStore();
  });

  afterAll(() => {
    setFinanceServiceForTesting(null);
    setBudgetServiceForTesting(null);
  });

  it('loadTransactions lists all transactions by default', async () => {
    const service = makeService();
    setFinanceServiceForTesting(service);
    const listMock = service.list as jest.Mock;

    await useFinanceStore.getState().loadTransactions();

    expect(listMock).toHaveBeenCalledWith({ type: undefined });
    expect(useFinanceStore.getState().transactions).toEqual([
      sampleTransaction,
    ]);
    expect(useFinanceStore.getState().error).toBeNull();
    expect(useFinanceStore.getState().isLoading).toBe(false);
  });

  it('setFilter switches the type filter and reloads', async () => {
    const service = makeService();
    setFinanceServiceForTesting(service);
    const listMock = service.list as jest.Mock;

    await useFinanceStore.getState().setFilter('income');

    expect(useFinanceStore.getState().filter).toBe('income');
    expect(listMock).toHaveBeenCalledWith({ type: 'income' });
  });

  it('createTransaction delegates to the service and refreshes', async () => {
    const service = makeService();
    setFinanceServiceForTesting(service);
    const input = {
      amountMinor: 5000,
      type: 'expense' as const,
      category: 'food' as const,
      date: '2026-11-17',
    };

    const result = await useFinanceStore.getState().createTransaction(input);

    expect(service.create).toHaveBeenCalledWith(input);
    expect(service.list).toHaveBeenCalled();
    expect(result).toEqual(sampleTransaction);
    expect(useFinanceStore.getState().isMutating).toBe(false);
  });

  it('updateTransaction and deleteTransaction delegate by id', async () => {
    const service = makeService();
    setFinanceServiceForTesting(service);

    await useFinanceStore
      .getState()
      .updateTransaction('txn-1', { amountMinor: 100 });
    await useFinanceStore.getState().deleteTransaction('txn-1');

    expect(service.update).toHaveBeenCalledWith('txn-1', {
      amountMinor: 100,
    });
    expect(service.delete).toHaveBeenCalledWith('txn-1');
  });

  it('resolves the mutation even when the post-mutation refresh fails', async () => {
    const service = {
      list: jest.fn().mockRejectedValue(new Error('refresh broke')),
      create: jest.fn().mockResolvedValue(sampleTransaction),
    } as unknown as TransactionService;
    setFinanceServiceForTesting(service);

    const result = await useFinanceStore.getState().createTransaction({
      amountMinor: 5000,
      type: 'expense',
      category: 'food',
      date: '2026-11-17',
    });

    // The write persisted — success must be reported so the user does
    // not retry and create a duplicate.
    expect(result).toEqual(sampleTransaction);
    expect(useFinanceStore.getState().refreshWarning).toBe(
      'Saved, but the transaction list could not be refreshed.'
    );
    expect(useFinanceStore.getState().error).toBeNull();
    expect(useFinanceStore.getState().isMutating).toBe(false);
  });

  it('rejects and logs when the mutation itself fails', async () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const service = {
      list: jest.fn().mockResolvedValue([sampleTransaction]),
      delete: jest.fn().mockRejectedValue(new Error('write failed')),
    } as unknown as TransactionService;
    setFinanceServiceForTesting(service);

    await expect(
      useFinanceStore.getState().deleteTransaction('txn-1')
    ).rejects.toThrow('write failed');

    expect(errorSpy).toHaveBeenCalledWith(
      'FinanceStore',
      expect.stringContaining('delete'),
      expect.any(Error)
    );
    // A failed mutation must not trigger a list refresh.
    expect(service.list).not.toHaveBeenCalled();
    expect(useFinanceStore.getState().isMutating).toBe(false);
    errorSpy.mockRestore();
  });

  it('rejects a duplicate mutation while one is in flight', async () => {
    let resolveCreate: (txn: Transaction) => void = () => {};
    const pending = new Promise<Transaction>((resolve) => {
      resolveCreate = resolve;
    });
    const service = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockReturnValue(pending),
    } as unknown as TransactionService;
    setFinanceServiceForTesting(service);

    const first = useFinanceStore.getState().createTransaction({
      amountMinor: 5000,
      type: 'expense',
      category: 'food',
      date: '2026-11-17',
    });
    // Second call while the first is still persisting.
    await expect(
      useFinanceStore.getState().createTransaction({
        amountMinor: 5000,
        type: 'expense',
        category: 'food',
        date: '2026-11-17',
      })
    ).rejects.toThrow('already in progress');

    resolveCreate(sampleTransaction);
    await first;
    expect(useFinanceStore.getState().isMutating).toBe(false);
  });

  it('records load errors without throwing', async () => {
    setFinanceServiceForTesting({
      list: jest.fn().mockRejectedValue(new Error('db gone')),
    } as unknown as TransactionService);

    await useFinanceStore.getState().loadTransactions();

    expect(useFinanceStore.getState().error).toBe('db gone');
    expect(useFinanceStore.getState().isLoading).toBe(false);
  });

  it('clearError resets error and refreshWarning', async () => {
    setFinanceServiceForTesting({
      list: jest.fn().mockRejectedValue(new Error('db gone')),
    } as unknown as TransactionService);
    await useFinanceStore.getState().loadTransactions();
    expect(useFinanceStore.getState().error).toBe('db gone');

    useFinanceStore.getState().clearError();
    expect(useFinanceStore.getState().error).toBeNull();
    expect(useFinanceStore.getState().refreshWarning).toBeNull();
  });

  describe('monthly summary', () => {
    it('loadSummary fetches the selected month', async () => {
      const service = makeService();
      setFinanceServiceForTesting(service);
      const summaryMock = service.getMonthlySummary as jest.Mock;

      await useFinanceStore.getState().loadSummary();

      expect(summaryMock).toHaveBeenCalledWith('2026-12');
      expect(useFinanceStore.getState().summary).toEqual(sampleSummary);
      expect(useFinanceStore.getState().summaryLoading).toBe(false);
      expect(useFinanceStore.getState().summaryError).toBeNull();
    });

    it('setSummaryMonth loads the newly selected month', async () => {
      const service = makeService();
      setFinanceServiceForTesting(service);
      const summaryMock = service.getMonthlySummary as jest.Mock;
      summaryMock.mockResolvedValue({ ...sampleSummary, month: '2026-11' });

      await useFinanceStore.getState().setSummaryMonth('2026-11');

      expect(useFinanceStore.getState().summaryMonth).toBe('2026-11');
      expect(summaryMock).toHaveBeenCalledWith('2026-11');
      expect(useFinanceStore.getState().summary?.month).toBe('2026-11');
    });

    it('rejects invalid month strings without calling the service', async () => {
      const service = makeService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().setSummaryMonth('2026-13');

      expect(service.getMonthlySummary).not.toHaveBeenCalled();
      expect(useFinanceStore.getState().summaryError).toBe('Invalid month');
    });

    it('drops stale responses when months change rapidly', async () => {
      const resolvers: ((s: unknown) => void)[] = [];
      const service = {
        getMonthlySummary: jest.fn().mockImplementation(
          () =>
            new Promise((resolve) => {
              resolvers.push(resolve);
            })
        ),
      } as unknown as TransactionService;
      setFinanceServiceForTesting(service);

      const first = useFinanceStore.getState().setSummaryMonth('2026-11');
      const second = useFinanceStore.getState().setSummaryMonth('2026-10');

      // Let both requests reach the service call before resolving.
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      // Resolve out of order: the newer month finishes first, then the
      // stale older response arrives — it must not overwrite state.
      resolvers[1]?.({ ...sampleSummary, month: '2026-10' });
      resolvers[0]?.({ ...sampleSummary, month: '2026-11' });
      await Promise.all([first, second]);

      expect(useFinanceStore.getState().summaryMonth).toBe('2026-10');
      expect(useFinanceStore.getState().summary?.month).toBe('2026-10');
      expect(useFinanceStore.getState().summaryLoading).toBe(false);
    });

    it('summary failure surfaces an error and never a false zero summary', async () => {
      const service = {
        getMonthlySummary: jest
          .fn()
          .mockRejectedValue(new Error('aggregate overflow')),
      } as unknown as TransactionService;
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().setSummaryMonth('2026-09');

      expect(useFinanceStore.getState().summaryError).toBe(
        'aggregate overflow'
      );
      expect(useFinanceStore.getState().summary).toBeNull();
      expect(useFinanceStore.getState().summaryLoading).toBe(false);
    });

    it('summary failure does not disturb the transaction list', async () => {
      const service = {
        list: jest.fn().mockResolvedValue([sampleTransaction]),
        getMonthlySummary: jest
          .fn()
          .mockRejectedValue(new Error('summary broke')),
      } as unknown as TransactionService;
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadTransactions();
      await useFinanceStore.getState().loadSummary();

      expect(useFinanceStore.getState().transactions).toEqual([
        sampleTransaction,
      ]);
      expect(useFinanceStore.getState().error).toBeNull();
      expect(useFinanceStore.getState().summaryError).toBe('summary broke');
    });
  });

  describe('budget envelopes', () => {
    it('loadBudgets fetches envelopes for the summary month', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);
      const budgetsMock = service.getMonthlyBudgets as jest.Mock;

      await useFinanceStore.getState().loadBudgets();

      expect(budgetsMock).toHaveBeenCalledWith('2026-12');
      expect(useFinanceStore.getState().budgets).toEqual([sampleEnvelope]);
      expect(useFinanceStore.getState().budgetsLoaded).toBe(true);
      expect(useFinanceStore.getState().budgetsError).toBeNull();
      expect(useFinanceStore.getState().budgetsLoading).toBe(false);
    });

    it('loadBudgets accepts an explicit month override', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);
      const budgetsMock = service.getMonthlyBudgets as jest.Mock;

      await useFinanceStore.getState().loadBudgets('2027-03');

      expect(budgetsMock).toHaveBeenCalledWith('2027-03');
    });

    it('setSummaryMonth loads budgets for the same selected month', async () => {
      const txnService = makeService();
      const budgetService = makeBudgetService();
      setFinanceServiceForTesting(txnService);
      setBudgetServiceForTesting(budgetService);
      const budgetsMock = budgetService.getMonthlyBudgets as jest.Mock;

      await useFinanceStore.getState().setSummaryMonth('2026-11');

      expect(budgetsMock).toHaveBeenCalledWith('2026-11');
      expect(useFinanceStore.getState().budgets).toEqual([sampleEnvelope]);
    });

    it('drops stale budget responses when months change rapidly', async () => {
      const resolvers: ((v: unknown) => void)[] = [];
      const service = {
        getMonthlyBudgets: jest.fn().mockImplementation(
          () =>
            new Promise((resolve) => {
              resolvers.push(resolve);
            })
        ),
      } as unknown as BudgetService;
      setBudgetServiceForTesting(service);

      const first = useFinanceStore.getState().loadBudgets('2026-11');
      const second = useFinanceStore.getState().loadBudgets('2026-10');
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      resolvers[1]?.([sampleEnvelope]);
      resolvers[0]?.([{ ...sampleEnvelope, spentMinor: 999 }]);
      await Promise.all([first, second]);

      // The stale first response must not overwrite the newer one.
      expect(useFinanceStore.getState().budgets).toEqual([sampleEnvelope]);
      expect(useFinanceStore.getState().budgetsLoading).toBe(false);
    });

    it('budget load failure surfaces an error and keeps prior envelopes', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);
      await useFinanceStore.getState().loadBudgets();
      expect(useFinanceStore.getState().budgets).toHaveLength(1);

      (service.getMonthlyBudgets as jest.Mock).mockRejectedValue(
        new Error('budgets broke')
      );
      await useFinanceStore.getState().refreshBudgets();

      expect(useFinanceStore.getState().budgetsError).toBe('budgets broke');
      expect(useFinanceStore.getState().budgets).toHaveLength(1);
      expect(useFinanceStore.getState().budgetsLoading).toBe(false);
    });

    it('budget failure does not disturb transactions or the summary', async () => {
      const txnService = makeService();
      const budgetService = {
        getMonthlyBudgets: jest
          .fn()
          .mockRejectedValue(new Error('budget db gone')),
      } as unknown as BudgetService;
      setFinanceServiceForTesting(txnService);
      setBudgetServiceForTesting(budgetService);

      await useFinanceStore.getState().loadTransactions();
      await useFinanceStore.getState().loadSummary();
      await useFinanceStore.getState().loadBudgets();

      expect(useFinanceStore.getState().transactions).toEqual([
        sampleTransaction,
      ]);
      expect(useFinanceStore.getState().summary).toEqual(sampleSummary);
      expect(useFinanceStore.getState().budgetsError).toBe('budget db gone');
      expect(useFinanceStore.getState().error).toBeNull();
      expect(useFinanceStore.getState().summaryError).toBeNull();
    });

    it('createBudget delegates, refreshes envelopes and resolves on refresh failure', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);
      const createMock = service.createBudget as jest.Mock;
      const input = {
        month: '2026-12',
        category: 'food' as const,
        amountMinor: 100,
        currency: 'KES',
      };

      const result = await useFinanceStore.getState().createBudget(input);

      expect(createMock).toHaveBeenCalledWith(input);
      expect(result).toEqual(sampleBudget);
      expect(useFinanceStore.getState().budgets).toEqual([sampleEnvelope]);
      expect(useFinanceStore.getState().isBudgetMutating).toBe(false);
    });

    it('reports success even when the post-mutation envelope refresh fails', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);
      (service.getMonthlyBudgets as jest.Mock).mockRejectedValue(
        new Error('refresh broke')
      );

      const result = await useFinanceStore.getState().createBudget({
        month: '2026-12',
        category: 'food',
        amountMinor: 100,
        currency: 'KES',
      });

      // The write persisted — success must be reported so the user does
      // not retry and create a duplicate budget.
      expect(result).toEqual(sampleBudget);
      expect(useFinanceStore.getState().budgetRefreshWarning).toBe(
        'Saved, but the budget list could not be refreshed.'
      );
      expect(useFinanceStore.getState().budgetsError).toBeNull();
      expect(useFinanceStore.getState().isBudgetMutating).toBe(false);
    });

    it('updateBudget and deleteBudget delegate by id', async () => {
      const service = makeBudgetService();
      setBudgetServiceForTesting(service);

      await useFinanceStore
        .getState()
        .updateBudget('budget-1', { amountMinor: 200 });
      await useFinanceStore.getState().deleteBudget('budget-1');

      expect(service.updateBudget).toHaveBeenCalledWith('budget-1', {
        amountMinor: 200,
      });
      expect(service.deleteBudget).toHaveBeenCalledWith('budget-1');
    });

    it('rejects a duplicate budget mutation while one is in flight', async () => {
      let resolveCreate: (b: Budget) => void = () => {};
      const pending = new Promise<Budget>((resolve) => {
        resolveCreate = resolve;
      });
      const service = {
        getMonthlyBudgets: jest.fn().mockResolvedValue([]),
        createBudget: jest.fn().mockReturnValue(pending),
      } as unknown as BudgetService;
      setBudgetServiceForTesting(service);

      const input = {
        month: '2026-12',
        category: 'food' as const,
        amountMinor: 100,
        currency: 'KES',
      };
      const first = useFinanceStore.getState().createBudget(input);
      await expect(
        useFinanceStore.getState().createBudget(input)
      ).rejects.toThrow('already in progress');

      resolveCreate(sampleBudget);
      await first;
      expect(useFinanceStore.getState().isBudgetMutating).toBe(false);
    });

    it('refreshes budgets after a transaction mutation once loaded', async () => {
      const txnService = makeService();
      const budgetService = makeBudgetService();
      setFinanceServiceForTesting(txnService);
      setBudgetServiceForTesting(budgetService);

      await useFinanceStore.getState().loadBudgets();
      (budgetService.getMonthlyBudgets as jest.Mock).mockClear();

      await useFinanceStore.getState().createTransaction({
        amountMinor: 5000,
        type: 'expense',
        category: 'food',
        date: '2026-11-17',
      });

      // Transaction writes change budget spending — envelopes reload.
      await new Promise((resolve) => setImmediate(resolve));
      expect(budgetService.getMonthlyBudgets).toHaveBeenCalledWith('2026-12');
    });
  });

  describe('recent transactions & expense breakdown', () => {
    const makeOverviewService = () =>
      ({
        ...makeService(),
        getRecentTransactions: jest.fn().mockResolvedValue([sampleTransaction]),
        getExpenseBreakdown: jest.fn().mockResolvedValue([
          {
            currency: 'KES',
            totalMinor: 10000,
            categories: [
              { category: 'food', totalMinor: 6000, sharePercent: 60 },
              { category: 'transport', totalMinor: 4000, sharePercent: 40 },
            ],
          },
        ]),
      }) as unknown as TransactionService;

    it('loadRecent populates the bounded recent list', async () => {
      const service = makeOverviewService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadRecent();

      expect(service.getRecentTransactions).toHaveBeenCalledWith(5);
      expect(useFinanceStore.getState().recentTransactions).toEqual([
        sampleTransaction,
      ]);
      expect(useFinanceStore.getState().recentError).toBeNull();
      expect(useFinanceStore.getState().recentLoading).toBe(false);
    });

    it('loadSummary also loads the breakdown for the same month', async () => {
      const service = makeOverviewService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadSummary();
      // Breakdown load is fired without blocking the summary write.
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(service.getExpenseBreakdown).toHaveBeenCalledWith('2026-12');
      expect(useFinanceStore.getState().expenseBreakdown).toHaveLength(1);
      expect(useFinanceStore.getState().breakdownError).toBeNull();
    });

    it('breakdown failure is isolated from the summary', async () => {
      const service = {
        getMonthlySummary: jest.fn().mockResolvedValue(sampleSummary),
        getExpenseBreakdown: jest
          .fn()
          .mockRejectedValue(new Error('breakdown broke')),
      } as unknown as TransactionService;
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadSummary();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(useFinanceStore.getState().summary).toEqual(sampleSummary);
      expect(useFinanceStore.getState().summaryError).toBeNull();
      expect(useFinanceStore.getState().breakdownError).toBe('breakdown broke');
    });

    it('loadBreakdown accepts the current summary month', async () => {
      const service = makeOverviewService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadBreakdown();

      expect(service.getExpenseBreakdown).toHaveBeenCalledWith('2026-12');
    });
  });

  describe('transaction history', () => {
    const page = (ids: string[], nextCursor: string | null = null) => ({
      items: ids.map((id) => ({ ...sampleTransaction, id })),
      nextCursor,
    });

    const makeHistoryService = () =>
      ({
        ...makeService(),
        searchTransactions: jest.fn().mockResolvedValue(page(['t1', 't2'])),
        getTransactionCurrencies: jest
          .fn()
          .mockResolvedValue({ codes: ['KES', 'USD'], hasUnknown: true }),
      }) as unknown as TransactionService;

    beforeEach(() => {
      useFinanceStore.setState({
        historyFilters: { datePreset: 'all', search: '' },
        historyItems: [],
        historyNextCursor: null,
        historyLoading: false,
        historyLoadingMore: false,
        historyError: null,
        historyLoaded: false,
        historyCurrencies: null,
      });
    });

    it('reloadHistory loads the first page with default filters', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().reloadHistory();

      expect(service.searchTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 50, datePreset: 'all' })
      );
      const state = useFinanceStore.getState();
      expect(state.historyItems.map((t) => t.id)).toEqual(['t1', 't2']);
      expect(state.historyLoaded).toBe(true);
      expect(state.historyLoading).toBe(false);
    });

    it('setHistoryFilters merges the patch and reloads from page one', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);
      (service.searchTransactions as jest.Mock)
        .mockResolvedValueOnce(page(['a']))
        .mockResolvedValueOnce(page(['b']));

      await useFinanceStore.getState().setHistoryFilters({ type: 'expense' });
      await useFinanceStore.getState().setHistoryFilters({ currency: 'KES' });

      expect(useFinanceStore.getState().historyFilters).toMatchObject({
        type: 'expense',
        currency: 'KES',
        datePreset: 'all',
      });
      expect(service.searchTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'expense', currency: 'KES' })
      );
      expect(useFinanceStore.getState().historyItems[0]?.id).toBe('b');
    });

    it('changing type reconciles an incompatible category', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().setHistoryFilters({ category: 'food' });
      expect(useFinanceStore.getState().historyFilters.category).toBe('food');

      // 'food' is an expense category — switching to income drops it.
      await useFinanceStore.getState().setHistoryFilters({ type: 'income' });
      expect(
        useFinanceStore.getState().historyFilters.category
      ).toBeUndefined();

      // 'salary' survives the income filter.
      await useFinanceStore
        .getState()
        .setHistoryFilters({ category: 'salary' });
      await useFinanceStore.getState().setHistoryFilters({ type: 'expense' });
      expect(
        useFinanceStore.getState().historyFilters.category
      ).toBeUndefined();
    });

    it('loadMoreHistory appends the next page via cursor', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);
      (service.searchTransactions as jest.Mock)
        .mockResolvedValueOnce(page(['a', 'b'], 'cursor-1'))
        .mockResolvedValueOnce(page(['c']));

      await useFinanceStore.getState().reloadHistory();
      await useFinanceStore.getState().loadMoreHistory();

      expect(service.searchTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: 'cursor-1' })
      );
      expect(useFinanceStore.getState().historyItems.map((t) => t.id)).toEqual([
        'a',
        'b',
        'c',
      ]);
      expect(useFinanceStore.getState().historyNextCursor).toBeNull();
    });

    it('does not request another page at end of results', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().reloadHistory();
      const calls = (service.searchTransactions as jest.Mock).mock.calls.length;
      await useFinanceStore.getState().loadMoreHistory();
      expect((service.searchTransactions as jest.Mock).mock.calls.length).toBe(
        calls
      );
    });

    it('drops stale history responses when filters change quickly', async () => {
      const resolvers: ((v: unknown) => void)[] = [];
      const service = {
        searchTransactions: jest.fn().mockImplementation(
          () =>
            new Promise((resolve) => {
              resolvers.push(resolve);
            })
        ),
      } as unknown as TransactionService;
      setFinanceServiceForTesting(service);

      const first = useFinanceStore.getState().reloadHistory();
      const second = useFinanceStore
        .getState()
        .setHistoryFilters({ type: 'income' });
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      resolvers[1]?.(page(['new']));
      resolvers[0]?.(page(['stale']));
      await Promise.all([first, second]);

      expect(useFinanceStore.getState().historyItems[0]?.id).toBe('new');
      expect(useFinanceStore.getState().historyLoading).toBe(false);
    });

    it('surfaces page-load errors without clearing existing items', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);
      await useFinanceStore.getState().reloadHistory();
      expect(useFinanceStore.getState().historyItems).toHaveLength(2);

      (service.searchTransactions as jest.Mock).mockRejectedValue(
        new Error('history broke')
      );
      await useFinanceStore.getState().reloadHistory();

      expect(useFinanceStore.getState().historyError).toBe('history broke');
      expect(useFinanceStore.getState().historyItems).toHaveLength(2);
      expect(useFinanceStore.getState().historyLoading).toBe(false);
    });

    it('a transaction mutation refreshes the loaded history', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);
      await useFinanceStore.getState().reloadHistory();
      (service.searchTransactions as jest.Mock).mockClear();

      await useFinanceStore.getState().deleteTransaction('txn-1');
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(service.searchTransactions).toHaveBeenCalled();
    });

    it('loadHistoryCurrencies stores the distinct currency options', async () => {
      const service = makeHistoryService();
      setFinanceServiceForTesting(service);

      await useFinanceStore.getState().loadHistoryCurrencies();

      expect(useFinanceStore.getState().historyCurrencies).toEqual({
        codes: ['KES', 'USD'],
        hasUnknown: true,
      });
    });
  });
});
