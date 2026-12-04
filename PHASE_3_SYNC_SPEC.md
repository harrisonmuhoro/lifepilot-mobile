# Phase 3 — Synchronization Engine: Implementation Spec

**Status:** Implementation-ready draft — resolves the three pre-coding requirements from the Phase 3 readiness audit (`PHASE_3_SYNC_ENGINE.md` §6–§8) under the approved D1–D8 amendments. First-pass implementations are committed on `feature/phase-3-sync` in both repos — mobile PR #15, API PR #1 (separate review gates); this spec is the contract they are verified against.
**Backend repo:** `D:\wamp64\www\lifepilot\lifepilot-api` (Laravel 13 + Sanctum, MySQL dev / sqlite tests) — remote: private `https://github.com/harrisonmuhoro/lifepilot-api` (created 2026-12-04). Setup details: `PHASE_3_API_REPO_PLAN.md`.
**Scope:** tasks + transactions only. Budgets, savings targets, and savings contributions remain local-only (outbox events for them are never pushed in Phase 3).

---

## 1. Concurrency contract

### 1.1 Revisions

- Every synced entity (`tasks`, `transactions`) has a server-controlled `revision` integer, starting at `1` on create and incremented by exactly 1 per accepted mutating operation (create→1, each update/delete→+1).
- The client stores the last server-issued `revision` locally (new `revision` column; backfill = 1, corrected on first pull).
- Clients never invent revisions. The client sends `expected_revision` = the revision it last observed from the server.

### 1.2 Push request

`POST /api/v1/sync/push` — Sanctum-authenticated, JSON:

```json
{
  "operations": [
    {
      "client_mutation_id": "uuid-of-outbox-row",
      "entity_type": "task | transaction",
      "entity_id": "uuid",
      "operation": "CREATE | UPDATE | DELETE",
      "expected_revision": 3,
      "client_timestamp": "ISO-8601",
      "payload": { "version": 1, "entity": "task", "task": {} }
    }
  ]
}
```

`expected_revision` is null/omitted for CREATE.

### 1.3 Per-operation semantics (each op in its own DB transaction)

| Case                                                        | Server behavior                                   | Result status                        |
| ----------------------------------------------------------- | ------------------------------------------------- | ------------------------------------ |
| `client_mutation_id` already recorded                       | Return stored result; **no re-apply**             | `duplicate`                          |
| `CREATE`, entity_id absent                                  | Insert with `revision=1`, write sync event        | `applied`                            |
| `CREATE`, entity_id exists, same user                       | Return current record                             | `conflict` (reason `already_exists`) |
| `UPDATE`/`DELETE`, entity absent                            | —                                                 | `conflict` (reason `not_found`)      |
| `UPDATE`/`DELETE`, `expected_revision` ≠ current `revision` | No write; return current server record + revision | `conflict` (reason `stale_revision`) |
| `UPDATE`/`DELETE`, `expected_revision` = current            | Apply, `revision+1`, write sync event             | `applied`                            |
| Entity belongs to another user                              | Never reveal existence                            | `conflict` (reason `forbidden`)      |

- Validation failure → `rejected` with field errors.
- Ops are applied in the order received; the client must send outbox order by `rowid` (not `client_timestamp`).
- Partial success is normal: one result per op; HTTP `200` unless the batch is malformed (`422`) or auth fails (`401`).

### 1.4 Push response

```json
{
  "results": [
    {
      "client_mutation_id": "uuid",
      "status": "applied | duplicate | conflict | rejected",
      "entity": {},
      "conflict": { "reason": "stale_revision", "server_record": {} },
      "errors": {}
    }
  ],
  "server_time": "ISO-8601"
}
```

### 1.5 Client behavior on results

