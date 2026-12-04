# Phase 3 — Synchronization Engine: Reconciliation & Readiness Audit

**Status:** Audit complete — decisions D1–D8 approved with amendments (§6); implementation spec at `PHASE_3_SYNC_SPEC.md`; API repo plan at `PHASE_3_API_REPO_PLAN.md`.
**Baseline inspected:** `main` @ `645a33e` (post-merge of due-time + KES-estimate work). Working tree clean; no open Phase 3 PRs.
**Depends on:** Phase 1 + Phase 2 code-complete (device acceptance verification still outstanding — does not block spec work).
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 3 · vision: `PHASE_3_SYNC_VISION.md`

---

## 1. Evidence-backed implementation inventory

### Already implemented (verified in code + tests)

| Area                        | Evidence                                                                                                                                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbox table                | `sync_outbox` (migration 001): `id, entity_type, entity_id, operation, payload, client_timestamp, attempts, status, error, created_at, updated_at`; indexes on `(status, client_timestamp)` and `(entity_type, entity_id)`                                  |
| Outbox repository           | `src/database/repositories/syncOutboxRepository.ts` — `enqueue`, `getPending` (pending+failed, `attempts < 5`, ordered by `client_timestamp`), `updateStatus`, `removeCompleted`, `countPending`, `resetOrphanedInProgress` (5-minute stale-lease recovery) |
| Atomic local write + outbox | All five entity repositories (`taskRepository`, `transactionRepository`, `budgetRepository`, `savingsTargetRepository`, `savingsContributionRepository`) enqueue inside `withTransaction`; rollback proven by real-SQLite tests                             |
| Outbox event coverage       | entity_types: `task`, `transaction`, `budget`, `savings_target`, `savings_contribution`; ops `CREATE\|UPDATE\|DELETE`; payloads are versioned envelopes (`{version:1, entity, <entity>}`) with full camelCase snapshots                                     |
| Soft-delete sync semantics  | `deleted_at` preserved in payloads; DELETE ops emitted; idempotent deletes do not duplicate events                                                                                                                                                          |
| Sync cursor table           | `sync_cursor` exists (migration 001) — **nothing reads or writes it**                                                                                                                                                                                       |
| Sync UI state               | `src/stores/syncStore.ts` — status/pendingCount/lastSyncedAt — **nothing calls it**                                                                                                                                                                         |
| API client                  | `src/services/api/apiClient.ts` — axios instance, Bearer token from `secureStorage`, 15 s timeout, `ApiError` normalization (network/401/403/404/422/5xx)                                                                                                   |
| API types (aspirational)    | `apiTypes.ts` defines `SyncPushOperation`, `SyncPushPayload`, `SyncPushConflict`, `SyncPullResponse` — **shapes only, no callers**                                                                                                                          |
| Endpoint constants          | `apiEndpoints.ts` lists `/sync/pull`, `/sync/push`, `/sync/status`, `/auth/*`, `/finance/*`, `/planner/*` — **no implementation calls them except auth login/register**                                                                                     |
| Auth                        | `authStore` + `secureStorage` (token/refresh/demo-mode persistence); login/register screens call `POST /auth/login` `/auth/register` — fail gracefully without backend                                                                                      |
| Config                      | `Config.apiUrl` (`EXPO_PUBLIC_API_URL`, default `http://10.0.2.2:8000/api/v1`), `enableOfflineSync` flag exists but is unused                                                                                                                               |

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

| Contract area    | Current state                                                                                 | Gap                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Outbox lifecycle | `pending`→(nothing)→`synced`/removed; orphan recovery exists                                  | No processor; `synced`/`removeCompleted` never invoked; no retryable-vs-permanent split                  |
| Idempotency      | Outbox row `id` is a UUID — usable as `client_mutation_id`; payloads are full snapshots       | No dedupe contract; no local `version` for optimistic concurrency                                        |
| Conflict policy  | Nothing exists                                                                                | Entirely undefined — per-entity rules needed (see §6)                                                    |
| Incremental pull | `sync_cursor` table exists, unused; `SyncPullResponse{cursor, hasMore, entities}` type exists | No cursor semantics, no writer, no invalid-cursor recovery                                               |
| Offline behavior | Strong — all reads/writes local; outbox writes atomic                                         | Sync absence does not degrade local use (already true)                                                   |
| Security/tenancy | Bearer token attach + secure storage                                                          | No `user_id` locally; no server authz (server absent); no logout data-isolation policy; no token refresh |
| Scope boundary   | Outbox covers tasks + 4 finance entity types                                                  | Vision doc listed only `tasks`+`transactions` server-side — see decision D2                              |

