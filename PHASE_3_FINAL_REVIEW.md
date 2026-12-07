# Phase 3 — Final Review, Gap Closure Audit

**Date:** 2026-12-07
**Scope:** Mobile PR [#15](https://github.com/harrisonmuhoro/lifepilot-mobile/pull/15) (`9a667fc`) and API PR [#1](https://github.com/harrisonmuhoro/lifepilot-api/pull/1) (reported head `99dbf61`, private repo).
**Contract:** `PHASE_3_SYNC_SPEC.md` (approved decisions D1–D8). Phase 3 scope = tasks + transactions only; budgets/savings/contributions remain local-only.

> **Evidence note:** the local `lifepilot-mobile` checkout was a stale pre-Phase-3 snapshot, so all mobile verification below was performed against a clean extraction of the exact PR-head commit `9a667fc`. The local `lifepilot-api` checkout has no git metadata, no `vendor/`, and no PHP/Composer toolchain — the API audit is of that local snapshot only and **could not be verified against the real PR head**.

---

## 1. PR / repository state

| | Mobile PR #15 | API PR #1 |
|---|---|---|
| Status | Open, mergeable (`clean`), head `9a667fc` → `main` | Open (per prior check); could not re-verify — repo is private |
| Checks | Build & Validate **success**, Devin Review **success**, CodeRabbit skipped — all on `9a667fc` | Unverified |
| Reviews / threads | None | Unverified |
| Local copy | Stale pre-Phase-3 snapshot (no `.git`, no sync code) | Has Phase 3 code but **no `tests/Feature/SyncApiTest.php`**; cannot confirm it matches head `99dbf61` |

## 2. Mobile audit (PR head `9a667fc`)

Verified by reading the implementation **and** running the suite — consistent with D1–D8:

- **Outbox ordering / idempotency:** `getPendingPushOps` selects only `task`/`transaction`, `ORDER BY rowid`; `client_mutation_id` = outbox UUID; `expected_revision` chained per entity group (CREATE→1, then +1).
- **Pull:** seq-ordered apply, revision guard, pending-outbox entity guard, cursor persisted in `sync_cursor`, `cursor_invalid` 409 → wipe synced rows (pending ops preserved) → re-snapshot.
- **Conflicts:** never auto-resolved; `sync_conflicts` rows; `keep_mine` re-enqueues with fresh revision, `use_server` applies server record, `not_found` tombstones. Explicit UI on the profile tab.
- **D2 deferred scope:** budget/savings outbox rows never pushed, never dead-lettered, counted separately (`localOnlyCount`) and included in loss warnings.
- **D6 auth:** single-flight refresh rotation, 401→refresh→retry-once interceptor, auth routes excluded, refresh failure clears tokens but not local data.
- **D7 logout / account switch:** warning states exact syncable vs local-only counts; cancel preserves; confirm → server logout + `wipeLocalAccountData` + store logout. `login()` throws `AccountSwitchConfirmationRequired` instead of silently wiping; inspection failure defaults to requiring confirmation.
- **D8 triggers:** launch, AppState resume, NetInfo, debounced post-mutation; single-flight; no background fetch.

**Minor observations (non-blocking):** NetInfo listener fires on any connected-state change (harmless — debounced + single-flight); demo-mode mutations still enqueue outbox rows that could merge into a same-account re-login (edge case).

## 3. API audit — local snapshot only (unverified against PR head)

### Confirmed defects

1. **HIGH — Pull never goes incremental; cursor/pagination/resync path is dead code in production.**
   `SyncController::pull` returns `'cursor' => '0'` for the snapshot branch. The mobile client stores `response.cursor` verbatim, so its cursor stays `'0'` forever → **every sync is a full unpaginated snapshot** (`snapshot()` ignores `limit`, `has_more` always `false`). Incremental pull, `has_more` paging, and `cursor_invalid` recovery are unreachable; the mobile >500-change test exercises a path the server never triggers; large accounts get unbounded responses.
   Evidence: `app/Http/Controllers/SyncController.php:47-54`, `app/Services/SyncService.php:201-220`; mobile `src/services/sync/syncEngine.ts:483-484`.
   Fix direction: return the `sync_events` high-water mark as the snapshot cursor, captured consistently with the snapshot read (first read inside a `DB::transaction`, ideally a locking read on the max row).

2. **MEDIUM — Idempotency record is not atomic with the entity write (spec §2 violation).**
   `SyncService::processOperation` checks `SyncOperation` before `DB::transaction` and inserts it after commit. A crash in the window → replay returns conflict instead of `duplicate`; concurrent duplicate pushes can double-apply or 500 the batch.
   Fix direction: check + insert `SyncOperation` inside the entity-write transaction; catch the PK race and return the stored result.

3. **MEDIUM-LOW — Refresh-token reuse detection is dead code.**
   `AuthController::refresh` rejects revoked tokens before the reuse check, so the "reuse revokes whole family" branch is unreachable. Reuse still returns 401, but the spec'd family revocation never runs.

### Lower-severity observations

- No rate limiting on `/auth/*` or `/sync/*` routes.
- `expected_revision` `min:1` validation 422s the **whole batch** for one malformed op → client retries forever.
- CREATE trusts client-sent `created_at`/`updated_at`/`deleted_at`.
- Cross-user entity access returns `not_found` (not spec's `forbidden`) — arguably better privacy-wise; confirm intent.

### Verified correct

Per-op DB transactions; `lockForUpdate` stale-revision check inside the write tx; `user_id` scoping on all entity/event queries; revision+1 semantics; tombstones via `deleted_at`; pull `limit+1`/`has_more`; cursor-ahead→409; refresh rotation; logout revocation; Sanctum 15-min access TTL.

### Unverified claims

`tests/Feature/SyncApiTest.php` (claimed 12 tests) is **absent from the local snapshot**; `php artisan test` could not be run (no Composer/vendor). Cross-user isolation, duplicate ops, competing writes, refresh reuse, and cursor recovery remain unverified until the real PR head is inspected.

## 4. Pagination / logout test-gap discrepancy — resolved

**The spec §13 strike-throughs are accurate; PR #15's Notes section is stale.** Verified on the exact PR head:

- **>500 pagination:** `tests/services/sync/syncEngine.test.ts` — "paginates pull changes beyond the 500-per-page server limit": real SQLite DB, 520 changes across 2 mocked pages; asserts `pull` called twice with `limit=500`, cursor chaining, all 520 applied, final revision 521, cursor `521`. Meaningful mechanism coverage (single entity). **Caveat:** unreachable against the current API per finding 3.1.
- **Logout dialog:** `tests/components/profileLogout.test.tsx` renders the real `ProfileScreen`, presses Sign Out, asserts `Alert.alert` with the warning; cancel → no wipe/logout; confirm → wipe + `POST /auth/logout` + store logout; empty state → no dialog. `localData.test.ts` verifies warning text distinguishes syncable vs local-only; `authStore.test.ts` (8 tests) covers the account-switch gate.
- **Verification run:** `npx tsc --noEmit` clean; `npx jest` → **556/556 passed, 35 suites** on `9a667fc` (better-sqlite3 native build unavailable → suite's `node:sqlite` fallback; still real SQLite).

**Suggested PR-body Notes wording:**

> Known test gaps: ~~>500-change pagination, logout-dialog automation~~ — both covered (`syncEngine.test.ts` pagination test; `profileLogout.test.tsx` + `localData.test.ts` + `authStore.test.ts`). **Remaining:** on-device two-client E2E; API-side snapshot-cursor fix must land before incremental pull/pagination is exercised in production.

## 5. Verification commands & results

| Command | Result |
|---|---|
| `npx tsc --noEmit` (PR head `9a667fc`) | Clean |
| `npx jest --watchAll=false` | 556/556 pass, 35 suites |
| `php artisan test` | **Not run** — no Composer/vendor/PHP toolchain |
| CI on `9a667fc` | Build & Validate success |

## 6. Device acceptance — NOT executed

Two installs/clean profiles, same test account; second account for isolation. Results table to be completed manually:

| # | Test | Result |
|---|---|---|
| 1 | Task create/update A→B | ☐ |
| 2 | Transaction create/update B→A | ☐ |
| 3 | Concurrent offline edits → explicit conflict, none lost | ☐ |
| 4 | Delete propagates as tombstone | ☐ |
| 5 | Retry/lost response → no double-apply | ☐ |
| 6 | >500 changes paginate, none skipped/duplicated | ☐ — will exercise snapshot path until API fix lands |
| 7 | Token expiry → refresh, pending ops preserved | ☐ |
| 8 | Logout/account-switch warnings accurate; cancel preserves | ☐ |
| 9 | Cross-user isolation | ☐ |
| 10 | Budgets/savings never uploaded | ☐ |

## 7. Decision: BLOCKED

- **Mobile PR #15:** code and tests verified — ready pending the API gate and device acceptance.
- **API PR #1:** blocked on (a) verifying the real PR head contains `SyncApiTest.php` with passing tests, and (b) fixing the snapshot-cursor defect — without it, incremental sync, pagination, cursor recovery, and acceptance tests #3/#6/#9 cannot genuinely pass.
- Next step requires GitHub authentication for the private `lifepilot-api` repo, or authorization to patch the local API copy for manual commit.
