# Phase 3 — Synchronization Engine: Reconciliation & Readiness Audit

**Status:** Audit complete — awaiting product-owner decisions before implementation spec.
**Baseline inspected:** `main` @ `645a33e` (post-merge of due-time + KES-estimate work). Working tree clean; no open Phase 3 PRs.
**Depends on:** Phase 1 + Phase 2 code-complete (device acceptance verification still outstanding — does not block spec work).
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 3 · vision: `PHASE_3_SYNC_VISION.md`

---

## 1. Evidence-backed implementation inventory

### Already implemented (verified in code + tests)

| Area | Evidence |
|---|---|
| Outbox table | `sync_outbox` (migration 001): `id, entity_type, entity_id, operation, payload, client_timestamp, attempts, status, error, created_at, updated_at`; indexes on `(status, client_timestamp)` and `(entity_type, entity_id)` |
| Outbox repository | `src/database/repositories/syncOutboxRepository.ts` — `enqueue`, `getPending` (pending+failed, `attempts < 5`, ordered by `client_timestamp`), `updateStatus`, `removeCompleted`, `countPending`, `resetOrphanedInProgress` (5-minute stale-lease recovery) |
| Atomic local write + outbox | All five entity repositories (`taskRepository`, `transactionRepository`, `budgetRepository`, `savingsTargetRepository`, `savingsContributionRepository`) enqueue inside `withTransaction`; rollback proven by real-SQLite tests |
| Outbox event coverage | entity_types: `task`, `transaction`, `budget`, `savings_target`, `savings_contribution`; ops `CREATE\|UPDATE\|DELETE`; payloads are versioned envelopes (`{version:1, entity, <entity>}`) with full camelCase snapshots |
| Soft-delete sync semantics | `deleted_at` preserved in payloads; DELETE ops emitted; idempotent deletes do not duplicate events |
| Sync cursor table | `sync_cursor` exists (migration 001) — **nothing reads or writes it** |
| Sync UI state | `src/stores/syncStore.ts` — status/pendingCount/lastSyncedAt — **nothing calls it** |
| API client | `src/services/api/apiClient.ts` — axios instance, Bearer token from `secureStorage`, 15 s timeout, `ApiError` normalization (network/401/403/404/422/5xx) |
| API types (aspirational) | `apiTypes.ts` defines `SyncPushOperation`, `SyncPushPayload`, `SyncPushConflict`, `SyncPullResponse` — **shapes only, no callers** |
| Endpoint constants | `apiEndpoints.ts` lists `/sync/pull`, `/sync/push`, `/sync/status`, `/auth/*`, `/finance/*`, `/planner/*` — **no implementation calls them except auth login/register** |
| Auth | `authStore` + `secureStorage` (token/refresh/demo-mode persistence); login/register screens call `POST /auth/login` `/auth/register` — fail gracefully without backend |
| Config | `Config.apiUrl` (`EXPO_PUBLIC_API_URL`, default `http://10.0.2.2:8000/api/v1`), `enableOfflineSync` flag exists but is unused |

### Partially implemented

- **Outbox lifecycle** — statuses `pending | in_progress | failed | synced` exist, but no code ever transitions to `synced` or calls `removeCompleted`. `failed` retries cap at `attempts < 5`; nothing distinguishes retryable vs permanent failures, and exhausted items are stranded with no dead-letter surfacing.
- **Sync payload contract** — per-entity versioned payloads exist; no generic push-batch envelope (vision doc §5 already flags this).
- **Auth token lifecycle** — stored/attached, but no refresh flow, no 401→refresh→retry interceptor, no expiry handling (`/auth/refresh` constant exists, unused).
- **`synced` flag** — set `0` on every local mutation; nothing ever sets it back to `1`.

### Missing (required for Phase 3)

- Sync worker / push processor / pull processor.
- Cursor management and `sync_cursor` writers.
- Conflict resolution.
- Connectivity monitoring (`@react-native-community/netinfo` not installed).
- Background execution (`expo-task-manager` / `expo-background-fetch` not installed).
- Laravel API itself (separate repo — does not exist).
- Idempotency keys (`client_mutation_id` contract).
- Entity `version` columns locally.
- `user_id` / tenant scoping on local tables.
- Logout / account-switch data-ownership policy.

### Unverified

- The entire server contract — `apiTypes.ts` is client-side aspiration, not a verified contract. No Laravel endpoints, payloads, or error formats exist to inspect.

### Out of scope (per vision doc + roadmap)

AI assistant, habits engine, goals, recurring-task engine, real-time/WebSocket, notification sync, financial forecasting, all Phase 4+ features.

## 2. Synchronization contract — current state vs. required

| Contract area | Current state | Gap |
|---|---|---|
| Outbox lifecycle | `pending`→(nothing)→`synced`/removed; orphan recovery exists | No processor; `synced`/`removeCompleted` never invoked; no retryable-vs-permanent split |
| Idempotency | Outbox row `id` is a UUID — usable as `client_mutation_id`; payloads are full snapshots | No dedupe contract; no local `version` for optimistic concurrency |
| Conflict policy | Nothing exists | Entirely undefined — per-entity rules needed (see §6) |
| Incremental pull | `sync_cursor` table exists, unused; `SyncPullResponse{cursor, hasMore, entities}` type exists | No cursor semantics, no writer, no invalid-cursor recovery |
| Offline behavior | Strong — all reads/writes local; outbox writes atomic | Sync absence does not degrade local use (already true) |
| Security/tenancy | Bearer token attach + secure storage | No `user_id` locally; no server authz (server absent); no logout data-isolation policy; no token refresh |
| Scope boundary | Outbox covers tasks + 4 finance entity types | Vision doc listed only `tasks`+`transactions` server-side — see decision D2 |

