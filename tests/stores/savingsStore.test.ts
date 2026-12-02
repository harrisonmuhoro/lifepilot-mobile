import {
  useFinanceStore,
  setSavingsServiceForTesting,
} from '../../src/stores/financeStore';
import { SavingsService } from '../../src/features/finance/savingsService';
import type {
  SavingsContribution,
  SavingsTarget,
  SavingsTargetProgress,
} from '../../src/features/finance/types';
import { logger } from '../../src/utils/logger';

const sampleTarget: SavingsTarget = {
  id: 'target-1',
  name: 'Emergency fund',
  description: null,
  targetAmountMinor: 1000000,
  currency: 'KES',
  targetDate: null,
  status: 'active',
  synced: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
};

const sampleProgress: SavingsTargetProgress = {
  target: sampleTarget,
  totalSavedMinor: 400000,
  remainingMinor: 600000,
  oversavedMinor: 0,
  progressPercent: 40,
  contributionCount: 2,
  isTargetReached: false,
};

const sampleContribution: SavingsContribution = {
  id: 'contrib-1',
  targetId: 'target-1',
  amountMinor: 50000,
  contributionDate: '2026-12-05',
  description: null,
  synced: false,
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
  deletedAt: null,
};

const makeService = () =>
  ({
    getSavingsOverview: jest.fn().mockResolvedValue([sampleProgress]),
    getTargetProgress: jest.fn().mockResolvedValue(sampleProgress),
    listContributions: jest.fn().mockResolvedValue([sampleContribution]),
    createTarget: jest.fn().mockResolvedValue(sampleTarget),
    updateTarget: jest.fn().mockResolvedValue(sampleTarget),
    completeTarget: jest
      .fn()
      .mockResolvedValue({ ...sampleTarget, status: 'completed' as const }),
    reactivateTarget: jest.fn().mockResolvedValue(sampleTarget),
    archiveTarget: jest
      .fn()
      .mockResolvedValue({ ...sampleTarget, status: 'archived' as const }),
    deleteTarget: jest
      .fn()
      .mockResolvedValue({ ...sampleTarget, deletedAt: 'x' }),
    addContribution: jest.fn().mockResolvedValue(sampleContribution),
    updateContribution: jest.fn().mockResolvedValue(sampleContribution),
    deleteContribution: jest
      .fn()
      .mockResolvedValue({ ...sampleContribution, deletedAt: 'x' }),
    getTarget: jest.fn().mockResolvedValue(sampleTarget),
    listTargets: jest.fn().mockResolvedValue([sampleTarget]),
  }) as unknown as SavingsService;

const resetStore = () => {
  useFinanceStore.setState({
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
  });
};

