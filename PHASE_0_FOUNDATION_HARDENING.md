# Phase 0 — Foundation Hardening Specification

**Status:** In progress (uncommitted working-tree changes exist — see §2)
**Depends on:** Nothing (hardens the existing foundation)
**Unblocks:** Phase 1 (Local Planner & Task Engine)

---

## 1. Objective

Stabilize the existing foundation before feature expansion: fix the migration currency-preservation defect, verify quality gates and CI, validate auth/demo isolation, and prove migration safety on real installations.

## 2. Current State Assessment

The working tree contains uncommitted changes that appear to implement part of this phase:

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

### 3.3 Authentication & demo-mode isolation

- Verify `app/(auth)/login.tsx` demo/offline mode makes **zero** requests to the production API (no axios calls, no token writes to SecureStore for demo sessions).
- Verify auth token storage exclusively via `src/services/storage/secureStorage.ts`; no plaintext token persistence in AsyncStorage/SQLite.
- Verify failed SecureStore writes propagate (per the uncommitted `secureStorage.ts` change) and are covered by tests.

### 3.4 Migration recovery & integrity

- Test migration runner (`src/database/migrationRunner.ts`) behavior on:
  - Interrupted/failed migration → automatic rollback, `schema_migrations` not advanced.
  - Re-run on already-migrated DB → no-op.
  - Orphaned `in_progress` outbox rows → recovered by stale-lease logic (>5 min).
- Confirm WAL mode and `PRAGMA foreign_keys = ON` are enforced on every connection in `src/database/sqlite.ts`.

### 3.5 Placeholder audit (input to later phases)

Document — do not yet fix — every UI surface showing non-data-driven values, so Phases 1–4 can eliminate them:

- `app/(tabs)/index.tsx` (Home): hardcoded productivity score, placeholder task/finance figures.
- `app/(tabs)/planner.tsx`: Add Task action and empty-state action not wired.
- `app/(tabs)/finance.tsx`: KES zero values, empty transaction list, Add Transaction not wired.
- `app/(tabs)/insights.tsx`: zero-day streak / zero-percent consistency placeholders.

Deliverable: a checklist appended to this spec or a `PHASE_0_PLACEHOLDERS.md` note listing each location and the phase that will replace it.

## 4. Acceptance Criteria

- [x] Migration 002 preserves historical currencies verbatim; NULL preserved as explicitly unknown; KES applies only to new records (column `DEFAULT 'KES'`).
- [x] Migration tests cover fresh install, v1→v3, and v2→v3 upgrade paths (15 tests passing).
- [x] Migration 003 added as the corrective checkpoint; limitation documented in migration header.
- [ ] `npm run typecheck`, `lint`, `format:check`, `test:ci` all pass locally; CI green on the commit.
- [ ] Dependency diff reviewed; no unintended or freshly-published packages.
- [ ] Demo mode verified to make no production API calls.
- [ ] SecureStore failure propagation tested.
- [ ] Migration rollback and idempotent re-run verified.
- [ ] Placeholder audit checklist produced.
- [ ] All changes committed with tests; no uncommitted Phase 0 work left dangling.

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