## 3. Risks

1. **No entity versioning locally** — conflict detection needs a `version` column (new migration) or `updated_at` comparison (clock-skew-prone). Vision doc recommends `version`.
2. **Outbox replay safety** — `getPending` re-reads `failed` items while `attempts < 5`; after 5 failures items are stranded forever with no dead-letter state or user surfacing.
3. **Same-entity ordering** — outbox ordered by `client_timestamp`; rapid successive mutations on one entity rely on enqueue order. `rowid` ordering would be strictly safer.
4. **Tenant isolation on device** — single-user local DB today; a second account on the same device would mix data unless scoped or wiped on account switch.
5. **Payload drift** — outbox snapshots embed full entities; server must tolerate additive fields (versioned envelope helps).

## 4. Proposed Phase 3 increments (dependency-ordered)

| #   | Increment                                                                                                                                                                                                                                              | Depends on  | Notes                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ---------------------------- |
| 3.1 | Backend scaffold + sync API contract — Laravel app in new `lifepilot-api` repo, `users/devices` + `tasks`/`transactions` tables with server-controlled `revision`, `POST /sync/push`, `GET /sync/pull`, token auth (expiry/rotation/revocation per D6) | D1 approved | Blocks everything            |
| 3.2 | Auth hardening (mobile) — token lifecycle per D6, 401→renew→retry interceptor, logout confirmation + wipe per D7                                                                                                                                       | 3.1         | Mobile-only                  |
| 3.3 | Outbox processor (push) — drain `getPending` for `task`/`transaction` only (budget/savings events deferred per D2), in_progress→synced/failed transitions, dead-letter after N attempts, `client_mutation_id` = outbox id                              | 3.1, 3.2    | Core deliverable             |
| 3.4 | Incremental pull — cursor storage in `sync_cursor`, tombstone application, invalid-cursor recovery                                                                                                                                                     | 3.1         | Needs server cursor contract |
| 3.5 | Conflict handling — server-controlled revisions, atomic stale-write checks, explicit financial conflict UI per D3/D4                                                                                                                                   | 3.3         | Policy-dependent             |
| 3.6 | Multi-device + recovery — foreground triggers only per D8 (AppState resume, post-mutation debounce), restart recovery                                                                                                                                  | 3.3–3.5     | No background fetch          |
| 3.7 | Security/reliability testing — tenancy isolation, expiry, offline matrix                                                                                                                                                                               | all         |                              |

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

## 6. Decisions — APPROVED with amendments (product owner, this session)

The product owner approved D2–D8 with the following amendments. D1 (backend location) is approved — the `lifepilot-api` repo now exists (private remote created 2026-12-04; see `PHASE_3_API_REPO_PLAN.md`).

### D1 — Laravel backend location — APPROVED

Separate repo `lifepilot-api` (new). Mobile repo stays deployable-independent.

### D2 — Sync scope — APPROVED WITH AMENDMENT

**Phase 3 syncs tasks and transactions only.** Budget envelopes, savings targets, and savings contributions are **deferred** — their outbox events remain local-only and must not be pushed in Phase 3 (they will be marked unsyncable/deferred in the outbox processor). Server schema covers `tasks` + `transactions` only (+ `sync_cursors`, `devices`, `users`).

### D3 — Task conflict policy — APPROVED WITH AMENDMENT

No ambiguous client/server version tie-breaks. The spec must define, before implementation:

