import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { todayInNairobi } from '../utils/dates';

/** How often to re-check the Nairobi calendar date while mounted. */
const DATE_CHECK_INTERVAL_MS = 60_000;

/**
 * Returns today's YYYY-MM-DD date in Africa/Nairobi as reactive state.
 *
 * A plain `todayInNairobi()` call only refreshes when the component happens
 * to re-render for another reason — an app left open across Nairobi midnight
 * would keep showing yesterday's labels. This hook re-checks on an interval
 * and whenever the app returns to the foreground, so date-dependent UI stays
 * correct without requiring a remount.
 */
export const useNairobiToday = (): string => {
  const [today, setToday] = useState(() => todayInNairobi());

  useEffect(() => {
    const check = () => {
      const current = todayInNairobi();
      setToday((prev) => (prev === current ? prev : current));
    };

    const interval = setInterval(check, DATE_CHECK_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  return today;
};
