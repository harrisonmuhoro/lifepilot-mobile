import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as SplashScreen from 'expo-splash-screen';
import { useDatabase } from './useDatabase';
import { useAuthStore } from '../stores/authStore';
import { Config } from '../constants/config';
import { syncNow, scheduleSync } from '../services/sync/syncEngine';
import { logger } from '../utils/logger';

const TAG = 'useAppInit';

// Keep the splash screen visible while initializing app resources
SplashScreen.preventAutoHideAsync().catch(() => {
  /* ignore */
});

export interface AppInitResult {
  isReady: boolean;
  dbError: Error | null;
}

/** Foreground sync eligibility (D8): authed, non-demo, sync enabled. */
const canSync = (): boolean => {
  const auth = useAuthStore.getState();
  return auth.isAuthenticated && !auth.isDemoMode && Config.enableOfflineSync;
};

export const useAppInit = (): AppInitResult => {
  const [isReady, setIsReady] = useState(false);
  const { isInitialized, error: dbError } = useDatabase();
  const restoreSession = useAuthStore((state) => state.restoreSession);

  useEffect(() => {
    const initialize = async () => {
      try {
        logger.info(TAG, 'Initializing app resources...');
        await restoreSession();

        if (isInitialized || dbError) {
          setIsReady(true);
          await SplashScreen.hideAsync();
          logger.info(TAG, 'App initialization complete, splash screen hidden');
        }
      } catch (err) {
        logger.error(TAG, 'Error during app initialization', err);
        setIsReady(true);
        await SplashScreen.hideAsync().catch(() => {});
      }
    };

    initialize();
  }, [isInitialized, dbError, restoreSession]);

  // Phase 3 sync triggers — foreground only (D8): app launch, AppState
  // resume, connectivity restore. Post-mutation debounces come from the
  // stores via scheduleSync(). No background fetch.
  useEffect(() => {
    if (!isReady || !canSync()) {
      return;
    }

    // App launch sync.
    void syncNow().catch((err) => logger.warn(TAG, 'Launch sync failed', err));

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && canSync()) {
        void syncNow().catch((err) =>
          logger.warn(TAG, 'Resume sync failed', err)
        );
      }
    });

    const netInfoUnsub = NetInfo.addEventListener((state) => {
      if (state.isConnected && canSync()) {
        scheduleSync(500);
      }
    });

    return () => {
      appStateSub.remove();
      netInfoUnsub();
    };
  }, [isReady]);

  return {
    isReady,
    dbError,
  };
};
