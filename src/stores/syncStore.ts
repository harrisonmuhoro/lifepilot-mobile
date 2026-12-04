import { create } from 'zustand';

export type SyncStatusState = 'idle' | 'syncing' | 'error' | 'success';

interface SyncState {
  status: SyncStatusState;
  pendingCount: number;
  /** Deferred local-only outbox rows (budget/savings) — never synced in Phase 3. */
  localOnlyCount: number;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  setSyncStatus: (
    status: SyncStatusState,
    errorMessage?: string | null
  ) => void;
  setPendingCount: (count: number) => void;
  setLocalOnlyCount: (count: number) => void;
  setLastSyncedAt: (timestamp: string) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  status: 'idle',
  pendingCount: 0,
  localOnlyCount: 0,
  lastSyncedAt: null,
  errorMessage: null,

  setSyncStatus: (status, errorMessage = null) => set({ status, errorMessage }),

  setPendingCount: (pendingCount) => set({ pendingCount }),

  setLocalOnlyCount: (localOnlyCount) => set({ localOnlyCount }),

  setLastSyncedAt: (lastSyncedAt) =>
    set({ lastSyncedAt, status: 'success', errorMessage: null }),
}));
