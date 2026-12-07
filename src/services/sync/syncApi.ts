import { apiClient } from '../api/apiClient';
import { ApiEndpoints } from '../api/apiEndpoints';
import type {
  SyncPullResponse,
  SyncPushOperation,
  SyncPushResponse,
} from '../api/apiTypes';

/**
 * Thin typed wrappers over the Phase 3 sync endpoints
 * (PHASE_3_SYNC_SPEC.md §1.2, §3.2). All calls go through apiClient so
 * bearer attachment and the 401→refresh→retry interceptor apply.
 */
export const syncApi = {
  push: async (operations: SyncPushOperation[]): Promise<SyncPushResponse> => {
    const response = await apiClient.post<SyncPushResponse>(
      ApiEndpoints.sync.push,
      { operations }
    );
    return response.data;
  },

  pull: async (cursor: string, limit = 500): Promise<SyncPullResponse> => {
    const response = await apiClient.get<SyncPullResponse>(
      ApiEndpoints.sync.pull,
      { params: { cursor, limit } }
    );
    return response.data;
  },
};

export type SyncApi = typeof syncApi;
