# Phase 1.3 — Planner Interface Implementation Specification

**Status:** Delivered — merged via PR #4 (`b5b9840`); hardened via PRs #5 and #6. This document is retained as the increment's historical spec; current Phase 1 status lives in `PHASE_1_PLANNER_ENGINE.md`.
**Depends on:** Phase 1.1 merged (PR #1) — `TaskService`/`TaskRepository`/migration 004 on `main`.
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 1, increment 1.3.
**Parent spec:** `PHASE_1_PLANNER_ENGINE.md` §3.3–3.4, §4 (Phase 1.3 criteria).

---

## 1. Objective

Wire the existing Planner tab to the merged task engine so a user can create, view, complete, edit and delete tasks fully offline. No fake data; every list reflects real SQLite state.

## 2. Scope

**In scope**

- Real task list on `app/(tabs)/planner.tsx` for all four filters (Today / Upcoming / All Tasks / Completed).
- Create and edit task flow via a modal screen.
- Complete (checkbox), reopen (completed view), soft-delete with confirmation.
- Planner UI state via a Zustand store (§3.3 of parent spec — now justified: filters + mutations + refresh across screens).
- Centralized `Africa/Nairobi` "today" calculation in `src/utils/dates.ts`.
- Component-level tests for new presentational components and date utils.

**Out of scope** (unchanged from parent spec)

- Recurrence, reminders/notifications, habits, goals, time-of-day.
- Server sync, outbox processing, any network calls.
- Home screen task counts (Phase 4 dashboard concern; placeholder audit already maps it).
- Swipe gestures / new gesture libraries — use tap + explicit actions only.
- New native dependencies (no datetimepicker package — see §5.3).

## 3. Design decisions

### 3.1 Data access

`getDatabase()` (`src/database/sqlite.ts`) returns a singleton `SQLiteDatabase`. The planner store lazily constructs `TaskRepository` + `TaskService` from it — no prop drilling, no duplicate connections, consistent with the constructor-injection pattern.

### 3.2 State — `src/stores/plannerStore.ts` (new, Zustand)

State: `tasks: Task[]`, `view: TaskListView`, `isLoading`, `error: string | null`.

Actions (all async, all route through `TaskService`):

- `loadTasks()` — resolves `today` via `todayInNairobi()`, calls `service.list({view, today})`.
- `createTask(input)` / `updateTask(id, input)` — then `loadTasks()` to refresh.
- `completeTask(id)` / `reopenTask(id)` / `deleteTask(id)` — same refresh pattern.
- `setView(view)` — updates view and reloads.
- Store exposes `service` lazily; DB init errors surface as `error` state → `ErrorState` component.

Refresh on screen focus: `planner.tsx` uses `useFocusEffect` (expo-router) to call `loadTasks()` — returning from the form modal always shows fresh data. No polling, no subscriptions needed in 1.3.

### 3.3 "Today" — `src/utils/dates.ts`

Add pure, unit-tested helpers:

- `todayInNairobi(): string` — `YYYY-MM-DD` in `Africa/Nairobi` via `Intl.DateTimeFormat` (`en-CA` locale gives ISO-order output). Nairobi is UTC+3 year-round (no DST), but using `Intl` keeps it correct regardless.
- `addDays(isoDate, n): string` — calendar arithmetic for Tomorrow/Next-week presets (pure, no `Date` UTC pitfalls: parse components, use `Date.UTC` for math, format back).
- `formatDueDate(isoDate): string` — human label ("Today", "Tomorrow", "Dec 5", "Overdue") for list rows. Overdue = due date < today and task not completed.

### 3.4 Task list UI — `app/(tabs)/planner.tsx`

Replace the static `EmptyState`-only body with:

- **Filter chips** — existing row kept; `onPress` now calls `store.setView()`.
- **List** — `FlatList`/`ScrollView` of `TaskRow` components inside `ScreenLayout`.
- **`src/components/planner/TaskRow.tsx`** (new, presentational, pure props):
  - Completion checkbox (tap → `onComplete`) — `CheckSquare`/`Square` lucide icons.
  - Title (strikethrough + muted when completed), priority `Badge`, formatted due date.
  - Tap row → `onEdit`; completed-view rows show a "Reopen" affordance; all rows expose delete via `Alert.alert` confirmation (RN built-in, no deps).
- **States**: `LoadingState` while loading, `ErrorState` on failure, `EmptyState` per-filter copy ("No tasks due today", etc.) with the Schedule action wired to create.

### 3.5 Create/Edit — `app/task-form.tsx` (new root modal screen)

- Registered in `app/_layout.tsx` `Stack` with `presentation: 'modal'` — a root-level screen, **not** inside `(tabs)` (files there become tab screens).
- Route params: none for create; `?id=<uuid>` for edit (prefilled from `service.getById`).
- Fields (reusing `FormInput`, `Button`, theme):
  - **Title** — required, trimmed (schema enforces).
  - **Description** — optional multiline.
  - **Priority** — four chips: Low / Medium / High / Urgent.
  - **Due date** — chip presets `No date` / `Today` / `Tomorrow` / `Next week` + optional custom `YYYY-MM-DD` `FormInput` validated by `isoDateSchema`. ⚠️ _Decision point:_ no date-picker dependency exists and adding `@react-native-community/datetimepicker` means a native module + config plugin. Presets + validated text input covers v1 offline needs; a real picker can come later without schema changes.
- Submit → `store.createTask`/`updateTask` → `router.back()`. Validation errors shown inline via `formatValidationError`; DB errors via alert/inline error text.
- Edit mode of a completed task: allowed (updates fields only — status unchanged; completion managed via complete/reopen actions).

### 3.6 Wiring

- Header `+` button and `EmptyState` action → `router.push('/task-form')`.
- `TaskRow` edit → `router.push({ pathname: '/task-form', params: { id } })`.
- Delete → `Alert.alert` confirm → `store.deleteTask`.

## 4. Files

```text
NEW  src/utils/dates.ts                    (+ helpers, pure)
NEW  src/stores/plannerStore.ts            (zustand)
NEW  src/components/planner/TaskRow.tsx    (presentational)
NEW  app/task-form.tsx                     (modal screen)
MOD  app/_layout.tsx                       (register modal screen)
MOD  app/(tabs)/planner.tsx                (wire list + filters + actions)
NEW  tests/utils/dates.test.ts             (Nairobi today, addDays, formatDueDate)
NEW  tests/components/planner/TaskRow.test.tsx
NEW  tests/stores/plannerStore.test.ts     (store actions w/ injected service or sqlite adapter)
MOD  PHASE_1_PLANNER_ENGINE.md / ROADMAP   (status updates after verification)
```

No migrations. No new dependencies. No changes under `src/features/planner/` (engine is done).

## 5. Testing

- `dates.test.ts` — `todayInNairobi` format/validity, `addDays` month/year boundaries, `formatDueDate` overdue/today/tomorrow/future labels.
- `TaskRow.test.tsx` — renders title/priority/due date; completed styling; callback props fire (react-test-renderer, matching `tests/components/common.test.tsx` conventions).
- `plannerStore.test.ts` — actions call service correctly and refresh state; error path sets `error`. Use the shared `tests/helpers/sqliteAdapter.ts` + real migrations for an honest integration test where practical.
- Manual verification checklist (documented in PR): create → appears in Today; complete → moves to Completed; edit → persists; delete → gone everywhere; airplane-mode create works.

## 6. Acceptance criteria (maps to parent spec §4 Phase 1.3)

- [ ] Planner filters return correct task sets from real SQLite (Today/Upcoming/All/Completed).
- [ ] Create/edit/complete/reopen/delete work fully offline (manual airplane-mode check documented).
- [ ] No fake/placeholder data on Planner; all four empty states have real per-filter copy.
- [ ] `Africa/Nairobi` today is centralized in `dates.ts` — no per-screen timezone math.
- [ ] `typecheck`, `lint`, `format:check`, `test:ci` pass; CI green on PR.
- [ ] README roadmap checkbox updated only if Phase 1 fully exits (1.4 pending — likely stays unchecked).

## 7. Risks

| Risk                                           | Mitigation                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Store holds stale list after external mutation | `useFocusEffect` reload on every focus; mutations always reload after write                     |
| `getDatabase` called before migrations finish  | Store lazily awaits `getDatabase()`; `useAppInit` already gates the tab tree on `isInitialized` |
| Date-picker gap frustrates users               | Presets + validated custom input for v1; picker is additive later                               |
| Modal route conflicts with tabs                | Root-level `app/task-form.tsx` + explicit `Stack.Screen` registration                           |
