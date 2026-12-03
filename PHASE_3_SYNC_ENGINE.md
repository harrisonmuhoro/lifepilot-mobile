# Phase 3 — Synchronization Engine: Reconciliation & Readiness Audit

**Status:** Audit complete — awaiting product-owner decisions before implementation spec.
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

| #   | Increment                                                                                                                                                       | Depends on             | Notes                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------- |
| 3.1 | Backend scaffold + sync API contract — Laravel app, `users/devices` + entity tables with `user_id`+`version`, `POST /sync/push`, `GET /sync/pull`, Sanctum auth | Repo-location decision | Blocks everything                 |
| 3.2 | Auth hardening (mobile) — token refresh interceptor, 401 handling, logout policy                                                                                | 3.1                    | Mobile-only                       |
| 3.3 | Outbox processor (push) — drain `getPending`, in_progress→synced/failed transitions, dead-letter after N attempts, `client_mutation_id` = outbox id             | 3.1, 3.2               | Core deliverable                  |
| 3.4 | Incremental pull — cursor storage in `sync_cursor`, tombstone application, invalid-cursor recovery                                                              | 3.1                    | Needs server cursor contract      |
| 3.5 | Conflict handling — version check per entity, resolution rules per §6                                                                                           | 3.3                    | Policy-dependent                  |
| 3.6 | Multi-device + recovery — foreground triggers (AppState resume, post-mutation debounce), optional background fetch, restart recovery                            | 3.3–3.5                | `expo-task-manager` likely needed |
| 3.7 | Security/reliability testing — tenancy isolation, expiry, offline matrix                                                                                        | all                    |                                   |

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

Each decision below states the question, the recommended default, and the precise rule the spec will encode. Nothing here is implemented until approved.

### D1 — Laravel backend location

- **Question:** Where does the Laravel API live?
- **Options:** (a) new dedicated repo (e.g. `lifepilot-api`), (b) subdirectory/monorepo in `lifepilot-mobile`.
- **Recommended default:** (a) separate repo — keeps the mobile repo deployable-independent and lets API versioning evolve separately.
- **Blocking note:** increment 3.1 is not actionable until a repo name/location is confirmed. Required input: the target repo URL or confirmation to create `lifepilot-api`.

### D2 — Sync scope: finance entity types

- **Question:** The vision doc's server model lists only `tasks` + `transactions`, but the outbox already emits events for five entity types: `task`, `transaction`, `budget`, `savings_target`, `savings_contribution`. Approve the expansion explicitly?
- **Recommended default:** **Yes — sync all five.** Backend schema gets five entity tables (+ `sync_cursors`, `devices`). Excluding budget/savings would orphan local data users can already create.
- **Consequence if declined:** outbox writes for the excluded types must be suppressed or marked permanently unsyncable — extra work and silent data divergence.

### D3 — Task conflict policy (needs precise tie-break)

- **Question:** Tasks are editable on multiple devices. What happens when two devices edit the same task, or one edits while another deletes it?
- **Proposed rule set (recommended default):**
  1. Every synced entity carries a monotonically increasing `version` (local migration D5; server increments on every accepted write).
  2. Push ops carry `{entity, version, payload}`. Server accepts an op only if `client.version == server.version`; otherwise returns `409` + the current server record.
  3. **Tie-break:** version comparison only — never wall-clock `updated_at` (clock skew across devices makes timestamps unreliable). If versions are equal, the write is a no-op (idempotent replay).
  4. **Task edit-vs-edit:** server keeps the higher-version state; the losing client's op is acknowledged-as-superseded (not retried); the winning record reaches the loser via incremental pull and overwrites local state.
  5. **Task edit-vs-delete:** tombstone wins. If either side deleted the entity, the entity stays deleted; a pending local edit on a remotely-deleted entity is dropped with a surfaced notice.
  6. **Client behavior on superseded op:** apply the server record locally, bump local `version`, clear the outbox item as `synced` with a `superseded` marker — never retry, never resurrect.
- **Explicitly rejected:** silent last-write-wins by timestamp; silent merge of field-level changes (tasks have few fields; whole-record LWW by version is sufficient and predictable).

### D4 — Financial edit semantics and conflict behavior