## 3. Risks

1. **No entity versioning locally** — conflict detection needs a `version` column (new migration) or `updated_at` comparison (clock-skew-prone). Vision doc recommends `version`.
2. **Outbox replay safety** — `getPending` re-reads `failed` items while `attempts < 5`; after 5 failures items are stranded forever with no dead-letter state or user surfacing.
3. **Same-entity ordering** — outbox ordered by `client_timestamp`; rapid successive mutations on one entity rely on enqueue order. `rowid` ordering would be strictly safer.
4. **Tenant isolation on device** — single-user local DB today; a second account on the same device would mix data unless scoped or wiped on account switch.
5. **Payload drift** — outbox snapshots embed full entities; server must tolerate additive fields (versioned envelope helps).

## 4. Proposed Phase 3 increments (dependency-ordered)

| # | Increment | Depends on | Notes |
|---|---|---|---|
| 3.1 | Backend scaffold + sync API contract — Laravel app, `users/devices` + entity tables with `user_id`+`version`, `POST /sync/push`, `GET /sync/pull`, Sanctum auth | Repo-location decision | Blocks everything |
| 3.2 | Auth hardening (mobile) — token refresh interceptor, 401 handling, logout policy | 3.1 | Mobile-only |
| 3.3 | Outbox processor (push) — drain `getPending`, in_progress→synced/failed transitions, dead-letter after N attempts, `client_mutation_id` = outbox id | 3.1, 3.2 | Core deliverable |
| 3.4 | Incremental pull — cursor storage in `sync_cursor`, tombstone application, invalid-cursor recovery | 3.1 | Needs server cursor contract |
| 3.5 | Conflict handling — version check per entity, resolution rules per §6 | 3.3 | Policy-dependent |
| 3.6 | Multi-device + recovery — foreground triggers (AppState resume, post-mutation debounce), optional background fetch, restart recovery | 3.3–3.5 | `expo-task-manager` likely needed |
| 3.7 | Security/reliability testing — tenancy isolation, expiry, offline matrix | all | |

## 5. Verification plan

**Runnable now:** `npm run typecheck`, `npm run lint`, `npm test` — green at `645a33e`.

**Requires Laravel API + credentials (cannot verify — mark not verified):** push/pull round-trip, idempotent replay, cursor pagination, conflict outcomes, token expiry, cross-user isolation.

**Required test scenarios** (to be authored in 3.3–3.7):

- Offline mutation followed by successful synchronization.
- Duplicate submission and idempotent replay.
- App termination during sync and recovery on restart.
- Retryable vs permanent API failures.
- Expired authentication.
- Concurrent edits and edit-vs-delete conflicts.
- Incremental pull across multiple pages.
- Invalid/stale cursor recovery.
- User/account isolation.
- Financial record integrity and currency separation.
- Tombstone propagation and deletion recovery.

## 6. Decisions requiring product-owner approval

| # | Decision | Recommended default | Rationale |
|---|---|---|---|
| D1 | Laravel backend location | Separate repo | Keeps mobile repo deployable-independent; cleaner API versioning |
| D2 | Finance entities in sync scope | Sync all five outbox entity types (task, transaction, budget, savings_target, savings_contribution) | Outbox already emits them; excluding orphans local data. Vision doc listed only tasks+transactions — **flagged deviation** |
| D3 | Conflict policy per entity | Version-based optimistic concurrency: tasks → last-write-wins with server echo; transactions/budgets/savings → server rejects stale-version writes, client resolves via UI | Never silent LWW on money (vision §6) |
| D4 | Financial edit semantics | Keep in-place edit + version conflict | Simpler; reversal/void model is a larger later-phase decision |
| D5 | Local `version` column | Add `version INTEGER NOT NULL DEFAULT 1` to synced entity tables (migration 009+) | Required for conflict detection; backfill = 1 |
| D6 | Auth scheme | Laravel Sanctum personal-access tokens | Standard for first-party mobile; simpler than Passport |
| D7 | Multi-account on one device | Single active account; define logout data policy (wipe vs. keep) | Prevents cross-account data mixing |
| D8 | Background sync | Foreground triggers only for 3.6 (AppState resume + post-mutation debounce); defer `expo-task-manager` | Platform restrictions make background best-effort anyway |

## 7. Documentation discrepancies found

- `PHASE_3_SYNC_VISION.md` gate says "Phase 1 + Phase 2 complete" — code is merged but formal closure awaits device acceptance (recorded in Phase 1/2 closure reports). Not a blocker for spec work; status wording should be corrected when phases formally close.
- `apiTypes.ts` sync shapes are unverified aspirations — treat as draft, not contract.
- `PHASE_3_SYNC_VISION.md` §4 lists only `tasks`/`transactions` server tables — conflicts with the five entity types the outbox already emits (decision D2).
- Roadmap Phase 3 has no spec file — this document is the audit input for `PHASE_3_SYNC_ENGINE.md` once decisions land.

## 8. Conclusion

**READY FOR PHASE 3 SPECIFICATION — NOT READY FOR IMPLEMENTATION.**

The local foundation (atomic outbox, versioned payloads, API client, auth storage) is solid and well-tested. The server contract, conflict policy, cursor semantics, and auth-refresh behavior are all undefined, and no Laravel backend exists. Implementation can begin only after decisions D1–D8 are made and increment 3.1 (backend scaffold + API contract) is approved.
