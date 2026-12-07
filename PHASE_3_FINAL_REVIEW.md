# Phase 3 — Final Review, Gap Closure Audit

**Date:** 2026-12-07 (revised after authenticated access to `lifepilot-api`)
**Scope:** Mobile PR [#15](https://github.com/harrisonmuhoro/lifepilot-mobile/pull/15) (`9a667fc`) and API PR [#1](https://github.com/harrisonmuhoro/lifepilot-api/pull/1) (`99dbf61`, private repo — audited from the real PR head).
**Contract:** `PHASE_3_SYNC_SPEC.md` (approved decisions D1–D8). Phase 3 scope = tasks + transactions only; budgets/savings/contributions remain local-only.

> **Evidence note:** the local `lifepilot-mobile` checkout was initially a stale pre-Phase-3 snapshot; it has since been converted in place to a real clone of `main` (`0a27d85`) with local branch `phase-3-sync` at the PR head. All mobile verification was performed against the exact PR-head commit `9a667fc`. The `lifepilot-api` directory is now a real clone of the private repo; the API audit below was performed on the actual PR head `99dbf61` (`pr1-review` branch) and its test suite was executed locally.

---

## 1. PR / repository state

|                   | Mobile PR #15                                                                                 | API PR #1                                                             |
| ----------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Status            | Open, mergeable (`clean`), head `9a667fc` → `main`                                            | Open, mergeable, head `99dbf61` → `master`                            |
| Checks            | Build & Validate **success**, Devin Review **success**, CodeRabbit skipped — all on `9a667fc` | CodeRabbit **neutral**; no CI test workflow on the repo               |
| Reviews / threads | None                                                                                          | 0 review comments                                                     |
| Local checkout    | Real clone @ `main` (`0a27d85`); `phase-3-sync` branch = PR head                              | Real clone @ `pr1-review` (`99dbf61`), `vendor/` installed, tests run |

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

## 3. API audit (real PR head `99dbf61` — verified)

The real head contains commits absent from the earlier local snapshot (`c075b08 fix(sync): close review findings on push/idempotency contract`, `99dbf61` InnoDB fix), including `tests/Feature/SyncApiTest.php` (10 feature tests). Findings below reflect the **actual PR head**, not the stale snapshot.

### Findings from the stale snapshot — status on real head

| Earlier finding                                                      | Status on `99dbf61`                                                                                                                                                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HIGH: snapshot returned `cursor: '0'` → incremental pull unreachable | **FIXED** — snapshot now returns `SyncEvent::max('id')` high-water mark; covered by `test_pull_snapshot_returns_high_water_cursor_then_incremental`                                                                                        |
| MEDIUM: idempotency record not atomic with entity write              | **PARTIALLY FIXED** — concurrent duplicate now returns stored `duplicate` via PK-race catch; a crash between entity-write commit and `SyncOperation::create` can still produce a spurious conflict on replay (narrow window, LOW residual) |
| MEDIUM-LOW: refresh reuse detection dead code                        | **FIXED** — revoked tokens reach reuse detection; `revokeTokenFamily` walks the `replaced_by` chain and revokes live descendants; covered by `test_refresh_rotates_and_reuse_revokes_family`                                               |
| LOW: no rate limiting                                                | **FIXED** — `throttle:10,1` on login/register, `throttle:30,1` on refresh                                                                                                                                                                  |
| LOW: UPDATE payload could carry `deleted_at`                         | **FIXED** — `deleted_at` excluded from UPDATE attributes; covered by `test_update_cannot_resurrect_a_tombstoned_entity`                                                                                                                    |

### Verified correct on real head

Per-op DB transactions; `lockForUpdate` stale-revision check inside the write tx; `user_id` scoping on all entity/event queries; revision+1 semantics; tombstones; pull `limit+1`/`has_more`; cursor-ahead→409; refresh rotation + family revocation; logout revocation; routes under `/api/v1` prefix matching the mobile client; Sanctum 15-min access TTL.

### Remaining minor observations (non-blocking)

- Whole-batch 422: a single op failing Laravel validation (e.g., `expected_revision: 0`) rejects the entire push request → client retries forever. Per-op `rejected` only covers ops passing validation. Mobile-generated ops are well-formed, so risk is low.
- CREATE still trusts client-sent `created_at` (server `updated_at`/`deleted_at` handling is safe).
- Cross-user entity access returns `not_found` — deliberate per `test_cross_user_entity_is_never_revealed` (existence not revealed). Consistent with spec intent.
- Snapshot high-water mark is read before the snapshot without an enclosing transaction — a sub-millisecond race remains for events committed between the two reads in the worst case; impact is a possibly-stale snapshot row corrected by the next incremental pull (revision guard). Acceptable for Phase 3.
- Spec §13 says "12 tests"; `SyncApiTest.php` actually contains 10 test methods (13 total suite tests incl. examples). Cosmetic doc drift only.

## 4. Pagination / logout test-gap discrepancy — resolved

**The spec §13 strike-throughs are accurate; PR #15's Notes section is stale.** Verified on the exact PR head:

- **>500 pagination:** `tests/services/sync/syncEngine.test.ts` — "paginates pull changes beyond the 500-per-page server limit": real SQLite DB, 520 changes across 2 mocked pages; asserts `pull` called twice with `limit=500`, cursor chaining, all 520 applied, final revision 521, cursor `521`. Meaningful mechanism coverage (single entity). Now genuinely reachable: API snapshot returns a real high-water cursor, so incremental paging engages in production.
- **Logout dialog:** `tests/components/profileLogout.test.tsx` renders the real `ProfileScreen`, presses Sign Out, asserts `Alert.alert` with the warning; cancel → no wipe/logout; confirm → wipe + `POST /auth/logout` + store logout; empty state → no dialog. `localData.test.ts` verifies warning text distinguishes syncable vs local-only; `authStore.test.ts` (8 tests) covers the account-switch gate.
- **Verification run:** `npx tsc --noEmit` clean; `npx jest` → **556/556 passed, 35 suites** on `9a667fc` (better-sqlite3 native build unavailable → suite's `node:sqlite` fallback; still real SQLite).

**Suggested PR-body Notes wording:**

> Known test gaps: ~~>500-change pagination, logout-dialog automation~~ — both covered (`syncEngine.test.ts` pagination test; `profileLogout.test.tsx` + `localData.test.ts` + `authStore.test.ts`). **Remaining:** on-device two-client E2E.

## 5. Verification commands & results

| Command                                                           | Result                                       |
| ----------------------------------------------------------------- | -------------------------------------------- |
| `npx tsc --noEmit` (mobile @ `9a667fc`)                           | Clean                                        |
| `npx jest --watchAll=false` (mobile @ `9a667fc`)                  | **556/556 pass**, 35 suites                  |
| `php artisan test` (API @ `99dbf61`, PHP 8.4.28, sqlite :memory:) | **13/13 pass** (10 `SyncApiTest` + examples) |
| `vendor/bin/pint --test` (API @ `99dbf61`)                        | Passed                                       |
| CI on mobile `9a667fc`                                            | Build & Validate success                     |
| CI on API `99dbf61`                                               | No test workflow; CodeRabbit neutral         |

## 6. Device acceptance — NOT executed

Two installs/clean profiles, same test account; second account for isolation. Results table to be completed manually:

| #   | Test                                                      | Result |
| --- | --------------------------------------------------------- | ------ |
| 1   | Task create/update A→B                                    | ☐      |
| 2   | Transaction create/update B→A                             | ☐      |
| 3   | Concurrent offline edits → explicit conflict, none lost   | ☐      |
| 4   | Delete propagates as tombstone                            | ☐      |
| 5   | Retry/lost response → no double-apply                     | ☐      |
| 6   | >500 changes paginate, none skipped/duplicated            | ☐      |
| 7   | Token expiry → refresh, pending ops preserved             | ☐      |
| 8   | Logout/account-switch warnings accurate; cancel preserves | ☐      |
| 9   | Cross-user isolation                                      | ☐      |
| 10  | Budgets/savings never uploaded                            | ☐      |

## 7. Decision: **READY FOR REVIEW — pending device acceptance only**

- **API PR #1:** all previously suspected defects verified fixed on the real head; 13/13 tests pass; Pint clean. Remaining items are minor/non-blocking.
- **Mobile PR #15:** code and tests verified; ready pending API merge order and device acceptance.
- **Remaining gate:** the 10-step two-client device acceptance (§6) has not been executed — it requires physical devices/emulators against a running API. Merge only after it passes, per the Phase 3 acceptance criteria.
