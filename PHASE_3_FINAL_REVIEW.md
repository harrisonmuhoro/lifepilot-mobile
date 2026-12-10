# Phase 3 — Final Review & Post-Merge Verification

**Date:** 2026-12-09 (post-merge verification; supersedes the 2026-12-07 pre-merge audit)
**Scope:** Mobile `main` and API `master` after merging mobile PRs #15/#16 and API PR #1 plus post-merge hardening commits.
**Contract:** `PHASE_3_SYNC_SPEC.md` (approved decisions D1–D8). Phase 3 scope = tasks + transactions only; budgets/savings/contributions remain local-only.

> **Evidence note:** all results below were executed locally on the exact commits listed — no result is inferred from PR descriptions or commit messages.

---

## 1. Merged repository state (verified 2026-12-10)

|                   | Mobile `main`                                                                                             | API `master`                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| HEAD              | `c6ac323` — docs-only: added device acceptance checklist                                                  | `89261a1`                                                                                                                             |
| Code-verified SHA | `3f028fc` — all suite/CI results below ran here; `7c34b02` and `c6ac323` are docs-only markdown revisions | `89261a1` — all suite results below ran here                                                                                          |
| Merge commits     | `cf518a6` (PR #15 sync engine), `f21ab97` (PR #16 report)                                                 | `33c7885` (PR #1 sync API)                                                                                                            |
| Post-merge fixes  | —                                                                                                         | `fe2f7bc` refresh-rotation atomicity, `8f46c48` atomic idempotency + txn validation, `9a6b896` Fix-3 gaps, `89261a1` acceptance tests |
| Working tree      | Clean, matches `origin/main`                                                                              | Clean, matches `origin/master`                                                                                                        |
| CI                | GitHub Actions **success** on `3f028fc`, `7c34b02`, and `c6ac323` (run #76)                               | **No CI workflow configured** — local suite is the only gate                                                                          |

## 2. Mobile verification (executed on `main` @ `3f028fc`)

| Command                           | Result                                |
| --------------------------------- | ------------------------------------- |
| `npx tsc --noEmit`                | Clean                                 |
| `npx jest --watchAll=false`       | **556/556 pass**, 35 suites (~30–53s) |
| GitHub Actions (Build & Validate) | Success on `3f028fc`                  |

Environment note: a corrupted `node_modules/lodash` file initially broke Jest locally; repaired via `npm install`. Not a code defect. Local `prettier --check .` flags ~168 files due to CRLF checkout (`core.autocrlf=true`) — CI on Linux is unaffected.

## 3. API verification (executed on `master` @ `89261a1`, PHP 8.4.28)

| Command                   | Result                                         |
| ------------------------- | ---------------------------------------------- |
| `php artisan test`        | **49/49 pass**, 851 assertions                 |
| `vendor/bin/pint --test`  | Clean                                          |
| `php -l` on changed files | Clean                                          |
| Migrations                | All applied incl. `request_fingerprint` column |

`tests/Feature/SyncAcceptanceTest.php` (added in `89261a1`) exercises the **real HTTP endpoints** as two independent device-token clients on one account plus a second account — not isolated units. Verified scenarios: bidirectional task/transaction sync (snapshot + incremental pull), offline conflicting edits → one `applied` + one explicit `stale_revision`, delete→tombstone propagation, lost-response retry→`duplicate` with single entity/event, pull pagination over 500 changes with zero gaps/duplicates, refresh rotation + reuse rejection + family revocation, logout revoking access+refresh, cross-account isolation, and 422 rejection of `budget`/`savings_target`/`contribution` entity types.

### Post-merge API fixes now on `master`

- **Refresh rotation** (`fe2f7bc`): `DB::transaction` + `lockForUpdate` — concurrent refreshes serialize; loser sees revoked token → reuse detection → family revocation. Exactly one successor guaranteed.
- **Atomic idempotency** (`8f46c48`): entity mutation + `sync_events` row + `sync_operations` record commit in ONE transaction; `request_fingerprint` (SHA-256 of canonical request) detects mutation-ID reuse with different payload → `payload_mismatch`; replay preserves recorded conflict/rejected status.
- **Transaction validation** (`8f46c48`, `9a6b896`): strict positive safe-integer `amountMinor`, income/expense types, per-type category taxonomy validated against **merged resulting state** on UPDATE, real calendar dates, ISO-4217 currency via `symfony/intl` (any registered code accepted, NULL preserved, never defaulted), unknown fields rejected at envelope AND entity level, server-controlled fields (`id`, `synced`, timestamps, tombstone) accepted-for-compat but never applied, server timestamps authoritative on CREATE.

## 4. Device acceptance — API-contract level EXECUTED; on-device UI still pending

The 9 `SyncAcceptanceTest` scenarios above **were executed and pass** — they cover checklist items 1–7, 9, 10 at the HTTP contract level. What remains unexecuted is the **actual app on devices**: conflict-resolution UI, logout/account-switch warning dialogs, pending-outbox preservation across token expiry, foreground sync triggers.

| #   | Test                                             | API-contract result                  | On-device result        |
| --- | ------------------------------------------------ | ------------------------------------ | ----------------------- |
| 1   | Task create/update A→B                           | ✅ PASS (`SyncAcceptanceTest`)       | ☐ manual                |
| 2   | Transaction create/update B→A                    | ✅ PASS                              | ☐ manual                |
| 3   | Concurrent offline edits → explicit conflict     | ✅ PASS (stale_revision surfaced)    | ☐ manual (UI)           |
| 4   | Delete propagates as tombstone                   | ✅ PASS                              | ☐ manual                |
| 5   | Retry/lost response → no double-apply            | ✅ PASS (`duplicate`)                | ☐ manual                |
| 6   | >500 changes paginate, none skipped/duplicated   | ✅ PASS (519 events, 2 pages)        | ☐ manual                |
| 7   | Token expiry → refresh, pending ops preserved    | ✅ PASS (rotation + reuse rejection) | ☐ manual (client retry) |
| 8   | Logout/account-switch warnings; cancel preserves | ✅ PASS server-side (tokens revoked) | ☐ manual (dialog UI)    |
| 9   | Cross-user isolation                             | ✅ PASS                              | ☐ manual                |
| 10  | Budgets/savings never uploaded                   | ✅ PASS (422 rejection)              | ☐ manual                |

## 5. Remaining risks

- **No true parallel-connection concurrency test** — PHPUnit is single-process and SQLite `:memory:` can't host two connections; the PK-race path is covered by same-batch duplicate + trigger-injected rollback tests. Verify on staging/MySQL if concerned.
- **Task payloads remain unvalidated** server-side (transaction validation only, per scope) — same unknown-field/timestamp gaps exist for tasks; flagged for follow-up.
- **API has no CI workflow** — tests run locally only; consider adding a GitHub Actions workflow.
- Snapshot high-water read is outside a transaction (sub-millisecond race; self-corrects via revision guard on next pull).

## 6. Decision: **CONTRACT-VERIFIED — device acceptance outstanding**

- All merged code builds; mobile 556/556 + tsc clean; API 49/49 + Pint clean; mobile CI green.
- Two-client sync is **proven at the API contract level** including conflicts, tombstones, idempotency, pagination, auth, and isolation.
- **Final gate:** run the 10 on-device scenarios (mobile app ↔ `http://192.168.100.28:8000/api/v1` or deployed API). Phase 3 should be marked complete only after that manual pass.