describe('financeStore — savings', () => {
  beforeEach(() => {
    setSavingsServiceForTesting(makeService());
    resetStore();
  });

  afterAll(() => {
    setSavingsServiceForTesting(null);
  });

  it('loadSavings fetches the overview for the current filter', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    const overviewMock = service.getSavingsOverview as jest.Mock;

    await useFinanceStore.getState().loadSavings();

    expect(overviewMock).toHaveBeenCalledWith({
      status: 'active',
      includeArchived: false,
      limit: 200,
    });
    expect(useFinanceStore.getState().savingsTargets).toEqual([sampleProgress]);
    expect(useFinanceStore.getState().savingsFilter).toBe('active');
    expect(useFinanceStore.getState().savingsError).toBeNull();
  });

  it('setSavingsFilter reloads with the new filter', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    const overviewMock = service.getSavingsOverview as jest.Mock;

    await useFinanceStore.getState().setSavingsFilter('archived');

    expect(overviewMock).toHaveBeenCalledWith({
      status: 'archived',
      includeArchived: false,
      limit: 200,
    });
    expect(useFinanceStore.getState().savingsFilter).toBe('archived');
  });

  it('"all" filter includes archived targets', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    const overviewMock = service.getSavingsOverview as jest.Mock;

    await useFinanceStore.getState().setSavingsFilter('all');

    expect(overviewMock).toHaveBeenCalledWith({
      includeArchived: true,
      limit: 200,
    });
  });

  it('drops stale overview responses when filters change rapidly', async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    const service = {
      getSavingsOverview: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvers.push(resolve);
          })
      ),
    } as unknown as SavingsService;
    setSavingsServiceForTesting(service);

    const first = useFinanceStore.getState().setSavingsFilter('active');
    const second = useFinanceStore.getState().setSavingsFilter('completed');
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    resolvers[1]?.([{ ...sampleProgress, totalSavedMinor: 999 }]);
    resolvers[0]?.([sampleProgress]);
    await Promise.all([first, second]);

    expect(useFinanceStore.getState().savingsTargets[0]?.totalSavedMinor).toBe(
      999
    );
    expect(useFinanceStore.getState().savingsFilter).toBe('completed');
  });

  it('savings load failure keeps prior targets and surfaces the error', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    await useFinanceStore.getState().loadSavings();
    expect(useFinanceStore.getState().savingsTargets).toHaveLength(1);

    (service.getSavingsOverview as jest.Mock).mockRejectedValue(
      new Error('savings broke')
    );
    await useFinanceStore.getState().loadSavings();

    expect(useFinanceStore.getState().savingsError).toBe('savings broke');
    expect(useFinanceStore.getState().savingsTargets).toHaveLength(1);
    expect(useFinanceStore.getState().savingsLoading).toBe(false);
  });

  it('createSavingsTarget delegates, refreshes overview and resolves on refresh failure', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    const input = {
      name: 'New goal',
      targetAmountMinor: 100,
      currency: 'KES',
    };

    const result = await useFinanceStore.getState().createSavingsTarget(input);

    expect(service.createTarget).toHaveBeenCalledWith(input);
    expect(result).toEqual(sampleTarget);
    expect(useFinanceStore.getState().savingsTargets).toHaveLength(1);
    expect(useFinanceStore.getState().isSavingsMutating).toBe(false);
  });

  it('reports success even when the post-mutation overview refresh fails', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    (service.getSavingsOverview as jest.Mock).mockRejectedValue(
      new Error('refresh broke')
    );

    const result = await useFinanceStore.getState().createSavingsTarget({
      name: 'Goal',
      targetAmountMinor: 100,
      currency: 'KES',
    });

    expect(result).toEqual(sampleTarget);
    expect(useFinanceStore.getState().savingsRefreshWarning).toBe(
      'Saved, but the savings list could not be refreshed.'
    );
    expect(useFinanceStore.getState().savingsError).toBeNull();
    expect(useFinanceStore.getState().isSavingsMutating).toBe(false);
  });

  it('target lifecycle actions delegate to the service', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);

    await useFinanceStore.getState().completeSavingsTarget('target-1');
    await useFinanceStore.getState().reactivateSavingsTarget('target-1');
    await useFinanceStore.getState().archiveSavingsTarget('target-1');
    await useFinanceStore.getState().deleteSavingsTarget('target-1');

    expect(service.completeTarget).toHaveBeenCalledWith('target-1');
    expect(service.reactivateTarget).toHaveBeenCalledWith('target-1');
    expect(service.archiveTarget).toHaveBeenCalledWith('target-1');
    expect(service.deleteTarget).toHaveBeenCalledWith('target-1');
  });

  it('addContribution refreshes overview and open contribution history', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    useFinanceStore.setState({ contributionsTargetId: 'target-1' });

    const input = {
      targetId: 'target-1',
      amountMinor: 5000,
      contributionDate: '2026-12-06',
    };
    const result = await useFinanceStore.getState().addContribution(input);

    expect(service.addContribution).toHaveBeenCalledWith(input);
    expect(result).toEqual(sampleContribution);
    expect(service.getSavingsOverview).toHaveBeenCalled();
    expect(service.listContributions).toHaveBeenCalledWith('target-1');
    expect(useFinanceStore.getState().contributions).toEqual([
      sampleContribution,
    ]);
  });

  it('updateContribution and deleteContribution delegate by id', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);

    await useFinanceStore
      .getState()
      .updateContribution('contrib-1', { amountMinor: 100 });
    await useFinanceStore.getState().deleteContribution('contrib-1');

    expect(service.updateContribution).toHaveBeenCalledWith('contrib-1', {
      amountMinor: 100,
    });
    expect(service.deleteContribution).toHaveBeenCalledWith('contrib-1');
  });

  it('loadContributions loads history for the selected target', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);

    await useFinanceStore.getState().loadContributions('target-1');

    expect(service.listContributions).toHaveBeenCalledWith('target-1');
    expect(useFinanceStore.getState().contributionsTargetId).toBe('target-1');
    expect(useFinanceStore.getState().contributions).toEqual([
      sampleContribution,
    ]);
    expect(useFinanceStore.getState().contributionsError).toBeNull();
  });

  it('loadTargetDetail fetches single-target progress regardless of filter', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);

    await useFinanceStore.getState().loadTargetDetail('target-9');

    expect(service.getTargetProgress).toHaveBeenCalledWith('target-9');
    expect(useFinanceStore.getState().targetDetail).toEqual(sampleProgress);
  });

  it('loadTargetDetail surfaces errors without throwing', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    (service.getTargetProgress as jest.Mock).mockRejectedValue(
      new Error('gone')
    );

    await useFinanceStore.getState().loadTargetDetail('missing');

    expect(useFinanceStore.getState().targetDetailError).toBe('gone');
    expect(useFinanceStore.getState().targetDetailLoading).toBe(false);
  });

  it('loadTargetDetail drops stale responses when loads overlap', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);

    const progressA: SavingsTargetProgress = {
      ...sampleProgress,
      target: { ...sampleTarget, id: 'target-a', name: 'A' },
    };
    const progressB: SavingsTargetProgress = {
      ...sampleProgress,
      target: { ...sampleTarget, id: 'target-b', name: 'B' },
    };

    let resolveA: (p: SavingsTargetProgress) => void = () => {};
    const pendingA = new Promise<SavingsTargetProgress>((resolve) => {
      resolveA = resolve;
    });
    (service.getTargetProgress as jest.Mock)
      .mockImplementationOnce(() => pendingA)
      .mockResolvedValueOnce(progressB);

    const first = useFinanceStore.getState().loadTargetDetail('target-a');
    await useFinanceStore.getState().loadTargetDetail('target-b');
    resolveA(progressA);
    await first;

    // The slower first response must not overwrite the newer selection.
    expect(useFinanceStore.getState().targetDetail).toEqual(progressB);
    expect(useFinanceStore.getState().targetDetailLoading).toBe(false);
  });

  it('rejects a duplicate savings mutation while one is in flight', async () => {
    let resolveCreate: (t: SavingsTarget) => void = () => {};
    const pending = new Promise<SavingsTarget>((resolve) => {
      resolveCreate = resolve;
    });
    const service = {
      getSavingsOverview: jest.fn().mockResolvedValue([]),
      createTarget: jest.fn().mockReturnValue(pending),
    } as unknown as SavingsService;
    setSavingsServiceForTesting(service);

    const input = {
      name: 'Goal',
      targetAmountMinor: 100,
      currency: 'KES',
    };
    const first = useFinanceStore.getState().createSavingsTarget(input);
    await expect(
      useFinanceStore.getState().createSavingsTarget(input)
    ).rejects.toThrow('already in progress');

    resolveCreate(sampleTarget);
    await first;
    expect(useFinanceStore.getState().isSavingsMutating).toBe(false);
  });

  it('savings failure does not disturb transactions, summary or budgets', async () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const service = {
      getSavingsOverview: jest
        .fn()
        .mockRejectedValue(new Error('savings db gone')),
    } as unknown as SavingsService;
    setSavingsServiceForTesting(service);

    await useFinanceStore.getState().loadSavings();

    expect(useFinanceStore.getState().savingsError).toBe('savings db gone');
    expect(useFinanceStore.getState().transactions).toEqual([]);
    expect(useFinanceStore.getState().error).toBeNull();
    expect(useFinanceStore.getState().summaryError).toBeNull();
    errorSpy.mockRestore();
  });

  it('clearError resets savings error channels', async () => {
    const service = makeService();
    setSavingsServiceForTesting(service);
    (service.getSavingsOverview as jest.Mock).mockRejectedValue(
      new Error('broke')
    );
    await useFinanceStore.getState().loadSavings();
    expect(useFinanceStore.getState().savingsError).toBe('broke');

    useFinanceStore.getState().clearError();
    expect(useFinanceStore.getState().savingsError).toBeNull();
    expect(useFinanceStore.getState().savingsRefreshWarning).toBeNull();
    expect(useFinanceStore.getState().contributionsError).toBeNull();
  });
});
