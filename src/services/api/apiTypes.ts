export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  meta?: PaginationMeta;
}

export interface PaginationMeta {
  currentPage: number;
  lastPage: number;
  perPage: number;
  total: number;
}

export interface ApiErrorResponse {
  message: string;
  errors?: Record<string, string[]>;
  code?: string;
}

/** Client-facing profile shape stored in SecureStore / authStore. */
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  currency: string;
  timezone: string;
  createdAt: string;
}

/** Raw user object returned by the Laravel auth endpoints. */
export interface AuthUserPayload {
  id: number;
  name: string;
  email: string;
  created_at: string | null;
}

/**
 * POST /auth/login|register|refresh response (lifepilot-api, spec §4).
 * Access token TTL is 15 minutes; refresh tokens rotate on every use.
 */
export interface AuthSessionResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  user: AuthUserPayload;
}

/** Maps the server user payload onto the client UserProfile shape. */
export const toUserProfile = (user: AuthUserPayload): UserProfile => ({
  id: String(user.id),
  name: user.name,
  email: user.email,
  // The API does not carry currency/timezone yet — the app is
  // Kenya-first, so these are the documented defaults, not user data.
  currency: 'KES',
  timezone: 'Africa/Nairobi',
  createdAt: user.created_at ?? new Date().toISOString(),
});

// ---------------------------------------------------------------------------
// Phase 3 sync contract — mirrors lifepilot-api SyncController/SyncService
// and PHASE_3_SYNC_SPEC.md §1–§3 exactly.
// ---------------------------------------------------------------------------

export type SyncEntityType = 'task' | 'transaction';
export type SyncOperationType = 'CREATE' | 'UPDATE' | 'DELETE';
export type SyncResultStatus =
  'applied' | 'duplicate' | 'conflict' | 'rejected';

export interface SyncPushOperation {
  /** The sync_outbox row id — stable across retries (idempotency key). */
  client_mutation_id: string;
  entity_type: SyncEntityType;
  entity_id: string;
  operation: SyncOperationType;
  /** Last server-issued revision observed locally; omitted for CREATE. */
  expected_revision?: number | null;
  client_timestamp: string;
  /** Versioned entity snapshot: {version:1, entity, task|transaction}. */
  payload: Record<string, unknown>;
}

export interface SyncPushResult {
  client_mutation_id: string | null;
  status: SyncResultStatus;
  /** Server-side entity snapshot (camelCase domain shape). */
  entity?: Record<string, unknown> | null;
  conflict?: {
    reason: string;
    server_record?: Record<string, unknown> | null;
  } | null;
  errors?: Record<string, string[]> | null;
}

export interface SyncPushResponse {
  results: SyncPushResult[];
  server_time: string;
}

export interface SyncPullChange {
  /** sync_events.id — null for snapshot (cursor=0) changes. */
  seq: number | null;
  entity_type: SyncEntityType;
  entity_id: string;
  revision: number;
  operation: string;
  /** camelCase entity snapshot incl. deletedAt for tombstones. */
  entity: Record<string, unknown>;
}

export interface SyncPullResponse {
  cursor: string;
  has_more: boolean;
  changes: SyncPullChange[];
  server_time: string;
}
