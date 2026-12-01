import {
  useFinanceStore,
  setFinanceServiceForTesting,
} from '../../src/stores/financeStore';
import { TransactionService } from '../../src/features/finance/transactionService';
import type { Transaction } from '../../src/features/finance/types';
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
  });
};

describe('financeStore', () => {
  beforeEach(() => {
    setFinanceServiceForTesting(makeService());
    resetStore();
  });

  afterAll(() => {
    setFinanceServiceForTesting(null);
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
});