- `applied`/`duplicate` → mark outbox row `synced`, store returned `revision` on the local row.
- `conflict`/`stale_revision` → **no auto-resolve**. Surface to user (explicit keep-mine/use-server's choice per D4). Keep-mine → re-enqueue with fresh `expected_revision`; use-server's → overwrite local row, drop the op.
- `conflict`/`not_found` on UPDATE/DELETE → remotely deleted; tombstone wins (D3): drop pending op, apply tombstone on next pull.
- `rejected` → mark outbox `failed` with error; dead-letter after max attempts, surfaced in sync UI.

## 2. Idempotency

- `client_mutation_id` = the `sync_outbox.id` UUID already generated locally. Stable across retries because the outbox row persists until `synced`.
- Server table `sync_operations`: `(client_mutation_id UUID PK, user_id, entity_type, entity_id, operation, result JSON, created_at)`.
- Within the entity-write transaction the idempotency record is checked first; on hit, the stored result is returned. This makes push replay-safe across app restarts and mid-batch crashes.
- Delete idempotency: deleting an already-tombstoned entity returns `applied`, not an error.

## 3. Pull contract

### 3.1 Change log

Server maintains `sync_events`: `(id BIGINT AUTO_INCREMENT PK, user_id, entity_type, entity_id, revision, operation, payload JSON, created_at)` — written in the same transaction as every accepted push mutation. `id` is the cursor; strictly increasing, per-user ordering guaranteed by `(user_id, id)` reads. Gaps from other users' events are fine.

### 3.2 Request / response

`GET /api/v1/sync/pull?cursor=<seq>&limit=500`

- `cursor=0` or `snapshot=true` → full snapshot of all entities incl. tombstones.
- Otherwise incremental `sync_events` page.

```json
{
  "cursor": "1234",
  "has_more": true,
  "changes": [
    {
      "seq": 1235,
      "entity_type": "task",
      "entity_id": "...",
      "revision": 2,
      "operation": "UPDATE",
      "entity": {}
    }
  ],
  "server_time": "ISO-8601"
}
```

- Client applies changes in `seq` order: upsert local row + set `revision`; `deleted_at != null` → soft-delete locally. Last applied `seq` stored in `sync_cursor`.
- **Invalid cursor:** cursor ahead of server high-water mark → `409 { "code": "cursor_invalid" }`; client wipes synced domain rows + cursors and re-pulls. Pending outbox ops are preserved.

## 4. Auth & token lifecycle (D6)

Sanctum personal access tokens, explicitly defined:

- **Access token:** `POST /auth/login` / `/auth/register` return `{ access_token, refresh_token, user }`. Access TTL = **15 minutes**.
- **Refresh token:** `refresh_tokens` table (sha256 hash, `user_id`, `device_id`, `expires_at` = 30 days, `revoked_at`, `replaced_by`). `POST /auth/refresh` rotates: old token revoked, new pair issued. Reuse of a rotated token revokes the whole family.
- **Revocation:** `POST /auth/logout` revokes the access token + presented refresh token.
- **Mobile 401 handling:** one refresh+retry; if refresh fails → re-auth screen. Pending outbox ops are never discarded by auth failure (§5).
- Demo mode remains local-only; no tokens involved.

## 5. Data-loss policy (D7 extended)

Hard rules — no code path may silently discard pending outbox ops:

| Trigger                        | Behavior                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Logout                         | Pending outbox items → confirmation dialog "N unsynced changes will be lost"; only on confirm wipe domain rows + outbox + cursors + tokens. |
| Token expiry / refresh failure | Outbox untouched; re-auth; sync resumes on login.                                                                                           |
| Account switch                 | Same as logout — never mix users' local data. Server scopes by `user_id` from token, never payload.                                         |
| App kill mid-sync              | `in_progress` rows recovered by 5-min stale-lease reset; idempotent re-push is safe.                                                        |
| Conflict discard               | Only the specific op dropped, only after explicit user choice.                                                                              |

## 6. Server schema (MySQL) — implemented

- `users`, `personal_access_tokens` (Sanctum).
- `refresh_tokens` — id, user_id, device_id, token_hash, expires_at, revoked_at, replaced_by.
- `tasks` — UUID id PK, user_id FK, title, description, status, priority, due_date, due_time, completed_at, `revision`, timestamps, `deleted_at`.
- `transactions` — UUID id PK, user_id FK, `amount_minor` bigint, type, category, description, date, `currency` char(3) nullable, `revision`, timestamps, `deleted_at`.
- `sync_operations` — `client_mutation_id` UUID PK, user_id, entity_type, entity_id, operation, result JSON.
- `sync_events` — id auto-inc PK, user_id, entity_type, entity_id, revision, operation, payload JSON.

All entity queries scoped `WHERE user_id = ?` from the authenticated token.

## 7. Mobile-side work implied (increments 3.3–3.6)

1. Migration: add `revision` to local `tasks`/`transactions`; drain outbox by `rowid`.
2. Push processor: batch `getPending` (task/transaction only), apply results per §1.5, dead-letter after 5 attempts.
3. Pull processor: cursor in `sync_cursor`, apply changes, tombstones, invalid-cursor recovery.
4. Auth: refresh interceptor, logout confirmation per §5.
5. Conflict UI per §1.5.
6. Triggers: app launch, AppState resume, connectivity restore (netinfo), debounced post-mutation. No background fetch.

## 8. Verification checklist

- [x] Push replay (same `client_mutation_id` twice) → `duplicate`, single apply — verified live.
- [x] Stale `expected_revision` → `conflict` + current record; no write — verified live.
- [x] Correct `expected_revision` → `applied`, revision+1 — verified live.
- [x] Pull snapshot (`cursor=0`) + incremental — verified live.
- [x] Refresh rotation; old refresh reuse → 401 — verified live.
- [x] Concurrent pushes on same entity → exactly one wins — `SyncApiTest::test_concurrent_updates_on_same_revision_only_one_wins`.
- [x] Edit-vs-delete → tombstone wins — `syncEngine.test.ts` "tombstones the local row when the server reports not_found".
- [ ] Pull pagination >500 changes; invalid cursor → full resync preserving outbox — invalid cursor verified on both sides (`cursor_invalid` → 409, client resync); `has_more` paging verified, but not at >500-change scale.
- [ ] Logout with pending ops → warning; confirm wipes; cancel preserves — implemented in `app/(tabs)/profile.tsx` per §5; no automated test yet.
- [x] Cross-user isolation — `SyncApiTest::test_cross_user_entity_is_never_revealed`.

---

## 9. Repository boundaries & scope enforcement (D1, D2)

- **Mobile repo** (`lifepilot-mobile`) owns all local persistence, the outbox, the sync engine, conflict UI, and auth-token handling. It is independently deployable and fully functional with sync disabled (`Config.enableOfflineSync`).
- **API repo** (`lifepilot-api`, separate Laravel app — see `PHASE_3_API_REPO_PLAN.md`) owns server state, revisions, idempotency records, the change log, and token lifecycle. The only contract between the repos is the HTTP API in §1–§4; there is no shared schema package in Phase 3.
- **Out-of-scope entities (D2):** `SyncOutboxRepository.getPendingPushOps` selects only `entity_type IN ('task','transaction')`. Budget, savings-target, and savings-contribution outbox rows remain `pending` locally — they are **never transmitted, never dead-lettered, and never silently discarded**. They still count toward `countUnsynced()` so the D7 logout warning covers them. When their phase arrives, the entity type is added to the whitelist and the server schema together.
- Deferred rows keep `pending` indefinitely; if outbox growth becomes a concern, a dedicated `deferred` status can be added without changing the push contract.
- **UI distinction (no schema change):** `countSyncablePending()` drives the "waiting to sync" badge; `countDeferredPending()` drives a separate "local-only" label; `countUnsynced()` (all non-terminal rows) is used only for data-loss warnings so deferred rows are always included in what logout/account-switch would destroy.

## 10. Foreground sync orchestration (D8)

Triggers, all gated by `isAuthenticated && !isDemoMode && Config.enableOfflineSync`:

| Trigger               | Mechanism                                                 |
| --------------------- | --------------------------------------------------------- |
| App launch            | `useAppInit` fires `syncNow()` once `isReady`             |
| App resume            | `AppState` `'active'` transition → `syncNow()`            |
| Connectivity restored | `NetInfo` `isConnected` rising edge → `scheduleSync(500)` |
| Post-mutation         | stores call `scheduleSync(2000)` (debounced)              |

- Single-flight: `SyncEngine.running` prevents concurrent runs.
- Per-run caps: ≤10 push batches × 500 ops, ≤100 pull pages × 500 changes; remainder continues next trigger.
- No `expo-task-manager`, no background fetch — deferred unless a concrete requirement emerges.

## 11. Retry, permanent failure, and user-visible behavior

| Condition                    | Server/client behavior                                                                                          | User-visible result                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Network loss, 5xx, 422 batch | Ops stay `pending`; retried on next trigger. Replay-safe via `client_mutation_id`.                              | `syncStore` status `error`: "Offline — changes queued, will retry" |
| 401 after refresh fails      | Fatal `auth`; outbox untouched; re-auth screen.                                                                 | "Session expired — sign in again to sync"                          |
| `rejected` (validation)      | `failed`, `attempts++`; dead-letter (`markDeadLetter`, attempts=5) when local entity is gone or payload corrupt | Dead-lettered ops surfaced in sync UI                              |
| `conflict` (any reason)      | Outbox row cleared; `sync_conflicts` row created; **no auto-resolve**                                           | Explicit keep-mine / use-server's choice                           |
| `cursor_invalid` (409)       | Synced domain rows wiped except entities with pending outbox work; cursors cleared; full re-pull                | Transparent resync                                                 |

## 12. Migration & rollback considerations

**Mobile**

- Migration `009_sync_engine_phase3` adds `revision` to `tasks`/`transactions` (backfill 1; new local rows insert 0 = "no server record") and creates `sync_conflicts`. `down()` drops both — rolling back removes conflict history but never touches domain rows or the outbox.
- Code rollback while server data exists: client simply stops syncing; local rows and pending outbox ops are preserved.
- Schema version gate: repositories already write `revision`; older app versions ignore the column harmlessly.

**API**

- `2026_12_03_120000_create_sync_tables` creates `tasks`, `transactions`, `sync_operations`, `sync_events`, `refresh_tokens`. `migrate:fresh`/rollback is destructive — acceptable only pre-production; production rollback requires a backup + forward-fix policy (documented in the API repo plan).

## 13. Test plan — security, tenancy, reliability

**API (`php artisan test`, sqlite :memory:)** — `tests/Feature/SyncApiTest.php` (12 tests, all passing):

- Push: create→revision 1; replay→`duplicate` no re-apply; stale `expected_revision`→conflict no write; correct revision→+1; concurrent same-revision updates→exactly one winner; missing entity→`not_found`; cross-user→`forbidden` without existence leak.
- Pull: snapshot→high-water cursor→incremental; cursor ahead→409.
- Auth: refresh rotation; rotated-token reuse→family revocation.

**Mobile (`jest`)** — `tests/services/sync/syncEngine.test.ts` (14 tests, all passing): demo-mode skip; push revision chaining; stale conflict recording; pull apply + cursor persistence; revision guard; pending-outbox pull protection; 401 fatal; dead-letter; `keep_mine`/`use_server` resolution; tombstone; cursor-invalid resync; `has_more` paging.

**Known gaps (acceptance-blocking before release, not before spec approval):**

- ~~Pull pagination >500 changes~~ — covered: `syncEngine.test.ts` "paginates pull changes beyond the 500-per-page server limit" (520 changes across 2 pages).
- ~~Logout warning dialog automation~~ — covered: `tests/components/profileLogout.test.tsx` (cancel preserves, confirm wipes, empty-state skips dialog) + `localData.test.ts` warning text.
- No on-device E2E (two installs, same account) — requires manual/device verification.
- No load/soak test on outbox drain with thousands of pending ops.

## 14. Acceptance criteria

Phase 3 is complete when **all** of the following hold:

1. Two devices on one account converge: creates/updates/deletes on either appear on the other without manual intervention, foreground-only.
2. Offline edits queue in the outbox and push on reconnect; replays never duplicate (verified by `client_mutation_id` dedupe).
3. Concurrent edits to one entity produce exactly one winner; the loser gets an explicit conflict — never silent last-write-wins (tasks AND transactions).
4. Remote deletes propagate as tombstones; locally-pending edits on remotely-deleted entities resolve explicitly.
5. Logout/account-switch never exposes account A data to account B; unsynced changes are never silently discarded.
6. Expired/revoked tokens trigger refresh→retry→re-auth without data loss.
7. Budgets/savings/contributions remain local-only and are never sent to the Phase 3 API.
8. All §13 tests pass; the three known gaps are either tested or explicitly waived by the product owner.

## 15. Implementation increments (dependency-ordered)

| #   | Increment                                                                                                                                                                | Depends on            | Status                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------------- |
| 3.1 | `lifepilot-api` scaffold: Laravel 13 + Sanctum, users/refresh_tokens/tasks/transactions/sync_operations/sync_events, `POST /auth/*`, `POST /sync/push`, `GET /sync/pull` | D1–D6 spec (this doc) | Implemented — API PR #1 open (`lifepilot-api`)       |
| 3.2 | Mobile auth hardening: refresh interceptor, 401→retry→re-auth, logout confirmation + wipe, account-switch detection                                                      | 3.1                   | Implemented — mobile PR #15 open                     |
| 3.3 | Push processor: outbox drain (task/transaction only), result application, dead-letter                                                                                    | 3.1, 3.2              | Implemented — mobile PR #15 open                     |
| 3.4 | Pull processor: cursor, change application, tombstones, invalid-cursor resync                                                                                            | 3.3                   | Implemented — mobile PR #15 open                     |
| 3.5 | Conflict handling: `sync_conflicts` records + explicit resolution UI                                                                                                     | 3.3, 3.4              | Engine + store + profile-tab UI — mobile PR #15 open |
| 3.6 | Multi-device triggers & recovery: launch/resume/connectivity/debounced mutation sync                                                                                     | 3.3–3.5               | Implemented — mobile PR #15 open                     |

## 16. Unresolved decisions (product-owner input required)

1. ~~**API repo remote**~~ — resolved: private repo `https://github.com/harrisonmuhoro/lifepilot-api` created 2026-12-04; Phase 3 work on `feature/phase-3-sync`, PR #1 open (separate review gate from mobile PR #15).
2. **Token TTLs** — spec proposes access 15 min / refresh 30 days rotating with family revocation; confirm or adjust.
3. **Deferred-type outbox status** — keep deferred entities as `pending` forever (§9) or introduce an explicit `deferred` status now.
4. **Conflict UI placement/copy** — conflicts currently surface on the profile tab; confirm that's the intended UX surface.
5. **Savings contributions post-sync edit policy** — explicitly deferred; must be decided in the phase that adds savings sync (recorded under D4).
6. **Production deployment target** for `lifepilot-api` (hosting, MySQL provisioning, HTTPS) — needed before any non-local sync.
