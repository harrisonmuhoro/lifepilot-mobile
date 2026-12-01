import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useNairobiToday } from '../../src/hooks/useNairobiToday';
import { todayInNairobi } from '../../src/utils/dates';

/**
 * Nairobi is UTC+3 year-round. 2026-12-01T20:59:30Z is 23:59:30 EAT on
 * Dec 1; one minute later it is 00:00:30 EAT on Dec 2.
 */
const BEFORE_MIDNIGHT_UTC = new Date('2026-12-01T20:59:30.000Z');
const AFTER_MIDNIGHT_UTC = new Date('2026-12-01T21:00:30.000Z');

describe('useNairobiToday', () => {
  let appStateHandler: ((state: AppStateStatus) => void) | null = null;

  beforeEach(() => {
    jest.useFakeTimers();
    appStateHandler = null;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation(
        (_event: string, handler: (state: AppStateStatus) => void) => {
          appStateHandler = handler;
          return { remove: jest.fn() } as ReturnType<
            typeof AppState.addEventListener
          >;
        }
      );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('returns the current Nairobi date on mount', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const { result } = await renderHook(() => useNairobiToday());
    expect(result.current).toBe('2026-12-01');
    expect(result.current).toBe(todayInNairobi());
  });

  it('rolls over to the new date when the interval crosses Nairobi midnight', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const { result } = await renderHook(() => useNairobiToday());
    expect(result.current).toBe('2026-12-01');

    // Advance fake time past Nairobi midnight (21:00 UTC).
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });

    expect(result.current).toBe('2026-12-02');
  });

  it('keeps the same date when the interval fires within the same day', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const { result } = await renderHook(() => useNairobiToday());

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    expect(result.current).toBe('2026-12-01');
  });

  it('re-checks the date when the app returns to the foreground', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const { result } = await renderHook(() => useNairobiToday());
    expect(result.current).toBe('2026-12-01');
    expect(appStateHandler).not.toBeNull();

    // App is backgrounded across midnight; timers do not advance.
    jest.setSystemTime(AFTER_MIDNIGHT_UTC);

    await act(async () => {
      appStateHandler?.('active');
    });

    expect(result.current).toBe('2026-12-02');
  });

  it('ignores non-active AppState transitions', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const { result } = await renderHook(() => useNairobiToday());

    jest.setSystemTime(AFTER_MIDNIGHT_UTC);
    await act(async () => {
      appStateHandler?.('background');
    });

    expect(result.current).toBe('2026-12-01');
  });

  it('removes the interval and AppState listener on unmount', async () => {
    jest.setSystemTime(BEFORE_MIDNIGHT_UTC);
    const removeSpy = jest.fn();
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation(
        () =>
          ({ remove: removeSpy }) as ReturnType<
            typeof AppState.addEventListener
          >
      );

    const { unmount } = await renderHook(() => useNairobiToday());
    await act(async () => {
      unmount();
    });

    expect(removeSpy).toHaveBeenCalledTimes(1);
    // Advancing timers after unmount must not throw or update state.
    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });
  });
});
