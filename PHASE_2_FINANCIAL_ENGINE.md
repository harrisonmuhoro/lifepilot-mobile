# Phase 2 — Financial Engine (Vision)

**Status:** In progress — Phase 2.1 (financial data foundation) merged via PR #7 (`8187d65`); Phase 2.2 (income & expense management) merged via PR #8 (`44ae2c9`); Phase 2.3 (categories) covered by 2.1 — no separate increment needed; Phase 2.4 (monthly calculations) merged via PR #9 (`83e3f0f`); Phase 2.5 (budget envelopes) merged via PR #10 (`f8d0e94`); Phase 2.6 (savings targets) merged via PR #11 (`a96e8d1`); Phase 2.7 (finance dashboard & transaction history) merged via PR #12 (`713c48e`); Phase 2.8 (verification & hardening) merged via PR #13 (`75acc68`).
**Depends on:** Phase 0 complete (currency integrity hardened). Independent of Phase 1.4.
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 2

---

## 1. Objective

Build a reliable, offline-first financial management system that records income and expenses and calculates balances **from persisted transactions** — never from hardcoded or placeholder values. Manual entry first; no M-Pesa API or statement import (that belongs to the Kenya-specific Phase 5 work).

## 2. Current state (verified audit)

**Already exists:**

- `transactions` table (migrations 001–003): `id TEXT PK`, `amount_minor INTEGER NOT NULL`, `type` (`income|expense|transfer`), `category TEXT NOT NULL`, `description`, `date YYYY-MM-DD`, `currency TEXT` (nullable — NULL means explicitly unknown, never assumed), `synced`, `created_at`, `updated_at`, `deleted_at`. Indexes on `date`, `type`.
- `src/schemas/financeSchemas.ts` — `transactionSchema` (Zod, snake_case row shape), `transactionTypeEnum`, `toMinorUnits()` and `formatMinorUnits()` — strict decimal parsing, safe-integer enforcement, no float math. Covered by `tests/schemas/financeSchemas.test.ts`.
- `sync_outbox` ready for `entity_type='transaction'` events.
- Phase 1 patterns to mirror exactly: `src/features/planner/` (types → repository → service), `plannerStore`, `task-form.tsx` modal, `TaskRow`, per-filter empty/loading/error states, `useNairobiToday`, mutation-error surfacing + refresh-failure separation.

**Missing (the actual Phase 2 work):**

- No `src/features/finance/` — no domain types, repository, or service.
- `app/(tabs)/finance.tsx` is a placeholder: hardcoded `formatMinorUnits(0, 'KES')` balance/income/expense, unwired `+` button, dead `EmptyState` action.
- No categories model, no budget envelopes, no savings targets, no monthly summaries.
- No transaction create/edit/delete path anywhere — migration 003 notes no install can contain transaction rows.

## 3. Non-negotiable engineering rules

1. **Integer minor units only** — `amount_minor` is the storage and arithmetic unit; `toMinorUnits`/`formatMinorUnits` are the only conversion points. No floating-point money math anywhere.
2. **Currency is never assumed** — KES is the default for _new_ records; historical USD/NULL values are preserved verbatim. **All aggregates must `GROUP BY currency`** — never sum across currencies into one number.
3. **No physical deletes** — soft delete via `deleted_at`, consistent with tasks; auditability via timestamps. (Reversal-entry ledger semantics are an open decision — see §7.)
4. **Offline-first** — every operation works with zero connectivity; sync is Phase 3.
5. **No fake metrics** — dashboard figures derive from persisted rows only.
6. **Atomic mutations** — entity write + `sync_outbox` enqueue inside `withTransaction`, same as `TaskRepository`.

## 4. Increments (all delivered — 2.1–2.8 merged via PRs #7–#13)

| Increment | Scope                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1       | Financial data foundation: domain types, `TransactionRepository`, `TransactionService`, request schemas, outbox                                        |
| 2.2       | Income and expense management: record/edit/soft-delete transactions, transaction form UI                                                               |
| 2.3       | Transaction categories: ~~predefined category set + validation~~ — **covered by 2.1** (fixed taxonomy shipped early; user-defined categories deferred) |
| 2.4       | Balance calculations and monthly summaries: per-currency totals, month-to-date income/expense                                                          |
| 2.5       | Budget envelopes: per-category monthly spending limits                                                                                                 |
| 2.6       | Savings targets: named goals with target amount + target date                                                                                          |
| 2.7       | Financial dashboard and transaction history: real balances, filterable transaction list                                                                |
| 2.8       | Financial engine verification: edge cases, migration safety, offline checklist, Phase 2 exit                                                           |

Suggested build order note: 2.7 (dashboard) naturally lands last since it consumes 2.4–2.6; the Finance tab can show the transaction list earlier if desired.

## 5. Data model notes

