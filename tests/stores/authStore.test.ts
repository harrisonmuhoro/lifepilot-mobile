import {
  AccountSwitchConfirmationRequired,
  useAuthStore,
} from '../../src/stores/authStore';
import { secureStorage } from '../../src/services/storage/secureStorage';
import {
  getLocalDataSummary,
  wipeLocalAccountData,
  type LocalDataSummary,
} from '../../src/services/sync/localData';
import type { UserProfile } from '../../src/services/api/apiTypes';

jest.mock('../../src/services/storage/secureStorage', () => ({
  secureStorage: {
    getAccountId: jest.fn(),
    setAccountId: jest.fn(),
    setDemoMode: jest.fn(),
    setAuthToken: jest.fn(),
    setRefreshToken: jest.fn(),
    setItem: jest.fn(),
    clearAuthTokens: jest.fn(),
    isDemoMode: jest.fn(),
    getAuthToken: jest.fn(),
    getItem: jest.fn(),
    getRefreshToken: jest.fn(),
    removeItem: jest.fn(),
  },
}));

jest.mock('../../src/services/sync/localData', () => ({
  wipeLocalAccountData: jest.fn(),
  getLocalDataSummary: jest.fn(),
}));

const storage = secureStorage as jest.Mocked<typeof secureStorage>;
const summaryMock = getLocalDataSummary as jest.MockedFunction<
  typeof getLocalDataSummary
>;
const wipeMock = wipeLocalAccountData as jest.MockedFunction<
  typeof wipeLocalAccountData
>;

const userA: UserProfile = {
  id: 'user-a',
  name: 'User A',
  email: 'a@example.com',
  currency: 'KES',
  timezone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const userB: UserProfile = { ...userA, id: 'user-b', email: 'b@example.com' };

const summary = (over: Partial<LocalDataSummary> = {}): LocalDataSummary => ({
  domainRows: 0,
  syncablePending: 0,
  deferredPending: 0,
  unsyncedTotal: 0,
  ...over,
});

describe('authStore.login — account switch (D7)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.getAccountId.mockResolvedValue(null);
    storage.setAccountId.mockResolvedValue(undefined);
    storage.setDemoMode.mockResolvedValue(undefined);
    storage.setAuthToken.mockResolvedValue(undefined);
    storage.setRefreshToken.mockResolvedValue(undefined);
    storage.setItem.mockResolvedValue(undefined);
    wipeMock.mockResolvedValue(undefined);
    summaryMock.mockResolvedValue(summary());
    useAuthStore.setState({
      user: null,
      token: null,
      isAuthenticated: false,
      isDemoMode: false,
      isLoading: false,
    });
  });

  it('logs in normally when there is no previous account', async () => {
    await useAuthStore.getState().login('tok', userA, 'ref');

    expect(storage.setAccountId).toHaveBeenCalledWith('user-a');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(wipeMock).not.toHaveBeenCalled();
  });

  it('does not wipe or prompt when switching to an account with empty local data', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    summaryMock.mockResolvedValue(
      summary({ domainRows: 0, syncablePending: 0, deferredPending: 0 })
    );

    await useAuthStore.getState().login('tok', userB, 'ref');

    expect(wipeMock).not.toHaveBeenCalled();
    expect(storage.setAccountId).toHaveBeenCalledWith('user-b');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('refuses to wipe unsynced data without confirmation', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    summaryMock.mockResolvedValue(
      summary({
        domainRows: 5,
        syncablePending: 2,
        deferredPending: 1,
        unsyncedTotal: 3,
      })
    );

    await expect(
      useAuthStore.getState().login('tok', userB, 'ref')
    ).rejects.toBeInstanceOf(AccountSwitchConfirmationRequired);

    expect(wipeMock).not.toHaveBeenCalled();
    expect(storage.setAccountId).not.toHaveBeenCalledWith('user-b');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('includes deferred local-only rows in the confirmation requirement', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    // Only deferred (budget/savings) outbox rows — still data at risk.
    summaryMock.mockResolvedValue(
      summary({
        domainRows: 3,
        syncablePending: 0,
        deferredPending: 4,
        unsyncedTotal: 4,
      })
    );

    await expect(
      useAuthStore.getState().login('tok', userB, 'ref')
    ).rejects.toBeInstanceOf(AccountSwitchConfirmationRequired);
    expect(wipeMock).not.toHaveBeenCalled();
  });

  it('wipes previous account data only after explicit confirmation', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    summaryMock.mockResolvedValue(
      summary({ domainRows: 5, syncablePending: 2, unsyncedTotal: 2 })
    );

    await useAuthStore
      .getState()
      .login('tok', userB, 'ref', { confirmAccountSwitch: true });

    expect(wipeMock).toHaveBeenCalledTimes(1);
    expect(storage.setAccountId).toHaveBeenCalledWith('user-b');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('requires confirmation when local data cannot be inspected', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    summaryMock.mockRejectedValue(new Error('db unavailable'));

    await expect(
      useAuthStore.getState().login('tok', userB, 'ref')
    ).rejects.toBeInstanceOf(AccountSwitchConfirmationRequired);
    expect(wipeMock).not.toHaveBeenCalled();
  });

  it('same-account re-login never triggers the switch path', async () => {
    storage.getAccountId.mockResolvedValue('user-a');
    summaryMock.mockResolvedValue(
      summary({ domainRows: 9, syncablePending: 3, unsyncedTotal: 3 })
    );

    await useAuthStore.getState().login('tok', userA, 'ref');

    expect(summaryMock).not.toHaveBeenCalled();
    expect(wipeMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });
});
