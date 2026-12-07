import renderer, { act } from 'react-test-renderer';
import { Alert, TouchableOpacity } from 'react-native';
import ProfileScreen from '../../app/(tabs)/profile';
import { useAuthStore } from '../../src/stores/authStore';
import { useSyncStore } from '../../src/stores/syncStore';
import { useConflictStore } from '../../src/stores/conflictStore';
import {
  getLocalDataSummary,
  localDataLossWarning,
  wipeLocalAccountData,
} from '../../src/services/sync/localData';
import { apiClient } from '../../src/services/api/apiClient';
import type { LocalDataSummary } from '../../src/services/sync/localData';
import type { UserProfile } from '../../src/services/api/apiTypes';

jest.mock('../../src/hooks/useDatabase', () => ({
  useDatabase: () => ({
    isInitialized: true,
    isLoading: false,
    currentVersion: 9,
    error: null,
    db: null,
    refresh: jest.fn(),
  }),
}));

jest.mock('../../src/database/sqlite', () => ({
  getDatabase: jest.fn(async () => ({
    getAllAsync: jest.fn(async () => []),
    runAsync: jest.fn(async () => ({})),
    getFirstAsync: jest.fn(async () => null),
  })),
  withTransaction: jest.fn(async (_db: unknown, fn: () => Promise<unknown>) =>
    fn()
  ),
}));

jest.mock('../../src/services/sync/localData', () => ({
  getLocalDataSummary: jest.fn(),
  localDataLossWarning: jest.fn(() => 'LOSS_WARNING_TEXT'),
  wipeLocalAccountData: jest.fn(),
}));

jest.mock('../../src/services/sync/syncEngine', () => ({
  syncNow: jest.fn(async () => ({ ran: false, skipped: true })),
  resolveSyncConflict: jest.fn(),
}));

jest.mock('../../src/services/api/apiClient', () => ({
  apiClient: { post: jest.fn(async () => ({})) },
}));

jest.mock('../../src/services/storage/secureStorage', () => ({
  secureStorage: {
    getRefreshToken: jest.fn(async () => 'refresh-token'),
    clearAuthTokens: jest.fn(async () => {}),
    setItem: jest.fn(async () => {}),
    getItem: jest.fn(async () => null),
  },
}));

const summaryMock = getLocalDataSummary as jest.MockedFunction<
  typeof getLocalDataSummary
>;
const warningMock = localDataLossWarning as jest.Mock;
const wipeMock = wipeLocalAccountData as jest.MockedFunction<
  typeof wipeLocalAccountData
>;
const postMock = apiClient.post as jest.Mock;

const authedUser: UserProfile = {
  id: 'user-a',
  name: 'User A',
  email: 'a@example.com',
  currency: 'KES',
  timezone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const summary = (over: Partial<LocalDataSummary> = {}): LocalDataSummary => ({
  domainRows: 0,
  syncablePending: 0,
  deferredPending: 0,
  unsyncedTotal: 0,
  ...over,
});

const renderScreen = () => {
  let component: any;
  act(() => {
    component = renderer.create(<ProfileScreen />);
  });
  return component;
};

/** Finds the TouchableOpacity that contains a Text node with `label`. */
const findButtonByLabel = (component: any, label: string) => {
  const textNode = component.root.findAll(
    (node: any) =>
      typeof node.props?.children === 'string' && node.props.children === label
  )[0];
  let node = textNode?.parent;
  while (node && node.type !== TouchableOpacity) {
    node = node.parent;
  }
  if (!node) {
    throw new Error(`No button containing "${label}"`);
  }
  return node;
};

const alertCalls = () => (Alert.alert as jest.Mock).mock.calls;

describe('ProfileScreen sign-out (D7)', () => {
  const logoutMock = jest.fn(async () => {});

  beforeEach(() => {
    jest.clearAllMocks();
    logoutMock.mockClear();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    summaryMock.mockResolvedValue(summary());
    wipeMock.mockResolvedValue(undefined);
    postMock.mockResolvedValue({});
    useAuthStore.setState({
      user: authedUser,
      token: 'tok',
      isAuthenticated: true,
      isDemoMode: false,
      isLoading: false,
      logout: logoutMock,
    });
    useSyncStore.setState({
      status: 'idle',
      pendingCount: 0,
      localOnlyCount: 0,
      lastSyncedAt: null,
      errorMessage: null,
    });
    useConflictStore.setState({ conflicts: [], isLoading: false, error: null });
  });

  it('warns and preserves all data when the user cancels', async () => {
    summaryMock.mockResolvedValue(
      summary({
        domainRows: 3,
        syncablePending: 2,
        deferredPending: 1,
        unsyncedTotal: 3,
      })
    );
    const component = renderScreen();

    await act(async () => {
      findButtonByLabel(component, 'Sign Out').props.onPress();
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Sign out',
      'LOSS_WARNING_TEXT',
      expect.any(Array)
    );
    // Deferred rows must be part of the inspected summary, not ignored.
    expect(warningMock).toHaveBeenCalledWith(
      expect.objectContaining({ deferredPending: 1, syncablePending: 2 })
    );

    // Cancel = do nothing destructive.
    expect(wipeMock).not.toHaveBeenCalled();
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('wipes local data and logs out only after explicit confirmation', async () => {
    summaryMock.mockResolvedValue(
      summary({ domainRows: 5, syncablePending: 2, unsyncedTotal: 2 })
    );
    const component = renderScreen();

    await act(async () => {
      findButtonByLabel(component, 'Sign Out').props.onPress();
    });

    const buttons = alertCalls()[0]![2] as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    const confirm = buttons.find((b) => b.style === 'destructive');
    expect(confirm).toBeDefined();

    await act(async () => {
      confirm!.onPress?.();
    });

    expect(wipeMock).toHaveBeenCalledTimes(1);
    expect(postMock).toHaveBeenCalledWith('/auth/logout', {
      refresh_token: 'refresh-token',
    });
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it('skips the dialog entirely when there is nothing to lose', async () => {
    summaryMock.mockResolvedValue(summary({ domainRows: 0 }));
    const component = renderScreen();

    await act(async () => {
      findButtonByLabel(component, 'Sign Out').props.onPress();
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(wipeMock).toHaveBeenCalledTimes(1);
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });
});