- **`transactions` needs no schema change for 2.1–2.2** — `amount_minor`, `type`, `category`, `date`, `currency`, `deleted_at` already cover income/expense CRUD. Verify at 2.1 spec time; add a migration only if a real gap appears (e.g. `account_id` if multi-account arrives — it does not in Phase 2 scope).
- **Categories (2.3)** — two options: (a) validated enum in `financeSchemas.ts` (simplest, no migration), or (b) a `categories` table for user-defined categories later. Recommend (a) now, (b) only if user-defined categories are confirmed in scope.
- **Budgets (2.5) / savings (2.6)** — new tables required (`budgets`, `savings_targets`); each gets its own migration at its increment, never bundled early.
- **Transfer type** — the enum includes `transfer`, but a single-row transfer cannot represent both legs (money out of one place, into another) without an account model. **Recommendation: exclude `transfer` from Phase 2 UI and repository create path**; keep the column value unused until accounts exist (likely Phase 5+). Confirm at 2.1 spec.
- **`date` vs `created_at`** — `date` is the user-facing transaction date (backdating allowed, validated as real calendar date — note current schema regex does not reject e.g. `2026-02-31`; tighten to `isValidCalendarDate` semantics in 2.1).

## 6. What Phase 2 explicitly does NOT include

- M-Pesa integration, statement import, bank APIs → Phase 5.
- Multi-currency conversion / exchange rates → never silently convert; display per-currency.
- Account/wallet modeling, transfers between accounts → deferred (no `account_id` in scope).
- Recurring transactions → not in roadmap; revisit only with explicit approval.
- Backend sync of transactions → Phase 3.
- Investment/loan/debt tracking → out of roadmap scope.

## 7. Open decisions — RESOLVED for Phase 2 (approved by product owner)

1. **Transfer type** — **EXCLUDED from Phase 2.** Only `income` and `expense` are supported; `transactionTypeEnum` no longer includes `transfer`. Deferred until a proper account/double-entry model exists. No incomplete transfer records may be created.
2. **Edit semantics** — in-place editing allowed in a later increment: atomic DB transaction + `UPDATE` outbox event, `created_at` preserved, `updated_at` bumped, all changes validated before persistence. **The outbox is a sync queue, not a permanent audit ledger** — synced events may be removed; do not advertise them as financial audit history. A durable change-history mechanism is deferred.
3. **Categories** — **fixed validated taxonomy** (`INCOME_CATEGORIES`/`EXPENSE_CATEGORIES` in `financeSchemas.ts`), enforced per-type via discriminated union. No user-defined `categories` table in Phase 2; the design leaves room to add one later.
4. **Deletion** — soft delete via `deleted_at`/`updated_at`; deleted rows excluded from retrieval and all calculations. No physical deletes. Formal reversal entries / audit ledger deferred.
5. **Budget period** — calendar month, `Africa/Nairobi` boundaries, first→last day (leap-year safe).
6. **Multi-currency display** — per-currency totals only; never combine currencies without an implemented, disclosed conversion. Historical NULL currency preserved as unknown. **Approved addition:** a clearly-labeled "≈ KES (estimate)" line on the monthly summary, computed from cached market rates (open.er-api.com, refreshed daily, SQLite-cached for offline). Estimates are display-only — they never feed totals, budgets, or any persisted figure, and the card footnote states totals remain per-currency.

## 8. Phase 2.1 delivery (merged via PR #7, merge commit `8187d65`)

- `src/features/finance/types.ts` — `Transaction` domain model (camelCase), `TransactionRow`, `transactionRowToDomain` (NULL currency preserved), `TransactionListOptions`, versioned `TransactionOutboxPayload`.
- `src/features/finance/transactionRepository.ts` — `create` (UUID, timestamps, `synced=0`, atomic INSERT + outbox CREATE inside `withTransaction`), `getById` (soft-delete aware), `list` (type/category/currency/date-range filters, `ORDER BY date DESC, created_at DESC`, bounded `LIMIT` default 200 / max 500). Update/delete/reversal deliberately not implemented — deferred per §7.2/§7.4.
- `src/features/finance/transactionService.ts` — validation boundary + `formatTransactionError`.
- `src/schemas/financeSchemas.ts` — `transactionTypeEnum` narrowed to income/expense; `amountMinorSchema` (positive safe-integer minor units); `INCOME_CATEGORIES`/`EXPENSE_CATEGORIES` + per-type enums; `transactionCreateSchema` (strict discriminated union — category must match type); `transactionListOptionsSchema`; `transactionSchema` tightened to calendar-valid dates and normalized uppercase currency.
- **No migration** — existing `transactions` table already satisfies 2.1.
- Tests: `tests/features/finance/transactionEngine.test.ts` (real SQLite: creation/outbox payload, retrieval, NULL currency, all filters, soft-delete exclusion, atomic rollback on outbox/write failure, PK duplicate rejection) + schema suite extended (category-type matching, transfer rejection, safe-integer bound, currency normalization, list-option bounds).

## 8a. Phase 2.2 delivery (merged via PR #8, merge commit `44ae2c9`)

