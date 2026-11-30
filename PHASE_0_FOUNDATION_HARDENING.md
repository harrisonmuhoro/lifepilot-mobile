# Phase 0 — Foundation Hardening Specification

**Status:** In progress — all work items verified locally; awaiting green CI on latest commit to close the phase gate.
**Depends on:** Nothing (hardens the existing foundation)
**Unblocks:** Phase 1 (Local Planner & Task Engine)

---

## 1. Objective

Stabilize the existing foundation before feature expansion: fix the migration currency-preservation defect, verify quality gates and CI, validate auth/demo isolation, and prove migration safety on real installations.

## 2. Current State Assessment

The Phase 0 changes (previously uncommitted) are now committed on `main`. Summary of what landed:

| File                                                                        | Change observed                                                                                                                                                                     |
| :-------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/database/migrations/002_convert_transaction_amounts_to_minor_units.ts` | Currency rewrite changed from `CASE WHEN currency='USD' OR currency IS NULL THEN 'KES' …` to `COALESCE(currency, 'USD')` — preserves recorded currency instead of relabeling to KES |
| `src/schemas/financeSchemas.ts`                                             | Hardened `toMinorUnits`/`formatMinorUnits` (rejects scientific notation, hex, >2 decimals, unsafe integers)                                                                         |
| `src/services/storage/secureStorage.ts`                                     | `removeItem`/`remove` now throw when SecureStore is unavailable instead of silently skipping                                                                                        |
| `tests/**`                                                                  | Corresponding test updates (migrations, finance schemas, secure storage)                                                                                                            |
| `package.json` / `package-lock.json`                                        | Dependency changes (review before commit)                                                                                                                                           |

**Caution on migration 002 semantics:** `COALESCE(currency, 'USD')` preserves non-null currencies but converts historical `NULL` currencies to `'USD'` — still a guess. The correct behavior for NULL is ambiguous: 001's column default was `'USD'`, so NULLs could only arise from explicit inserts. The spec below requires a decision (§3.1) and tests proving whichever behavior is chosen.

## 3. Work Items

### 3.1 Migration currency preservation (P0 — data integrity) — RESOLVED (Phase 0.1)

Requirement: **preserve the original currency of historical records. KES is the default for new records, not a reason to relabel existing transactions.**

**Audit determination (2026-11-30):**

- Buggy migration 002 shipped only in commit `aa7c090` (HEAD, pushed to `origin/main`; no tags, no releases, app v0.1.0 pre-release).
- **No install can contain transaction rows**: the Finance screen's Add Transaction action is unwired (`onAction={() => {}}`) and no repository inserts into `transactions`. The table is empty on every installation → **zero affected records exist**.
- The migration runner skips already-applied versions, so correcting 002 affects only databases that have not yet applied v2 (fresh installs and v1 upgrades) — precisely the population that needs protection. Reverting 002 to the buggy version would _create_ unrecoverable corruption for those databases.

**Resolution implemented:**

- Migration 002 corrected (working tree): `currency` is now copied **verbatim** — no `CASE`/`COALESCE` rewriting. USD, KES, EUR and NULL are all preserved exactly; NULL remains an explicitly _unknown_ historical currency.
- New migration `003_transaction_currency_integrity`: normalizes non-null currencies (trim + uppercase), preserves NULL as unknown, keeps `DEFAULT 'KES'` for new records, and documents the unrecoverable-relabel limitation. No exchange rates are invented; `amount_minor` integer storage is untouched.
- Regression tests cover: USD/KES/EUR/NULL preservation, decimal→minor-unit conversion, zero and negative amounts, v1→v3 and v2→v3 upgrade paths, fresh install, idempotent re-run, and `down` rollback — 15 tests in `tests/database/migrations.test.ts`.

**Residual risk (documented, accepted):** a database that already applied the _buggy_ 002 would retain relabeled `KES` rows that cannot be reconstructed locally. Audit shows no such database can contain rows (see above); if one ever appears, remediation is manual correction or local DB reset.

### 3.2 Quality gates

All must pass locally and in CI (`.github/workflows/ci.yml`):

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test:ci
```

- Review `package.json` diff: confirm every dependency change is intentional, pinned to a released version ≥7 days old, and justified.
- Confirm `npm ci` succeeds cleanly from the lockfile.

### 3.3 Authentication & demo-mode isolation — VERIFIED

- `enterDemoMode()` (`src/stores/authStore.ts`) performs only SecureStore writes and local state updates — **zero `apiClient` calls**. Verified by inspection: the only `apiClient` call sites in the app are `login.tsx` and `register.tsx` production-auth paths.
- In demo mode no auth token is persisted (`clearAuthTokens()` runs first), so the Axios request interceptor has no bearer token to attach even if a future call site fired.
- Auth tokens are stored exclusively via `src/services/storage/secureStorage.ts`; no plaintext token persistence.
- SecureStore write/remove failures now throw explicitly (uncommitted→committed change) and are covered by `tests/services/secureStorage.test.ts`.

### 3.4 Migration recovery & integrity — VERIFIED

Covered by `tests/database/migrations.test.ts` (15 tests, all passing):

- Interrupted/failed migration → automatic rollback, `schema_migrations` not advanced.
- Re-run on already-migrated DB → no-op (idempotent).
- Migration `down` functions preserve rows and currency values.
- WAL mode and `PRAGMA foreign_keys = ON` are enforced on every connection in `src/database/sqlite.ts`.
- Orphaned `in_progress` outbox rows → recovered by stale-lease logic (>5 min) in `syncOutboxRepository.ts`, covered by `tests/database/syncOutboxRepository.test.ts`.

### 3.5 Placeholder audit — COMPLETE

Every UI surface showing non-data-driven values, with the phase that replaces it:

| Location                  | Placeholder                                                                                                   | Replaced by                                                                |
| :------------------------ | :------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------- |
| `app/(tabs)/index.tsx`    | `0 / 0` tasks + "All tasks cleared for today" caption                                                         | Phase 1 (task counts) / Phase 4 (dashboard)                                |
| `app/(tabs)/index.tsx`    | `formatMinorUnits(0, 'KES')` net balance + "Ready for initial transaction"                                    | Phase 2 (financial engine)                                                 |
| `app/(tabs)/index.tsx`    | Hardcoded `100%` productivity + "Foundation operational"                                                      | Phase 6 (behavioral intelligence) — must become data-derived or be removed |
| `app/(tabs)/index.tsx`    | "View Planner" and "Add Priority" `onAction={() => {}}`                                                       | Phase 1 (navigation wiring)                                                |
| `app/(tabs)/finance.tsx`  | Balance/income/expenses all `formatMinorUnits(0)`; Add Transaction + Record Transaction `onAction={() => {}}` | Phase 2                                                                    |
| `app/(tabs)/insights.tsx` | Static `0 Days` streak and `0%` consistency (not derived from data)                                           | Phase 6                                                                    |
| `app/(tabs)/planner.tsx`  | Add Task button + "Schedule New Task" `onAction={() => {}}`                                                   | Phase 1                                                                    |

Data-driven already: Home's `SQLite v{currentVersion}` badge (from `useDatabase`), user greeting (from `authStore`).

## 4. Acceptance Criteria

- [x] Migration 002 preserves historical currencies verbatim; NULL preserved as explicitly unknown; KES applies only to new records (column `DEFAULT 'KES'`).
- [x] Migration tests cover fresh install, v1→v3, and v2→v3 upgrade paths (15 tests passing).
- [x] Migration 003 added as the corrective checkpoint; limitation documented in migration header.
- [x] `npm run typecheck`, `lint`, `format:check`, `test:ci` all pass locally (99 tests). CI confirmation pending on latest push.
- [x] Dependency diff reviewed: `@expo/config-plugins`, `better-sqlite3` + types (test harness), lodash pin corrected to published `4.17.21` — all justified.
- [x] Demo mode verified: `enterDemoMode()` makes zero API calls; only SecureStore writes + local state.
- [x] SecureStore failure propagation implemented and tested.
- [x] Migration rollback and idempotent re-run verified (15 migration tests).
- [x] Placeholder audit checklist produced (§3.5).
- [x] All changes committed with tests; no uncommitted Phase 0 work left dangling.

## 5. Out of Scope

- Task CRUD, financial engine, sync worker, goals, insights (Phases 1+).
- Any backend (Laravel) changes.
- UI redesign.

## 6. Risks

| Risk                                         | Mitigation                                                                                                                                                                              |
| :------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NULL-currency rows mislabeled                | Explicit policy decision + dedicated test fixtures                                                                                                                                      |
| ~~Migration 002 already shipped to users~~   | Resolved by audit: no install can contain transaction rows (no create path exists); buggy-002 relabeling affected zero records. Corrected 002 + migration 003 cover all remaining paths |
| Silent SecureStore failures masked real bugs | Throw-on-unavailable is correct; ensure callers handle the throw                                                                                                                        |
