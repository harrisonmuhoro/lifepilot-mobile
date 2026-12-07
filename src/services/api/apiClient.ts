/* eslint-disable import/no-named-as-default-member */
import axios, {
  AxiosInstance,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from 'axios';
import { Config } from '../../constants/config';
import { secureStorage } from '../storage/secureStorage';
import { handleApiError } from './apiErrors';
import { logger } from '../../utils/logger';
import { useAuthStore } from '../../stores/authStore';
import { ApiEndpoints } from './apiEndpoints';

const TAG = 'ApiClient';

/** Endpoints that must never trigger a refresh-retry loop. */
const AUTH_ROUTE_SUFFIXES = [
  ApiEndpoints.auth.login,
  ApiEndpoints.auth.register,
  ApiEndpoints.auth.refresh,
];

interface RetriableConfig extends AxiosRequestConfig {
  _retried?: boolean;
}

/**
 * Dedicated client for the refresh call itself — it must not carry the
 * request/response interceptors (no bearer token, no retry recursion).
 */
const refreshClient = axios.create({
  baseURL: Config.apiUrl,
  timeout: Config.apiTimeout,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
});

/**
 * Single-flight refresh (spec §4 / D6): concurrent 401s share one
 * rotation. On success the new token pair replaces the stored one; on
 * failure the session is dead — tokens are cleared, local data is NOT
 * touched (D7: pending outbox ops survive re-auth).
 */
let refreshPromise: Promise<string | null> | null = null;

const refreshAccessToken = (): Promise<string | null> => {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const refreshToken = await secureStorage.getRefreshToken();
        if (!refreshToken) {
          return null;
        }
        const deviceId = await secureStorage.getDeviceId();
        const response = await refreshClient.post<{
          access_token: string;
          refresh_token: string;
        }>(ApiEndpoints.auth.refresh, {
          refresh_token: refreshToken,
          device_id: deviceId,
        });
        const { access_token, refresh_token } = response.data;
        await secureStorage.setAuthToken(access_token);
        await secureStorage.setRefreshToken(refresh_token);
        useAuthStore.setState({ token: access_token });
        logger.info(TAG, 'Access token refreshed');
        return access_token;
      } catch (error) {
        logger.warn(TAG, 'Token refresh failed — session expired', error);
        await secureStorage.clearAuthTokens();
        useAuthStore.setState({
          user: null,
          token: null,
          isAuthenticated: false,
          isDemoMode: false,
          isLoading: false,
        });
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
};

/**
 * Creates and configures the centralized Axios client for LifePilot.
 */
export const createApiClient = (): AxiosInstance => {
  const instance = axios.create({
    baseURL: Config.apiUrl,
    timeout: Config.apiTimeout,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });

  // Request interceptor: attach bearer token from SecureStore
  instance.interceptors.request.use(
    async (config: InternalAxiosRequestConfig) => {
      try {
        const token = await secureStorage.getAuthToken();
        if (token && config.headers) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      } catch (error) {
        logger.warn(TAG, 'Failed to retrieve auth token for request', error);
      }

      logger.debug(
        TAG,
        `Outgoing Request: [${config.method?.toUpperCase()}] ${config.baseURL}${config.url}`
      );
      return config;
    },
    (error) => {
      logger.error(TAG, 'Request configuration error', error);
      return Promise.reject(handleApiError(error));
    }
  );

  // Response interceptor: 401 → single refresh + retry (spec §4), then
  // normalize all errors into ApiError.
  instance.interceptors.response.use(
    (response) => {
      logger.debug(
        TAG,
        `Response [${response.status}] for ${response.config.url}`
      );
      return response;
    },
    async (error) => {
      const status: number | undefined = error.response?.status;
      const url: string = error.config?.url ?? '';
      const isAuthRoute = AUTH_ROUTE_SUFFIXES.some((p) => url.includes(p));

      if (
        status === 401 &&
        !isAuthRoute &&
        error.config &&
        !(error.config as RetriableConfig)._retried
      ) {
        const isDemo = await secureStorage.isDemoMode().catch(() => false);
        if (!isDemo) {
          (error.config as RetriableConfig)._retried = true;
          const token = await refreshAccessToken();
          if (token) {
            error.config.headers = {
              ...error.config.headers,
              Authorization: `Bearer ${token}`,
            };
            return instance.request(error.config);
          }
        }
      }

      const apiError = handleApiError(error);
      logger.warn(TAG, `API Error [${apiError.status}]: ${apiError.message}`);
      return Promise.reject(apiError);
    }
  );

  return instance;
};

export const apiClient = createApiClient();