- **Question:** Transactions are edited in place today. Confirm this stays, and define conflict/delete behavior while preserving financial integrity rules.
- **Preserved integrity rules (non-negotiable, already enforced locally and must hold post-sync):** integer minor units only; per-currency isolation — never sum currencies; currency `NULL` = unknown, preserved not coerced; soft-delete only; savings contribution lifecycle (no contributions to completed/archived targets); budget overspend is display-only, never blocking.
- **Proposed rule set (recommended default):**
  1. Same version-check push contract as D3.
  2. **Edit-vs-edit on money records:** server rejects the stale-version write with `409` + current server record. **No silent LWW on financial data.** The client surfaces a conflict state ("changed on another device") and requires explicit user choice: _keep my version_ (re-push with fresh version — an edit, not a blind overwrite) or _use server version_ (discard local pending op, adopt server record).
  3. **Edit-vs-delete:** tombstone wins. A pending local edit or contribution on a remotely-deleted entity is rejected and dropped with a notice — local code already forbids mutating deleted rows, so this is consistent.
  4. **Delete semantics:** deletes are tombstones (soft-delete payloads already carry `deleted_at`); a remote delete propagates as `deleted_at` locally — never a hard delete of synced rows.
  5. **Reversal/void model:** explicitly deferred — in-place edit remains the model; an audit/event-sourced ledger is a later-phase decision, not Phase 3.
- **Open sub-question for approval:** whether _contributions_ (append-only by nature) should ever be editable post-sync — recommendation: contributions are create/delete only; no UPDATE op for `savings_contribution` after first sync.

### D5 — Local `version` column

- **Question:** Add `version INTEGER NOT NULL DEFAULT 1` to synced entity tables?
- **Recommended default:** Yes — migration 009+, backfill existing rows to `1`; server starts all synced entities at `1` and increments per accepted write. Required for D3/D4 conflict detection.

### D6 — Auth scheme

- **Recommended default:** Laravel Sanctum personal-access tokens (first-party mobile). Requires: token refresh endpoint, 401→refresh→retry interceptor, expiry handling, and a defined logout policy (see D7).

### D7 — Logout / account-switch data policy (must be explicit, not discretionary)

- **Question:** On logout or account switch, what happens to local domain data (tasks, transactions, budgets, savings) and pending outbox events?
- **Options:**
  - (a) **Wipe** — delete all domain rows + outbox + sync cursor for the departing account.
  - (b) **Isolated retain** — keep data under a `user_id` namespace for re-login.
  - (c) **Hybrid** — wipe synced data but retain pending outbox ops for later push (risks cross-account leakage).
- **Recommended default:** **(a) Wipe.** Rationale: the local schema has no `user_id` columns today, so safe retention (b) requires a tenancy migration across all entity tables — disproportionate for Phase 3. Wipe is simple, predictable, and prevents any cross-account data mixing. Pending unsynced changes are lost on logout — this must be surfaced in the logout confirmation UI ("unsynced changes will be lost"). Demo mode is unaffected (local-only, no account).
- **Blocking note:** this is a destructive policy — requires explicit approval; cannot be left to implementation discretion.

### D7a — Session/data boundary detail

- **Recommended default:** logout also clears `secureStorage` tokens, `sync_cursor`, and resets `syncStore`; re-login starts with empty local tables + full pull resync. No data from account A may be visible to account B at any point.

### D8 — Background sync

- **Recommended default:** Foreground triggers only for 3.6 — sync on app launch, AppState resume, connectivity restore, and debounced post-mutation. Defer `expo-task-manager`/`expo-background-fetch`; platform background execution is unreliable anyway and foreground coverage satisfies the offline-first model.

## 7. Documentation discrepancies found

- `PHASE_3_SYNC_VISION.md` gate says "Phase 1 + Phase 2 complete" — code is merged but formal closure awaits device acceptance (recorded in Phase 1/2 closure reports). Not a blocker for spec work; status wording should be corrected when phases formally close.
- `apiTypes.ts` sync shapes are unverified aspirations — treat as draft, not contract.
- `PHASE_3_SYNC_VISION.md` §4 lists only `tasks`/`transactions` server tables — conflicts with the five entity types the outbox already emits (decision D2).
- Roadmap Phase 3 has no spec file — this document is the audit input for `PHASE_3_SYNC_ENGINE.md` once decisions land.

## 8. Conclusion

**READY FOR PHASE 3 SPECIFICATION — NOT READY FOR IMPLEMENTATION.**

The local foundation (atomic outbox, versioned payloads, API client, auth storage) is solid and well-tested. The server contract, conflict policy, cursor semantics, and auth-refresh behavior are all undefined, and no Laravel backend exists. Implementation can begin only after decisions D1–D8 are made and increment 3.1 (backend scaffold + API contract) is approved.
