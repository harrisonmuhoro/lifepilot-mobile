# Phase 2 — Financial Engine (Vision)

**Status:** In progress — Phase 2.1 (financial data foundation) merged via PR #7 (`8187d65`). Remaining increments 2.2–2.8 not started; each requires its own spec + approval before build, matching the Phase 1 pattern.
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

## 4. Proposed increments (not yet approved)

| Increment | Scope                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| 2.1       | Financial data foundation: domain types, `TransactionRepository`, `TransactionService`, request schemas, outbox |
| 2.2       | Income and expense management: record/edit/soft-delete transactions, transaction form UI                        |
| 2.3       | Transaction categories: predefined category set + validation (custom categories deferred pending decision)      |
| 2.4       | Balance calculations and monthly summaries: per-currency totals, month-to-date income/expense                   |
| 2.5       | Budget envelopes: per-category monthly spending limits                                                          |
| 2.6       | Savings targets: named goals with target amount + target date                                                   |
| 2.7       | Financial dashboard and transaction history: real balances, filterable transaction list                         |
| 2.8       | Financial engine verification: edge cases, migration safety, offline checklist, Phase 2 exit                    |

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
6. **Multi-currency display** — per-currency totals only; never combine currencies without an implemented, disclosed conversion. Historical NULL currency preserved as unknown.

## 8. Phase 2.1 delivery (merged via PR #7, merge commit `8187d65`)

- `src/features/finance/types.ts` — `Transaction` domain model (camelCase), `TransactionRow`, `transactionRowToDomain` (NULL currency preserved), `TransactionListOptions`, versioned `TransactionOutboxPayload`.
- `src/features/finance/transactionRepository.ts` — `create` (UUID, timestamps, `synced=0`, atomic INSERT + outbox CREATE inside `withTransaction`), `getById` (soft-delete aware), `list` (type/category/currency/date-range filters, `ORDER BY date DESC, created_at DESC`, bounded `LIMIT` default 200 / max 500). Update/delete/reversal deliberately not implemented — deferred per §7.2/§7.4.
- `src/features/finance/transactionService.ts` — validation boundary + `formatTransactionError`.
- `src/schemas/financeSchemas.ts` — `transactionTypeEnum` narrowed to income/expense; `amountMinorSchema` (positive safe-integer minor units); `INCOME_CATEGORIES`/`EXPENSE_CATEGORIES` + per-type enums; `transactionCreateSchema` (strict discriminated union — category must match type); `transactionListOptionsSchema`; `transactionSchema` tightened to calendar-valid dates and normalized uppercase currency.
- **No migration** — existing `transactions` table already satisfies 2.1.
- Tests: `tests/features/finance/transactionEngine.test.ts` (real SQLite: creation/outbox payload, retrieval, NULL currency, all filters, soft-delete exclusion, atomic rollback on outbox/write failure, PK duplicate rejection) + schema suite extended (category-type matching, transfer rejection, safe-integer bound, currency normalization, list-option bounds).

## 9. Exit condition

A user can record income and expenses offline, categorize them, see correct per-currency balances and monthly summaries computed from real persisted data, and every mutation is atomic with its outbox event — with the same test coverage bar as Phase 1 (repository on real SQLite, service workflows, screen + store tests, all gates green).
