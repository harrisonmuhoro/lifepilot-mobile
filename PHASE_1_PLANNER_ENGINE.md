# Phase 1 — Local Planner & Task Engine Specification

**Status:** In progress — Phase 1.1 (task engine) merged via PR #1; Phase 1.3 (Planner interface) merged via PR #4 (`b5b9840`); Phase 1.3.1 reliability hardening merged via PR #5 (`8d036fe`); Phase 1.3.2 reliability fixes merged via PR #6 (`7c4806a`). Phase 1.2 covered by 1.1 tests. Local due-date reminders and native date pickers delivered via PR #14 (`4df1c0b`). **Recurrence is explicitly deferred by product decision** — no recurrence implementation is planned for Phase 1. Phase 1 exit verification (on-device checklist) outstanding.
**CI verification:** GitHub Actions run [`46502796001`](https://github.com/harrisonmuhoro/lifepilot-mobile/actions/runs/46502796001) on the merge commit completed with all steps successful — install, TypeScript, ESLint, Prettier, Jest (134 tests). Independently confirmed via `gh run view`.
**Depends on:** Phase 0 complete (foundation hardened, quality gates green)
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 1

---

## 1. Objective

A user can fully manage daily responsibilities — create, edit, complete, delete, schedule, and filter tasks — with zero network access. All data persists in local SQLite and is queued for future sync via the existing outbox.

## 2. Current State

**Exists:**

- `tasks` table (migration 001): `id TEXT PK`, `title`, `description`, `status` (`pending|in_progress|completed|archived`), `priority` (`low|medium|high|urgent`), `due_date`, `synced`, `created_at`, `updated_at`, `deleted_at`. Indexes on `status` and `due_date`.
- Zod schemas: `src/schemas/taskSchemas.ts` (`taskSchema`, `taskPriorityEnum`, `taskStatusEnum`).
- `SyncOutboxRepository` — enqueue/status/retry primitives ready for task mutations.
- `app/(tabs)/planner.tsx` — wired Planner dashboard (PR #4): filter chips backed by the store, real task list, per-filter empty/loading/error states, task count, pull-to-refresh.
- `app/task-form.tsx` — modal create/edit screen (PR #4).
- `src/stores/plannerStore.ts` + `src/components/planner/TaskRow.tsx` — UI state and task card (PR #4).
- `withTransaction`, `generateUUID`, `getDatabase` helpers.

**Delivered in Phase 1.1** (merged into `main` via PR #1, merge commit `6d948d1`):

- `src/features/planner/` — `types.ts`, `taskRepository.ts`, `taskService.ts`.
- Migration `004_task_completion_metadata` adds `completed_at`; historical migrations untouched.
- CRUD + complete/reopen/soft-delete with atomic `sync_outbox` enqueue (uppercase `CREATE|UPDATE|DELETE`, full camelCase task snapshot, schema-versioned payload).
- Deterministic Today/Upcoming/All/Completed filters with caller-supplied local date.
- Calendar-valid `YYYY-MM-DD` validation; strict create/update schemas (no status on create; partial updates reject empty payloads and immutable fields).

**Delivered in Phase 1.3** (merged via PR #4, merge commit `b5b9840`):

- Functional Planner UI fully offline: real lists per filter, create/edit modal, complete/reopen, confirmed soft-delete, mutation error alerts, duplicate-mutation guard (`isMutating`), `Africa/Nairobi` today computed per render (no stale-midnight bug).
- `src/utils/dates.ts` — `todayInNairobi`, `addDays`, `formatDueDate`.

**Delivered in Phase 1.3.1** (merged via PR #5, merge commit `8d036fe`):

- Mutation failures surface `Alert.alert` instead of being swallowed; `isMutating` disables row actions.
- `todayInNairobi()` no longer indefinitely memoized in Planner/task-form.
- `resolveDueDate` rejects blank/invalid custom dates instead of silently meaning "No date".

**Delivered in Phase 1.3.2** (merged via PR #6, merge commit `7c4806a`):

- `useNairobiToday` hook: reactive Nairobi date via interval + `AppState` foreground check; Planner refetches when the calendar day rolls over.
- `plannerStore` separates a persisted mutation from a subsequent list-refresh failure (no false "action failed", no duplicate-create risk on retry) and logs mutation failures with operation context.

**Delivered post-1.3.2** (merged via PR #14, merge commit `4df1c0b`):

- **Local task reminders** — `src/services/notifications/taskReminders.ts` schedules an on-device `expo-notifications` alert at 09:00 device-local on each pending task's due date. `plannerStore` reconciles scheduled notifications against the persisted task list on dashboard/planner loads and after every task mutation (reschedule on due-date change, cancel on complete/delete). Permission is requested once; denial disables reminders without breaking task workflows. Channel creation failure (Expo Go native NPE) degrades gracefully to the default channel. Reminder firing itself is **not yet verified on a physical device** — automated tests cover the scheduling/diff logic only.
- **Native date pickers** — `src/components/forms/DateField.tsx` wraps `@react-native-community/datetimepicker`; applied to task due date and all finance date fields. Manual `YYYY-MM-DD` typing removed.
- **Dashboard real data** — Home tab metrics (today's focus, per-currency net cash flow, productivity) and agenda derive from persisted records; "Add Priority" opens the task form.
- **Adaptive layouts** — responsive metric cards, bottom safe-area edge, keyboard avoidance on auth screens.

**Remaining gaps:**

- Schema lacks: habit linkage. `due_date` is `YYYY-MM-DD` with optional `due_time` `HH:MM` (migration 007).
- Recurrence: **deferred by explicit product decision** (see §3.1 and §5) — not an oversight; no Phase 1 increment will implement it.
- Reminders cover local notifications only; email/SMS reminders require the Phase 3 backend and are out of scope.
- No habit model at all (habits are named in the pillar but have no schema; deferred to Phase 6).
- Phase 1 exit verification (incl. on-device offline + notification checks) outstanding — see §4.

## 3. Scope

### 3.1 Schema (new migrations — next free version at implementation time)

Historical migrations are immutable; all changes go in a new numbered migration. Check `src/database/migrations/index.ts` for the next free version — `003` is `transaction_currency_integrity` (Phase 0.1) and `004_task_completion_metadata` is delivered (Phase 1.1).

Schema additions are delivered **per increment**:

- **Phase 1.1 (done):** `completed_at TEXT NULL` — timestamp of completion (enables streaks/completion-rate analytics later). Delivered via migration `004_task_completion_metadata`.
- **Phase 1.4 — recurrence (deferred by decision):** **Approved decision (final): recurring tasks are deferred to a later phase.** No recurrence columns (`recurrence_rule`/interval), occurrence generation, completion history, or recurrence UI will be added in Phase 1. A future phase may add them via a new migration without cost to current data. Local reminders were delivered separately via PR #14 and are **not** part of this deferral.
- **Due time (approved override):** `due_time TEXT NULL` (24-hour `HH:MM`) added via migration `007_task_due_time`. This overrides the earlier "time-of-day deferred to Phase 5" note — scoped to the task due time only; broader scheduling/time allocation remains Phase 5. Reminders fire at the chosen time (fallback 09:00); past due dates/times are rejected at the form layer.

Keep `due_date` as `YYYY-MM-DD`.

### 3.2 Domain & data layer

New module `src/features/planner/`:

- `types.ts` — `Task` domain type (camelCase), mapping to/from snake_case rows.
- `taskRepository.ts` — `TaskRepository` class following the `SyncOutboxRepository` constructor-injected `SQLiteDatabase` pattern:
  - `create`, `update`, `complete`, `reopen`, `delete` (soft delete via `deleted_at`), `list(filter)`, `getById`.
  - Every mutation writes the entity change **and** enqueues a `sync_outbox` record (`entity_type='task'`, `operation='CREATE|UPDATE|DELETE'`) inside `withTransaction` so the read, write and enqueue are atomic.
  - Mark `synced = 0` on local mutation.
- `taskService.ts` or store — thin orchestration; UI never touches SQL directly.

Validation: all inputs through `taskSchema` (Zod) before repository calls; extend schema for recurrence/completedAt as added.

### 3.3 State

- New Zustand store `src/stores/plannerStore.ts` (or `src/features/planner/store.ts`) for UI state: active filter, loading/error, optimistic task list.
- Local task list is **not** TanStack Query territory (it's local-first, not server cache); Query integration comes in Phase 3.

### 3.4 UI (`app/(tabs)/planner.tsx` + new screens) — Phase 1.3 scope

> This section describes Phase 1.3 work. Phase 1.1 delivered only the domain/data layer; the Planner screen was unwired until 1.3 — it is now wired and merged (PR #4), with reliability hardening in 1.3.1 (PR #5) and 1.3.2.

- Wire the header `+` button and `EmptyState` action to open a create-task sheet/screen.
- Task list rendering per active filter:
  - **Today** — tasks due today + overdue pending tasks.
  - **Upcoming** — tasks with `due_date > today`, ordered ascending.
  - **All Tasks** — all non-deleted, non-archived.
  - **Completed** — `status='completed'` (optionally within a recent window).
- Task row: title, priority badge, due date, complete checkbox (tap → `complete()`), swipe or long-press → edit/delete (match existing component conventions; no new gesture libs without justification).
- Create/Edit screen (`app/(tabs)/planner/` sub-route or modal per Expo Router conventions): title, description, priority selector, due date picker. (Recurrence selector deferred to Phase 1.4.)
- Date handling: all dates via `Africa/Nairobi` local day boundaries; store `YYYY-MM-DD` derived from local time, never UTC-shifted.
- Empty states remain for genuinely empty filters; no placeholder/fake data anywhere.

### 3.5 Habits

Habits are in the pillar but have no schema. **Approved decision: deferred to Phase 6** (behavioral intelligence). Habits without goals/insights add little standalone value and would expand Phase 1 significantly. No habit tables or check-off logic in any Phase 1 increment.

## 4. Acceptance Criteria

Criteria are grouped by increment. An increment is complete only when its own criteria pass **and** CI is green on its PR.

### Phase 1.1 — Task data foundation (merged via PR #1)

- [x] Migration `004` adds `completed_at`; fresh install and upgrade paths tested; historical migrations unchanged.
- [x] `TaskRepository` CRUD + complete/reopen/soft delete covered by unit tests on real SQLite (better-sqlite3 harness).
- [x] Every mutation enqueues a `sync_outbox` row atomically inside one transaction; payload contains the full camelCase task snapshot (schema-versioned).
- [x] All inputs validated by Zod before DB write; calendar-valid dates; strict create/update schemas.
- [x] Rollback proven with real SQLite for all five mutation paths (create, update, complete, reopen, delete).
- [x] `typecheck`, `lint`, `format:check`, `test:ci` pass; CI green on PR.

### Phase 1.2 — Task workflows — covered by Phase 1.1 delivery

Audit finding (post-merge review): the scoped criterion — _create/edit/complete/reopen/delete flows verified end-to-end at the service layer_ — is already satisfied by the merged 1.1 implementation. `tests/features/planner/taskEngine.test.ts` exercises every workflow through `TaskService` → `TaskRepository` → real SQLite, including idempotent transitions, soft delete, filtering, validation rejections, and atomic outbox rollback for all five mutation paths. No separate 1.2 build is required; building another service layer would duplicate existing code.

- [x] create/edit/complete/reopen/delete flows verified at the service layer — evidence: `taskEngine.test.ts` (30 tests, merged via PR #1).
- [ ] Residual end-to-end confirmation (real device / airplane mode) folds into the Phase 1.3 offline-verification criterion below.

### Phase 1.3 — Planner interface (merged via PR #4)

- [x] Planner screen filters return correct task sets (Today/Upcoming/All/Completed) — verified by store integration tests on real SQLite.
- [x] Create/edit/complete/reopen/delete flows implemented and tested at screen + store + real-SQLite levels; manual airplane-mode verification still recommended on-device.
- [x] No fake/placeholder data on Planner; per-filter empty states implemented.
- [ ] README roadmap checkbox updated (deferred to Phase 1 exit — Phase 1.4 pending).

### Phase 1.4 — Recurrence (deferred by product decision; reminders delivered via PR #14)

- [x] **Decision recorded:** recurring tasks deferred to a later phase — no occurrence-history model, no recurrence schema, no recurrence UI in Phase 1.
- [x] Local reminders delivered via PR #14 — scheduling/reconciliation logic covered by `tests/services/taskReminders.test.ts` (10 tests).
- [ ] Reminder firing and permission-denied behavior verified on a physical device (acceptance checklist, §4 phase-level).

### Phase-level (all increments)

- [ ] `typecheck`, `lint`, `format:check`, `test:ci` pass on every PR — green on PRs #1–#6, #14 and the merged `main`.
- [ ] On-device acceptance: create/edit/complete/reopen/soft-delete tasks, reminder fires at 09:00 on due date, permission-denied path, persistence across restart, airplane-mode operations — **not yet performed; required before Phase 1 closure.**

## 5. Out of Scope

- Server sync of tasks — Phase 3.
- Recurring tasks — deferred to a later phase by explicit product decision (no Phase 1 increment).
- Email/SMS reminders — require the Phase 3 backend; local on-device notifications are the Phase 1 delivery (PR #14).
- Habits — Phase 6, deferred (§3.5).
- Goals integration — Phase 4.
- Time-of-day scheduling — Phase 5.

## 6. Risks

| Risk                                                        | Mitigation                                                                                           |
| :---------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| Recurrence semantics get complicated (month-end, timezones) | Ship simple daily/weekly/monthly interval only; document limits                                      |
| Outbox payload drift vs entity schema                       | Single source of truth: serialize the domain `Task`, version payload if shape changes                |
| Date boundary bugs (UTC vs Nairobi)                         | Centralize "today" in one util (`src/utils/dates.ts`) using local timezone; unit-test boundary cases |
| Scope creep into habits/goals                               | Explicit deferrals in §3.5 and §5; gate review before merge                                          |
