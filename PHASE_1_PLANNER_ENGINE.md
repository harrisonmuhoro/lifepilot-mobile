# Phase 1 — Local Planner & Task Engine Specification

**Status:** In progress — Phase 1.1 (local task engine foundation) implemented on `feature/phase-1.1-task-engine`, pending PR review and green CI.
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
- `app/(tabs)/planner.tsx` — filter chips (Today / Upcoming / All Tasks / Completed) and empty state; **Add Task button and empty-state action are not wired** (`onAction={() => {}}`).
- `withTransaction`, `generateUUID`, `getDatabase` helpers.

**Delivered in Phase 1.1** (`feature/phase-1.1-task-engine`):

- `src/features/planner/` — `types.ts`, `taskRepository.ts`, `taskService.ts`.
- Migration `004_task_completion_metadata` adds `completed_at`; historical migrations untouched.
- CRUD + complete/reopen/soft-delete with atomic `sync_outbox` enqueue (uppercase `CREATE|UPDATE|DELETE`, full camelCase task snapshot, schema-versioned payload).
- Deterministic Today/Upcoming/All/Completed filters with caller-supplied local date.
- Calendar-valid `YYYY-MM-DD` validation; strict create/update schemas (no status on create; partial updates reject empty payloads and immutable fields).

**Remaining gaps:**

- No task screens (create/edit), no wired task list UI, no planner store.
- Schema lacks: time-of-day, recurrence fields, habit linkage. `due_date` is date-only `YYYY-MM-DD`.
- Recurrence and reminders deferred to Phase 1.4 pending explicit behavior definitions.
- No habit model at all (habits are named in the pillar but have no schema; deferred to Phase 6).

## 3. Scope

### 3.1 Schema (new migration — `004`, subject to registry check)

Historical migrations are immutable; all changes go in a new numbered migration. **Migration `003` is already taken** by `transaction_currency_integrity` (Phase 0.1) — Planner's schema changes must use `004` (or the next free version at implementation time; check `src/database/migrations/index.ts`).

Minimum additions to `tasks`:

- `completed_at TEXT NULL` — timestamp of completion (enables streaks/completion-rate analytics later).
- Recurrence support: decide between (a) `recurrence_rule TEXT NULL` (RRULE-lite or custom enum: `daily|weekly|monthly` + interval) vs (b) deferred to a later phase. **Recommendation:** include a simple `recurrence` TEXT column now (`none|daily|weekly|monthly`) plus `recurrence_interval INTEGER DEFAULT 1` to avoid a second migration; full RRULE can come later.
- Optional: `reminder_at TEXT NULL` for local notifications groundwork (expo-notifications already a dependency). Can defer if it expands scope.

Keep `due_date` as `YYYY-MM-DD`; do not add time-of-day unless required — revisit in Phase 5 (time allocation).

### 3.2 Domain & data layer

New module `src/features/planner/`:

- `types.ts` — `Task` domain type (camelCase), mapping to/from snake_case rows.
- `taskRepository.ts` — `TaskRepository` class following the `SyncOutboxRepository` constructor-injected `SQLiteDatabase` pattern:
  - `create`, `update`, `complete`, `reopen`, `delete` (soft delete via `deleted_at`), `list(filter)`, `getById`.
  - Every mutation writes the entity change **and** enqueues a `sync_outbox` record (`entity_type='task'`, `operation='create|update|delete'`) inside `withTransaction` so local write + outbox enqueue are atomic.
  - Mark `synced = 0` on local mutation.
- `taskService.ts` or store — thin orchestration; UI never touches SQL directly.

Validation: all inputs through `taskSchema` (Zod) before repository calls; extend schema for recurrence/completedAt as added.

### 3.3 State

- New Zustand store `src/stores/plannerStore.ts` (or `src/features/planner/store.ts`) for UI state: active filter, loading/error, optimistic task list.
- Local task list is **not** TanStack Query territory (it's local-first, not server cache); Query integration comes in Phase 3.

### 3.4 UI (`app/(tabs)/planner.tsx` + new screens)

- Wire the header `+` button and `EmptyState` action to open a create-task sheet/screen.
- Task list rendering per active filter:
  - **Today** — tasks due today + overdue pending tasks.
  - **Upcoming** — tasks with `due_date > today`, ordered ascending.
  - **All Tasks** — all non-deleted, non-archived.
  - **Completed** — `status='completed'` (optionally within a recent window).
- Task row: title, priority badge, due date, complete checkbox (tap → `complete()`), swipe or long-press → edit/delete (match existing component conventions; no new gesture libs without justification).
- Create/Edit screen (`app/(tabs)/planner/` sub-route or modal per Expo Router conventions): title, description, priority selector, due date picker, recurrence selector.
- Date handling: all dates via `Africa/Nairobi` local day boundaries; store `YYYY-MM-DD` derived from local time, never UTC-shifted.
- Empty states remain for genuinely empty filters; no placeholder/fake data anywhere.

### 3.5 Habits

Habits are in the pillar but have no schema. **Phase 1 decision:** either (a) implement a minimal `habits` table + daily check-off now, or (b) explicitly defer to Phase 6 (behavioral intelligence) and record the deferral in this spec. Recommendation: **defer** — habits without goals/insights add little standalone value and expand Phase 1 significantly.

## 4. Acceptance Criteria

- [ ] Migration `004` adds required columns; fresh install and upgrade paths tested.
- [ ] `TaskRepository` CRUD + soft delete covered by unit tests (better-sqlite3 test harness already in devDependencies).
- [ ] Every mutation enqueues a `sync_outbox` row atomically; outbox payload contains full entity snapshot.
- [ ] All inputs validated by Zod; invalid input rejected before DB write.
- [ ] Planner screen: filters return correct task sets (Today/Upcoming/All/Completed) with tests or verified manual checklist.
- [ ] Create/edit/complete/delete flows work fully offline (airplane-mode verification).
- [ ] No fake/placeholder data on Planner.
- [ ] `typecheck`, `lint`, `format:check`, `test:ci` pass.
- [ ] README roadmap checkbox updated.

## 5. Out of Scope

- Server sync of tasks (Phase 3), reminders/notifications scheduling (can land with `reminder_at` groundwork but scheduling UI deferred), goals linkage (Phase 4), habit engine (deferred per §3.5), time-of-day scheduling (Phase 5).

## 6. Risks

| Risk                                                        | Mitigation                                                                                           |
| :---------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| Recurrence semantics get complicated (month-end, timezones) | Ship simple daily/weekly/monthly interval only; document limits                                      |
| Outbox payload drift vs entity schema                       | Single source of truth: serialize the domain `Task`, version payload if shape changes                |
| Date boundary bugs (UTC vs Nairobi)                         | Centralize "today" in one util (`src/utils/dates.ts`) using local timezone; unit-test boundary cases |
| Scope creep into habits/goals                               | Explicit deferrals in §3.5 and §5; gate review before merge                                          |
