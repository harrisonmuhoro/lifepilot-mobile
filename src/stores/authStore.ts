import { create } from 'zustand';
import { secureStorage } from '../services/storage/secureStorage';
import { UserProfile } from '../services/api/apiTypes';
import {
  wipeLocalAccountData,
  getLocalDataSummary,
  type LocalDataSummary,
} from '../services/sync/localData';
import { useSyncStore } from './syncStore';
import { useConflictStore } from './conflictStore';
import { logger } from '../utils/logger';

const TAG = 'AuthStore';

/**
 * Thrown by login() when the incoming account differs from the account
 * that owns the local dataset AND local data exists. The caller must
 * show the D7 warning and retry with `confirmAccountSwitch: true` —
 * login never wipes unsynced data silently.
 */
export class AccountSwitchConfirmationRequired extends Error {
  constructor(public readonly summary: LocalDataSummary | null) {
    super('Account switch requires explicit user confirmation');
    this.name = 'AccountSwitchConfirmationRequired';
  }
}

export interface LoginOptions {
  /** Set only after the user confirmed the D7 data-loss warning. */
  confirmAccountSwitch?: boolean;
}

interface AuthState {
  user: UserProfile | null;
  token: string | null;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  isLoading: boolean;
  login: (
    token: string,
    user: UserProfile,
    refreshToken?: string,
    options?: LoginOptions
  ) => Promise<void>;
  enterDemoMode: () => Promise<void>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
  updateUser: (user: Partial<UserProfile>) => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  isAuthenticated: false,
  isDemoMode: false,
  isLoading: true,

  login: async (
    token: string,
    user: UserProfile,
    refreshToken?: string,
    options?: LoginOptions
  ) => {
    try {
      // Account switch (D7): a different server user id means the local
      // dataset belongs to someone else — never mix accounts and never
      // wipe without explicit confirmation. When local data exists the
      // caller must retry with confirmAccountSwitch after showing the
      // warning; when nothing exists locally there is nothing to lose.
      const previousAccountId = await secureStorage.getAccountId();
      const newAccountId = user.id;
      if (previousAccountId && previousAccountId !== newAccountId) {
        let summary: LocalDataSummary | null = null;
        let inspectionFailed = false;
        try {
          summary = await getLocalDataSummary();
        } catch (err) {
          inspectionFailed = true;
          logger.warn(TAG, 'Could not inspect local data before login', err);
        }
        const hasLocalData =
          inspectionFailed ||
          (summary !== null &&
            (summary.domainRows > 0 || summary.unsyncedTotal > 0));

        if (hasLocalData && !options?.confirmAccountSwitch) {
          throw new AccountSwitchConfirmationRequired(summary);
        }
        if (hasLocalData) {
          logger.warn(
            TAG,
            'Account switch confirmed — wiping previous local data'
          );
          await wipeLocalAccountData();
        }
      }
      await secureStorage.setAccountId(newAccountId);

      await secureStorage.setDemoMode(false);
      await secureStorage.setAuthToken(token);
      if (refreshToken) {
        await secureStorage.setRefreshToken(refreshToken);
      }
      await secureStorage.setItem('lifepilot_user_data', JSON.stringify(user));

      set({
        token,
        user,
        isAuthenticated: true,
        isDemoMode: false,
        isLoading: false,
      });
      logger.info(TAG, `User logged in: ${user.email}`);
    } catch (error) {
      if (error instanceof AccountSwitchConfirmationRequired) {
        throw error;
      }
      logger.error(TAG, 'Failed to store credentials on login', error);
      throw error;
    }
  },

  enterDemoMode: async () => {
    try {
      const demoUser: UserProfile = {
        id: 'demo-user',
        name: 'Demo User',
        email: 'demo@lifepilot.local',
        currency: 'KES',
        timezone: 'UTC',
        createdAt: new Date().toISOString(),
      };
      await secureStorage.clearAuthTokens();
      await secureStorage.setDemoMode(true);
      await secureStorage.setItem(
        'lifepilot_user_data',
        JSON.stringify(demoUser)
      );

      set({
        token: 'demo-mode-token',
        user: demoUser,
        isAuthenticated: true,
        isDemoMode: true,
        isLoading: false,
      });
      logger.info(TAG, 'Entered offline demo / development mode');
    } catch (error) {
      logger.error(TAG, 'Failed to initialize demo mode', error);
      throw error;
    }
  },

  logout: async () => {
    try {
      await secureStorage.clearAuthTokens();
      // Sync/conflict UI state belongs to the departing session.
      useSyncStore.getState().setSyncStatus('idle');
      useSyncStore.getState().setPendingCount(0);
      useSyncStore.getState().setLocalOnlyCount(0);
      useConflictStore.getState().reset();
      set({
        user: null,
        token: null,
        isAuthenticated: false,
        isDemoMode: false,
        isLoading: false,
      });
      logger.info(TAG, 'User logged out and credentials cleared');
    } catch (error) {
      logger.error(TAG, 'Error during logout', error);
    }
  },

  restoreSession: async () => {
    try {
      const isDemo = await secureStorage.isDemoMode();
      const token = await secureStorage.getAuthToken();
      const userDataStr = await secureStorage.getItem('lifepilot_user_data');

      if (isDemo && userDataStr) {
        const user = JSON.parse(userDataStr) as UserProfile;
        set({
          token: 'demo-mode-token',
          user,
          isAuthenticated: true,
          isDemoMode: true,
          isLoading: false,
        });
        logger.info(TAG, 'Demo session restored');
      } else if (token && userDataStr) {
        const user = JSON.parse(userDataStr) as UserProfile;
        set({
          token,
          user,
          isAuthenticated: true,
          isDemoMode: false,
          isLoading: false,
        });
        logger.info(TAG, `Session restored for: ${user.email}`);
      } else {
        set({
          token: null,
          user: null,
          isAuthenticated: false,
          isDemoMode: false,
          isLoading: false,
        });
        logger.info(TAG, 'No active session found');
      }
    } catch (error) {
      logger.error(TAG, 'Failed to restore session', error);
      set({
        token: null,
        user: null,
        isAuthenticated: false,
        isDemoMode: false,
        isLoading: false,
      });
    }
  },

  updateUser: (partial: Partial<UserProfile>) => {
    const current = get().user;
    if (current) {
      const updated = { ...current, ...partial };
      set({ user: updated });
      secureStorage
        .setItem('lifepilot_user_data', JSON.stringify(updated))
        .catch((err) =>
          logger.warn(TAG, 'Failed to persist updated user', err)
        );
    }
  },
}));