User-facing income/expense management on top of the 2.1 engine. **No migration** — the `transactions` table already carries everything needed.

- `src/schemas/financeSchemas.ts` — `transactionUpdateSchema`: strict partial update (amount/type/category/description(nullable)/date/currency), at-least-one-field refine; `id`, `synced`, timestamps are not updatable.
- `src/features/finance/transactionRepository.ts` — `update(id, input)`: validates, reads the row inside `withTransaction`, rejects missing/soft-deleted, merges (type, category) and enforces taxonomy consistency on the **merged** state (an income transaction can never keep an expense category and vice versa), preserves `id`/`created_at`/currency-when-omitted, bumps `updated_at`, sets `synced=0`, enqueues one `UPDATE` outbox event atomically. `delete(id)`: soft delete only — sets `deleted_at`/`updated_at`/`synced=0`, enqueues one `DELETE` event, idempotent on already-deleted rows, throws on unknown ids, never issues SQL `DELETE`.
- `src/features/finance/transactionService.ts` — `update`/`delete` passthroughs; same validation boundary.
- `src/stores/financeStore.ts` — Zustand store mirroring `plannerStore`: `transactions`, `filter` (`all|income|expense`), `isLoading`/`isMutating`/`error`/`refreshWarning`. Mutations refresh the list after persisting; a refresh failure after a successful write resolves the mutation and sets `refreshWarning` (never reports a persisted write as failed — no duplicate-creating retries). `isMutating` guard rejects concurrent mutations. `setFinanceServiceForTesting` hook for tests.
- `src/features/finance/transactionForm.ts` — pure helpers: `parseAmountInput` (major→minor via `toMinorUnits`, rejects empty/zero/negative/malformed/>2dp), `minorToMajorInput` (edit prefill, integer math), `resolveTransactionDate`/`dateChoiceFor` (today/yesterday/custom presets, calendar-valid), `categoriesForType`/`isCategoryValidForType`/`categoryLabel` (single source from `financeSchemas` taxonomy), `buildCreatePayload` (validates through the discriminated union so type↔category can never mismatch).
- `app/transaction-form.tsx` — modal route registered in `app/_layout.tsx` (same pattern as `task-form`): create + edit modes (`?id=`), type toggle resets category to a valid default, currency defaults KES (edit preserves stored value incl. NULL→shown as unknown), date presets + custom picker, description ≤255 chars, submit disabled while mutating, stays open on failure.
- `app/(tabs)/finance.tsx` — rewritten: header + working add button, All/Income/Expenses filter chips wired to the store, real `TransactionRow` list (category, type badge, signed per-currency amount, date, description, "currency unknown" marker for NULL), pull-to-refresh, loading/error/empty states with filter-specific copy, delete confirmation via `Alert.alert`, mutation failures surfaced via alert.
- `src/components/finance/TransactionRow.tsx` — row with income/expense icon+color distinction, accessibility labels, delete affordance, `disabled` while mutating.
- Tests: engine suite extended on real SQLite (update field preservation, merged type/category validation, idempotent delete, UPDATE/DELETE outbox payload snapshots, rollback on outbox failure both directions); `tests/stores/financeStore.test.ts` (load/filter/create/update/delete, refresh-failure separation, mutation failure, duplicate guard, load errors); `tests/features/finance/transactionForm.test.ts` (amount/date/category helpers, payload builder); `tests/components/finance/financeScreen.test.tsx` (render, filters, navigation, delete confirm, error alert, disabled state). 264/264 total.

## 8b. Phase 2.3 reconciliation — covered by Phase 2.1

The fixed category taxonomy (`INCOME_CATEGORIES`/`EXPENSE_CATEGORIES`, per-type enums, discriminated-union enforcement, category filtering) shipped in 2.1 and is enforced in the 2.2 form. Product decision stands: fixed categories, no user-defined `categories` table. **No separate 2.3 implementation PR** — this section records the reconciliation only.

## 8c. Phase 2.4 delivery (merged via PR #9, merge commit `83e3f0f`)

Monthly income/expense/net-cash-flow calculations from persisted transactions. **No migration, no new tables** — pure read aggregation.

