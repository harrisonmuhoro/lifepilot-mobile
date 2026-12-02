// Mock expo-secure-store
const secureStoreMock: Record<string, string> = {};

jest.mock('expo-secure-store', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    secureStoreMock[key] = value;
  }),
  getItemAsync: jest.fn(async (key: string) => secureStoreMock[key] ?? null),
  deleteItemAsync: jest.fn(async (key: string) => {
    delete secureStoreMock[key];
  }),
  AFTER_FIRST_UNLOCK: 'AFTER_FIRST_UNLOCK',
}));

// Mock expo-splash-screen
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(true),
  hideAsync: jest.fn().mockResolvedValue(true),
}));

// Mock lucide-react-native icons — they ship untransformed ESM (.mjs) that
// Jest cannot parse. Icons are presentational; tests assert on text/props.
jest.mock('lucide-react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const Icon = (props: { size?: number; color?: string }) =>
    React.createElement(Text, { ...props, testID: 'mock-icon' }, 'icon');
  return new Proxy(
    { __esModule: true },
    {
      get: (target, prop) =>
        prop === '__esModule'
          ? true
          : ((target as Record<string, unknown>)[prop as string] ?? Icon),
    }
  );
});

// Mock expo-constants
jest.mock('expo-constants', () => ({
  expoConfig: {
    name: 'LifePilot',
    slug: 'lifepilot-mobile',
    extra: {
      apiUrl: 'http://10.0.2.2:8000/api/v1',
      apiTimeout: 15000,
      environment: 'test',
    },
  },
}));

// Mock expo-notifications — task reminder reconciliation runs in stores.
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  getPermissionsAsync: jest
    .fn()
    .mockResolvedValue({ granted: true, canAskAgain: true }),
  requestPermissionsAsync: jest
    .fn()
    .mockResolvedValue({ granted: true, canAskAgain: true }),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('mock-id'),
}));