- **Server-controlled revisions** — the server owns the authoritative `revision` counter per entity; clients never invent or guess revisions.
- **Atomic stale-write checks** — the server validates the client's expected revision inside the same DB transaction as the write (no check-then-write race).
- **Stable idempotency key** — every push operation carries a unique `client_mutation_id` (the outbox row id); the server dedupes on it so retries cannot double-apply.
- Edit-vs-edit: stale revision → `409` + current server record; loser op acknowledged-as-superseded, never retried; winner reaches the loser via pull.
- Edit-vs-delete: tombstone wins; pending local edit on a remotely-deleted task is dropped with a surfaced notice.
- Client on superseded op: apply server record, update local revision, clear outbox item — never resurrect.

### D4 — Financial edit semantics — APPROVED WITH AMENDMENT

- In-place edit retained; **explicit financial conflict resolution; no silent last-write-wins** — stale-revision writes get `409` + server record, and the user must choose (keep mine → re-push with fresh expected revision; use server's → discard local op).
- Integrity rules preserved: integer minor units; per-currency isolation; `NULL` currency = unknown; soft-delete only.
- Edit-vs-delete: tombstone wins.
- Reversal/void model deferred to a later phase.
- **Sub-question resolved by scope cut:** contributions are out of Phase 3 scope entirely (see D2); the read-only-after-sync rule is revisited when savings sync is added.

### D5 — Local `version`/revision column — APPROVED WITH AMENDMENT

Migration adds a revision column to `tasks` and `transactions` only (not budgets/savings — deferred scope). Backfill = 1; server revisions start at 1 and increment per accepted write. The client sends its last-known server revision as the expected revision for stale-write checks.

### D6 — Auth scheme — APPROVED WITH AMENDMENT

Token-based auth approved, but the spec must define **explicitly**:

- Token expiry (TTL).
- Renewal/rotation behavior — Sanctum does **not** provide refresh-token semantics by default; either implement refresh tokens as first-class server+client artifacts or define re-login-on-expiry. Do not assume either works without specifying.
- Revocation (logout, password change, admin revoke).
- 401 handling on mobile: single retry after renewal, then forced re-auth — never silent data loss.

### D7 — Logout / account-switch data policy — APPROVED WITH AMENDMENT

**No silent wipe.** Logout must:

1. Detect pending (unsynced) outbox items and synced-data presence.
2. Show an explicit confirmation dialog stating exactly what will happen — including "N unsynced changes will be lost" when the outbox is non-empty.
3. Only after explicit user confirmation, wipe domain rows + outbox + `sync_cursor` + tokens + `syncStore` state for the departing account.
4. Re-login starts with empty local tables + full pull resync; account B never sees account A data.

Demo mode is unaffected (local-only, no account).

### D8 — Background sync — APPROVED

Foreground-only: sync on app launch, AppState resume, connectivity restore, and debounced post-mutation. `expo-task-manager`/background fetch deferred to a later phase.

## 7. Documentation discrepancies found

- `PHASE_3_SYNC_VISION.md` gate says "Phase 1 + Phase 2 complete" — code is merged but formal closure awaits device acceptance (recorded in Phase 1/2 closure reports). Not a blocker for spec work; status wording should be corrected when phases formally close.
- `apiTypes.ts` sync shapes are unverified aspirations — treat as draft, not contract.
- `PHASE_3_SYNC_VISION.md` §4 lists only `tasks`/`transactions` server tables — conflicts with the five entity types the outbox already emits (decision D2).
- Roadmap Phase 3 spec now exists — `PHASE_3_SYNC_SPEC.md` (supersedes this audit as the implementation contract).

## 8. Conclusion

**READY FOR PHASE 3 IMPLEMENTATION — decisions D1–D8 approved with amendments (§6).**

The `lifepilot-api` repo exists at `D:\wamp64\www\lifepilot\lifepilot-api` with remote `https://github.com/harrisonmuhoro/lifepilot-api` (private, created 2026-12-04). Phase 3 work is committed on `feature/phase-3-sync` in both repos — mobile PR #15 and API PR #1 are open as **separate review gates** (see `PHASE_3_API_REPO_PLAN.md`). Implementations are verified by the §13 test plan in the spec — awaiting PR review and on-device checks, not awaiting design.