- `src/utils/dates.ts` — month primitives: `isValidMonth` (YYYY-MM, real month number), `monthRange` (half-open `[YYYY-MM-01, next-month-01)` — pure calendar arithmetic, December→January safe), `shiftMonth`, `currentMonthInNairobi` (derives month from `todayInNairobi()` — Africa/Nairobi, never device timezone), `formatMonthLabel`.
- `src/schemas/financeSchemas.ts` — `monthSchema` (`YYYY-MM` regex; malformed strings rejected, never normalized).
- `src/features/finance/types.ts` — `CurrencyMonthlySummary` (`currency: string | null`, `incomeMinor`, `expenseMinor`, `netCashFlowMinor`) and `MonthlyFinancialSummary` (`month`, deterministic `currencies` order: code ascending, NULL/unknown last).
- `TransactionRepository.getMonthlySummary(month)` — single SQLite `GROUP BY currency, type` with `SUM(amount_minor)` over **all** active rows in the month (`deleted_at IS NULL`, `date >= from AND date < toExclusive`). Independent of the 500-row history limit. `SUM()` (integer) never `TOTAL()` (float); per-group `Number.isSafeInteger` validation throws a domain error on unsafe aggregates; SQLite int64 overflow propagates as an error — nothing is clamped, rounded or zero-substituted. Income-only/expense-only currencies still appear (missing side = 0); net = income − expense may be negative.
- `TransactionService.getMonthlySummary(month)` / `getCurrentMonthSummary()` — schema-validated entry points; current month resolved via Nairobi date.
- `src/stores/financeStore.ts` — `summaryMonth`/`summary`/`summaryLoading`/`summaryError` + `loadSummary`/`setSummaryMonth`. Monotonic sequence guard drops stale responses on rapid month switching; summary failure never touches transaction-list state and never fabricates a zero summary; invalid months rejected before any query.
- `src/components/finance/MonthlySummaryCard.tsx` + `app/(tabs)/finance.tsx` — compact summary card on the Finance tab: prev/next month navigation, per-currency income/expenses/**net cash flow** rows, explicit "unknown currency" marker for NULL, loading/error/empty states. Labeled "Net cash flow" — **never "balance"**: no opening-balance or account model exists, so available-balance claims remain out of scope (requires a separate product decision).
- Tests: `tests/features/finance/monthlySummary.test.ts` (real SQLite: month boundaries incl. leap/year transitions, multi-currency + NULL grouping, deterministic ordering, soft-delete exclusion, edit freshness, backdated attribution, >500-row independence, safe-integer and int64-overflow rejection, service validation), `tests/utils/dates.test.ts` (month helpers), store suite (summary load/switch/stale-guard/error isolation), screen suite (summary card render, month nav, states).

## 8d. Phase 2.5 delivery (merged via PR #10, merge commit `f8d0e94`)

Monthly budget envelopes: per-(month, expense category, currency) spending plans derived from persisted expense transactions. **Migration 005** adds the `budgets` table.

- `src/database/migrations/005_budget_envelopes.ts` — `budgets(id, month, category, amount_minor INTEGER, currency NOT NULL, synced, created_at, updated_at, deleted_at)`; partial unique index `idx_budgets_active_identity` on `(month, category, currency) WHERE deleted_at IS NULL` (soft-deleted identities never block recreation) + `idx_budgets_month` for the only read pattern. `down` drops indexes + table. Registered in `migrations/index.ts`; released migrations untouched.
- `src/schemas/financeSchemas.ts` — `budgetCreateSchema` (`monthSchema`, `expenseCategoryEnum` — income categories rejected, positive safe-integer `amountMinor`, `currencyCodeSchema` default `'KES'`, strict), `budgetUpdateSchema` (all-optional patch, ≥1 field, strict).
- `src/features/finance/types.ts` — `Budget`, `BudgetEnvelope` (`spentMinor`, `remainingMinor = amount − spent` — negative when overspent, `overspentMinor`, `utilizationPercent`, `isOverBudget`), `BudgetOutboxPayload` (versioned, `entity_type='budget'`).
- `src/features/finance/budgetRepository.ts` — `create`/`getById`/`listByMonth`/`update`/`delete`. Every mutation runs insert/update + outbox enqueue inside `withTransaction` — rollback verified by trigger-forced outbox failures. Active-identity pre-check throws a clear domain error; the partial unique index is the hard backstop. Update re-validates the merged identity; delete is idempotent and never issues SQL `DELETE`.
- `TransactionRepository.getExpenseTotalsForMonth(month)` — single `GROUP BY category, currency` `SUM(amount_minor)` over active expense rows in `[monthStart, nextMonthStart)`; same integer-overflow semantics as 2.4 (safe-integer check + SQLite int64 propagation). NULL currency groups can never match an explicit budget currency.
- `src/features/finance/budgetService.ts` — `createBudget`/`getBudgetById`/`updateBudget`/`deleteBudget`/`getMonthlyBudgets`/`getCurrentMonthBudgets` + `formatBudgetError`. Joins active budgets to spending by exact `(category, currency)`; spending without a budget creates nothing; budgets with zero spending still appear.
- `src/stores/financeStore.ts` — `budgets`/`budgetsLoading`/`budgetsError`/`isBudgetMutating`/`budgetRefreshWarning`/`budgetsLoaded` + `loadBudgets`/`refreshBudgets`/`createBudget`/`updateBudget`/`deleteBudget`. Shares `summaryMonth` — one month selector; monotonic `budgetSeq` drops stale loads; budget failures never touch transactions or the monthly summary; post-mutation refresh failure surfaces `budgetRefreshWarning`, never a false mutation failure; transaction mutations refresh envelopes once loaded.
- UI — `BudgetEnvelopeCard` (category, currency·month, budget/spent/remaining-or-overspent, utilization bar capped at 100% visually while % and overspent stay accurate, edit/delete actions), `app/budget-form.tsx` route (month/category-chips/amount/currency; create via `?month=`, edit via `?id=` with prefill and not-found state; reuses `parseAmountInput`/`minorToMajorInput`/`toMinorUnits` contract), Finance tab "Budgets" section (loading/error+retry/empty states, delete confirmation, disabled while mutating). Overspending is displayed, never clamped; a budget never blocks transaction entry.
- Tests: `tests/features/finance/budgetEngine.test.ts` (33 tests on real SQLite — migration schema/uniqueness/upgrade preservation, schema validation, CRUD, deterministic ordering, identity collisions, idempotent soft-delete, outbox atomicity both directions, full envelope math incl. overspend/equality/multi-currency/NULL exclusion/income+deleted+out-of-month exclusion/backdating/edit freshness/>500 rows/overflow), `tests/stores/financeStore.test.ts` (+11 budget tests), `tests/components/finance/financeScreen.test.tsx` (+6 section tests), `tests/components/finance/budgetForm.test.tsx` (6 route tests).
- Deferred (per spec): rollover/carry-forward, notifications, accounts/transfers, recurring budgets, currency conversion, backend sync of outbox events (Phase 3).

## 8e. Phase 2.6 delivery (merged via PR #11, merge commit `a96e8d1`)

Savings targets with **explicit contribution tracking**. Progress is derived ONLY from recorded contributions — never inferred from income, expenses, net cash flow, unspent budgets or assumed balances. A target is a goal, not an account: it never holds a balance and contributions never create transactions. **Migration 006** adds `savings_targets` + `savings_contributions`.

- `src/database/migrations/006_savings_targets.ts` — `savings_targets(id, name, description, target_amount_minor INTEGER, currency NOT NULL, target_date, status DEFAULT 'active', synced, created_at, updated_at, deleted_at)`; `savings_contributions(id, target_id → savings_targets(id) FK, amount_minor INTEGER, contribution_date, description, synced, created_at, updated_at, deleted_at)`. Currency is deliberately absent from contributions — inherited from the target so a contribution can never disagree with it. Indexes: `idx_savings_targets_status` (partial, non-deleted), `idx_savings_contributions_target` (`target_id, contribution_date DESC, id DESC` — history ordering), `idx_savings_contributions_target_active` (partial — progress SUM/COUNT). `down` drops indexes + tables; released migrations untouched.
- `src/schemas/financeSchemas.ts` — `savingsTargetCreateSchema` (trimmed name ≤100, optional description ≤500 nullable/optional, positive safe-integer `amountMinor`, `currencyCodeSchema` default `'KES'`, optional `isoDateSchema` target date — real calendar date, not required future, strict); `savingsTargetUpdateSchema` (name/description/amount/currency/targetDate patch, ≥1 field, strict — status/id/sync/deletedAt rejected); `savingsContributionCreateSchema` (targetId, positive safe-integer amount, `contributionDate`, description — strict, no currency field); `savingsContributionUpdateSchema` (amount/date/description only — targetId can never change, ≥1 field, strict); `savingsTargetListSchema` (`status?`, `includeArchived` default false — archived hidden by default, `limit` ≤500 default 200); `savingsContributionListSchema` (`limit` ≤500 default 100).
- `src/features/finance/types.ts` — `SavingsTarget`, `SavingsContribution`, `SavingsTargetProgress` (`totalSavedMinor`, `remainingMinor` may be negative, `oversavedMinor`, `progressPercent`, `contributionCount` active-only, `isTargetReached = saved ≥ target`), row mappers, versioned `SavingsTargetOutboxPayload`/`SavingsContributionOutboxPayload` (`entity_type` `'savings_target'`/`'savings_contribution'`).
- `src/features/finance/savingsTargetRepository.ts` — `create`/`getById`/`list`/`update`/`setStatus`/`delete`. All mutations inside `withTransaction` with outbox enqueue — trigger-forced failures verified to roll back both directions. Deterministic list order (created_at DESC, id DESC); soft-delete idempotent; update/delete reject deleted rows; `setStatus` is the only lifecycle path and is idempotent (no duplicate UPDATE event for a no-op transition).
- `src/features/finance/savingsContributionRepository.ts` — `create`/`getById`/`listByTarget` (newest `contribution_date` first, bounded)/`update`/`delete`/`getProgress`/`getProgressForTargets`/`hasActiveContributions`. Create guards inside the transaction: target must exist, be non-deleted and `active` — completed/archived targets reject with a "reactivate first" error. Corrections and soft-deletes remain possible on any non-deleted target (history must never be blocked by lifecycle). `target_id` is absent from the UPDATE SET clause — reassignment impossible. Progress uses one grouped `SUM()`/`COUNT()` query (integer only, never `TOTAL()`); `Number.isSafeInteger` validation throws, SQLite int64 overflow propagates; soft-deleted contributions excluded; absent targets return zero — never a fabricated value.
- `src/features/finance/savingsService.ts` — orchestration + `formatSavingsError`. `updateTarget` rejects currency changes once active contributions exist (would silently reinterpret recorded money); allowed only while contribution-free. `getSavingsOverview` joins targets to one grouped aggregate — no N+1. Reaching the target NEVER auto-completes; completion/reactivation/archive are explicit user actions. If a completed target's contributions are later corrected below target, status is preserved and the discrepancy is displayed (no silent rewrite).
- `src/stores/financeStore.ts` — `savingsTargets`/`savingsLoading`/`savingsError`/`isSavingsMutating`/`savingsRefreshWarning`/`savingsFilter` (`active|completed|archived|all`) + `contributions`/`contributionsTargetId`/`contributionsLoading`/`contributionsError` + `targetDetail`/`targetDetailLoading`/`targetDetailError`. Actions: `loadSavings`/`setSavingsFilter`, target CRUD + lifecycle (`complete`/`reactivate`/`archive`/`delete`), `addContribution`/`updateContribution`/`deleteContribution`, `loadContributions`, `loadTargetDetail`. Monotonic `savingsSeq` drops stale overview loads; post-mutation refreshes target overview + open contribution history + open target detail; a persisted write reports success even if refresh fails (`savingsRefreshWarning`); deleting the viewed target clears `targetDetail`; duplicate mutations rejected; savings failures never touch transactions/summary/budgets.
- UI — `SavingsProgressBar` (fill caps at 100% visually; percentage label stays accurate beyond it), `SavingsTargetCard` (name, currency, target/saved/remaining-or-oversaved, % complete, target date, status, edit/delete — never labeled a "balance"), `SavingsContributionRow` (amount in target currency, date, description, edit/delete), `app/savings-target-form.tsx` (`?id=` edit; KES default; reuses `parseAmountInput`/`minorToMajorInput`; date validated as real calendar date), `app/savings-contribution-form.tsx` (`?targetId=` add / `?id=` edit; currency shown read-only, inherited — never editable), `app/savings-target-details.tsx` (progress summary, lifecycle actions with confirmations, bounded contribution history newest-first, add-contribution only while active). Finance tab "Savings" section: Active/Done/Archived/All filter chips, add-target action, loading/error+retry/empty states. All three routes registered in `app/_layout.tsx`.
- Tests: `tests/features/finance/savingsEngine.test.ts` (39 tests on real SQLite — migration schema/FK/indexes/upgrade preservation/down, schema validation, target+contribution CRUD, lifecycle guards, soft-delete idempotency, outbox atomicity both directions via trigger-forced failures, progress math incl. exact/oversaved/isolated currencies/edit+delete freshness/no-inference-from-transactions/large safe aggregates, service lifecycle + currency-change guard), `tests/stores/savingsStore.test.ts` (16 tests — filters, stale guard, mutation refresh separation, duplicate guard, detail/history loading, error isolation), `tests/components/finance/savingsComponents.test.tsx` (9 render tests — oversaved display, status labels, callbacks, disabled state).
- Deferred (per spec): automatic transfers, account connections/balances, opening balances, transfers between wallets, currency conversion, recurring contributions, interest, shared targets, goal/task linking (Phase 4), notifications, backend sync of outbox events (Phase 3), financial forecasting.

## 8f. Phase 2.7 delivery (merged via PR #12, merge commit `713c48e`)

Finance overview hardening + dedicated transaction history. **No new migration** — search, filters, breakdown and pagination all run on the existing `transactions` schema; existing indexes suffice (filters are selective, ordering is `date DESC, created_at DESC, id ASC` covered by the primary access path; a benchmark-driven index can be added in 2.8 hardening if profiling justifies it).

- `src/schemas/financeSchemas.ts` — `transactionHistoryQuerySchema`: strict object with `type`, `category` (must belong to the type's taxonomy — cross-type rejected), `currency` (ISO code or explicit `'unknown'` for NULL-currency rows), `search` (trimmed, ≤100 chars), `datePreset` (`all|this_month|last_month|custom`), `from`/`to` (`isoDateSchema` real calendar dates, required iff `custom`, `from ≤ to`), `limit` (≤100, default 50), opaque `cursor`. Input/output type variants exported.
- `src/features/finance/types.ts` — `TransactionHistoryPage` (`items` + `nextCursor`, null = end of results) and `CurrencyExpenseBreakdown`/`ExpenseCategoryShare` (per-currency category totals with presentation-only `sharePercent`).
- `src/features/finance/transactionRepository.ts` — `searchTransactions` (keyset pagination: cursor encodes last row's `date|created_at|id`; fetches `limit+1` to detect the next page; all filtering/searching in parameterized SQLite — LIKE wildcards escaped with `ESCAPE '\'`, `LOWER()` on both sides for case-insensitive description/category match; soft-deleted excluded), `getRecent(limit ≤50)` (bounded recent activity, same ordering), `getDistinctCurrencies` (`codes` + `hasUnknown`, deleted excluded).
- `src/features/finance/transactionService.ts` — `searchTransactions` resolves `this_month`/`last_month` presets to concrete Africa/Nairobi calendar bounds via `monthRange`/`shiftMonth`/`currentMonthInNairobi` (no device-timezone math); `all` ignores stray bounds; `getRecentTransactions`, `getTransactionCurrencies`, `getExpenseBreakdown(month)` — built on the existing `getExpenseTotalsForMonth` grouped aggregation (one query, integer `SUM()`, safe-integer checks, NULL currency its own group, per-currency share percentages, deterministic ordering: largest spender first, currencies ascending with unknown last).
- `src/stores/financeStore.ts` — new isolated slice: `recentTransactions`/`recentLoading`/`recentError`, `expenseBreakdown`/`breakdownLoading`/`breakdownError`, `historyCurrencies`, `historyFilters`/`historyItems`/`historyNextCursor`/`historyLoading`/`historyLoadingMore`/`historyError`/`historyLoaded`. Actions: `loadRecent`, `loadBreakdown`, `loadHistoryCurrencies`, `setHistoryFilters` (patch merge + type→category reconciliation against the fixed taxonomy + page-1 reload), `setHistorySearch`/`reloadHistory`, `loadMoreHistory` (cursor append; no-op at end). Monotonic seq guards (`breakdownSeq`/`recentSeq`/`historySeq`) drop stale responses; every transaction mutation best-effort refreshes summary + breakdown + recent + loaded history via `refreshDerivedAfterMutation` (fully non-throwing — refresh failures set per-section error channels, never fail the mutation).
- UI — `ExpenseBreakdownCard` (per-currency category totals, share %, relative-width bars — presentation only), Finance tab gains the breakdown card and a bounded "Recent transactions" section (5 newest, edit/delete preserved, "View all" → history); the old unbounded-feeling list + type chips moved to the dedicated screen. `app/transaction-history.tsx`: debounced (350 ms) search, type chips (category options reconcile to the type's taxonomy; `all` shows the deduplicated union), date presets + validated custom range (real calendar dates, end ≥ start, errors shown inline before any query), currency chips built only from persisted distinct currencies + explicit Unknown, keyset "Load more" with loading/end/error states, edit + confirmed soft-delete, pull-to-refresh, back navigation. Route registered in `app/_layout.tsx`; typed routes regenerated.
- Tests: `tests/features/finance/transactionHistory.test.ts` (25 real-SQLite tests — filters, NULL currency, date presets resolved in Nairobi time, invalid ranges rejected pre-query, case-insensitive + wildcard-safe search, soft-delete exclusion, cursor pagination with no dup/omission across >page-limit datasets, malformed cursor rejection, breakdown grouping/shares/unknown-currency/empty/invalid month), `tests/stores/financeStore.test.ts` (+13 — recent/breakdown loading, isolation, filter merge + category reconcile, cursor append, end-of-results no-op, stale-response drop, error retention, mutation refresh), `tests/components/finance/financeScreen.test.tsx` (updated for the recent section + breakdown card + View-all navigation) and `tests/components/finance/transactionHistoryScreen.test.tsx` (10 render tests — states, filters, custom-range validation, pagination, edit/delete).
- Deferred (per spec): account balances/opening balances, transfers, currency conversion, forecasting, recurring transactions, M-Pesa/bank integrations, sync worker, user-defined categories, new primary tabs, external analytics.

## 8g. Phase 2.8 delivery — verification & hardening (merged via PR #13, `75acc68`)

Hardening gate only — no new financial features, no schema change. **No migration was necessary**: the audit found no schema defect; migrations 001–006 were verified instead (see below).

### Areas audited

- **A — Data integrity:** transactions (type/category taxonomy, positive integer minor units, NULL-currency preservation, `YYYY-MM-DD` dates, idempotent soft delete), budgets (partial unique index on `month+category+currency`, soft-deleted rows don't block recreation, spending counts only matching active expenses — income and currency mismatches excluded, NULL currency never coerced to KES), savings (progress from active contributions only, contributions inherit target currency and cannot be retargeted, completed/archived targets reject contributions, oversave accurate, no phantom income/expense rows), history (SQLite-side filtering, bound params, LIKE escaping, deterministic `date DESC, created_at DESC, id ASC` ordering, keyset pagination).
- **B — Monetary correctness:** integer `SUM()` everywhere (no `TOTAL()`), `Number.isSafeInteger` validation on aggregates, per-currency grouping with NULL preserved as its own group, no currency mixing, display formatting kept out of calculations. Covered by existing engine tests plus new boundary tests (safe-integer edge, SQLite overflow propagation, negative net, zero income/expense, overspend, oversave, multi-currency).
- **C — Migrations 001–006:** runner applies each version once in order inside a transaction; failures roll back and leave `schema_migrations` consistent; released migrations untouched. New runner-level tests cover fresh install, upgrade from a populated v4 database (Phase 2.1–2.4 data) and a populated v5 database (Phase 2.6 savings data) to v6 with data preservation, idempotent re-run, and failure recovery (a failing v6 leaves the DB at v5).
- **D — Outbox atomicity:** every finance mutation writes domain row + outbox event in one `withTransaction`; existing tests force outbox failure and assert full rollback for all entity types.
- **E — Cross-feature consistency:** monotonic seq guards on all async loaders; mutation refreshes are best-effort and cannot fail the persisted mutation; per-section error channels.
- **F — Offline/lifecycle:** all finance operations are local SQLite only — no network dependency exists to audit; new test proves a closed/reopened database file recovers transactions, budgets, targets, contributions and pending outbox events (restart persistence).
- **G — Performance:** benchmarked through the real repositories on real SQLite (`tests/features/finance/financialPerformance.test.ts`) at 1k/10k/50k transactions.
- **H — UI/navigation:** existing screen/component suites cover both navigation directions, form edit/create behavior, refresh-on-return, empty/loading/error states; no UI defects found in code review. Manual device pass deferred (no emulator/device in this environment).

### Defects found and fixed

1. **`TransactionRepository.searchTransactions` accepted malformed cursors** — a cursor with empty `created_at` or `id` segments (e.g. `2026-12-01||abc`) parsed successfully and produced a silently wrong keyset boundary. Fixed: empty segments now reject the cursor (`transactionRepository.ts`).
2. **`financeStore.loadTargetDetail` lacked the stale-response guard** used by every other loader — a slow response for a previously selected target could overwrite the detail of a newer selection. Fixed: monotonic seq guard added (`financeStore.ts`), regression test in `tests/stores/savingsStore.test.ts`.

### Coverage added

- `tests/features/finance/financialHardening.test.ts` — restart persistence across a reopened DB file; summary↔breakdown↔budget consistency after edits; currency isolation edge cases; contribution lifecycle rules.
- `tests/features/finance/financialPerformance.test.ts` — query timings + `EXPLAIN QUERY PLAN` assertions + full cursor-traversal correctness at 10k rows.
- `tests/database/migrations.test.ts` — +4 runner-level tests for migrations 005/006 upgrade paths.
- `tests/stores/savingsStore.test.ts` — stale-guard regression for `loadTargetDetail`.
- `tests/helpers/sqliteAdapter.ts` — now prefers `better-sqlite3` and falls back to Node's built-in `node:sqlite` (both real SQLite) so the suite runs on machines without native build tools.

### Performance measurements (local: Windows, Node 26, in-memory SQLite via `node:sqlite`; device numbers will differ)

| Dataset     | monthly-summary | expense-breakdown | budget-envelopes | history page | history search | cursor page | savings overview |
| ----------- | --------------- | ----------------- | ---------------- | ------------ | -------------- | ----------- | ---------------- |
| 1,000 txns  | 38 ms           | 4 ms              | 8 ms             | 6 ms         | 3 ms           | 10 ms       | 3 ms             |
| 10,000 txns | 26 ms           | 17 ms             | 16 ms            | 2 ms         | 2 ms           | 36 ms       | 2 ms             |
| 50,000 txns | 243 ms          | 149 ms            | 152 ms           | 13 ms        | 12 ms          | 223 ms      | 1 ms             |

Query plans: monthly summary uses `idx_transactions_date` (temp B-tree for `GROUP BY`); history search scans with a temp B-tree for ordering — acceptable at current scale; no index added without evidence of a user-visible problem. Full 10k-row cursor traversal (96 pages) completed correctly in ~5.5 s — a bulk-scan cost, not an interactive path; per-page latency stays tens of ms. **Deferred:** re-benchmark on a physical Android device before Phase 3 if history datasets grow.

### Quality gates

- `npm run typecheck` — clean (a stale gitignored `.expo/types/router.d.ts` generated before Phase 2 routes caused 13 false errors locally; regenerated artifacts resolve it — CI unaffected).
- `npm run lint` — clean, 0 errors/warnings.
- `npm run format:check` — all Phase 2.8 files pass; 77 pre-existing files fail locally due to `core.autocrlf=true` CRLF checkout vs Prettier `endOfLine: lf` (environment artifact, unchanged from baseline; CI checks out LF).
- `npm run test:ci` — 487/487 tests pass (baseline was 470; +17 new hardening/migration/perf/store tests).

### Deferred

- Manual Android device/emulator pass (none available in this environment).
- On-device performance re-verification at 50k rows.

## 9. Exit condition

A user can record income and expenses offline, categorize them, see correct per-currency balances and monthly summaries computed from real persisted data, and every mutation is atomic with its outbox event — with the same test coverage bar as Phase 1 (repository on real SQLite, service workflows, screen + store tests, all gates green).
