import * as SecureStore from 'expo-secure-store';
import { logger } from '../../utils/logger';
import { generateUUID } from '../../utils/uuid';

const TAG = 'SecureStorage';

export const StorageKeys = {
  AUTH_TOKEN: 'lifepilot_auth_token',
  REFRESH_TOKEN: 'lifepilot_refresh_token',
  USER_DATA: 'lifepilot_user_data',
  DEMO_MODE: 'lifepilot_demo_mode',
  DEVICE_ID: 'lifepilot_device_id',
  ACCOUNT_ID: 'lifepilot_account_id',
} as const;

export type StorageKey = (typeof StorageKeys)[keyof typeof StorageKeys];

export class SecureStorageService {
  private isAvailableCache: boolean | null = null;

  async isAvailable(): Promise<boolean> {
    if (this.isAvailableCache !== null) {
      return this.isAvailableCache;
    }
    try {
      this.isAvailableCache = await SecureStore.isAvailableAsync();
      return this.isAvailableCache;
    } catch {
      this.isAvailableCache = false;
      return false;
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    try {
      const available = await this.isAvailable();
      if (!available) {
        const msg = `SecureStore is not available on this device/platform. Unable to store secure key: ${key}`;
        logger.error(TAG, msg);
        throw new Error(msg);
      }
      await SecureStore.setItemAsync(key, value, {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
      });
    } catch (error) {
      logger.error(TAG, `Failed to store key: ${key}`, error);
      throw error;
    }
  }

  async getItem(key: string): Promise<string | null> {
    try {
      const available = await this.isAvailable();
      if (!available) {
        return null;
      }
      return await SecureStore.getItemAsync(key);
    } catch (error) {
      logger.error(TAG, `Failed to retrieve key: ${key}`, error);
      return null;
    }
  }

  async removeItem(key: string): Promise<void> {
    try {
      const available = await this.isAvailable();
      if (!available) {
        const msg = `SecureStore is not available on this device/platform. Unable to remove key: ${key}`;
        logger.warn(TAG, msg);
        throw new Error(msg);
      }
      await SecureStore.deleteItemAsync(key);
    } catch (error) {
      logger.error(TAG, `Failed to remove key: ${key}`, error);
      throw error;
    }
  }

  async getAuthToken(): Promise<string | null> {
    return this.getItem(StorageKeys.AUTH_TOKEN);
  }

  async setAuthToken(token: string): Promise<void> {
    return this.setItem(StorageKeys.AUTH_TOKEN, token);
  }

  async getRefreshToken(): Promise<string | null> {
    return this.getItem(StorageKeys.REFRESH_TOKEN);
  }

  async setRefreshToken(token: string): Promise<void> {
    return this.setItem(StorageKeys.REFRESH_TOKEN, token);
  }

  async isDemoMode(): Promise<boolean> {
    const val = await this.getItem(StorageKeys.DEMO_MODE);
    return val === 'true';
  }

  async setDemoMode(isDemo: boolean): Promise<void> {
    if (isDemo) {
      await this.setItem(StorageKeys.DEMO_MODE, 'true');
    } else {
      await this.removeItem(StorageKeys.DEMO_MODE);
    }
  }

  /**
   * Stable per-install device identifier sent with auth/refresh requests
   * (spec §4). Generated once and persisted.
   */
  async getDeviceId(): Promise<string> {
    const existing = await this.getItem(StorageKeys.DEVICE_ID);
    if (existing) {
      return existing;
    }
    const id = generateUUID();
    await this.setItem(StorageKeys.DEVICE_ID, id);
    return id;
  }

  /** Server user id of the account that owns the local dataset (D7). */
  async getAccountId(): Promise<string | null> {
    return this.getItem(StorageKeys.ACCOUNT_ID);
  }

  async setAccountId(accountId: string): Promise<void> {
    return this.setItem(StorageKeys.ACCOUNT_ID, accountId);
  }

  async clearAccountId(): Promise<void> {
    return this.removeItem(StorageKeys.ACCOUNT_ID);
  }

  async clearAuthTokens(): Promise<void> {
    await Promise.all([
      this.removeItem(StorageKeys.AUTH_TOKEN),
      this.removeItem(StorageKeys.REFRESH_TOKEN),
      this.removeItem(StorageKeys.USER_DATA),
      this.removeItem(StorageKeys.DEMO_MODE),
    ]);
  }
}

export const secureStorage = new SecureStorageService();
