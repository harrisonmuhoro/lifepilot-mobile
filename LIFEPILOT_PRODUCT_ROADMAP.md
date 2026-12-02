# LifePilot — Product Roadmap

Approved phased development plan for LifePilot Mobile (`lifepilot-mobile`). Each phase is independently auditable, tested, and gated before dependent phases begin.

> **Numbering note:** The README's "Development Roadmap" uses older phase numbers (foundation = Phase 1, planner = Phase 2, …). This document supersedes that numbering. Mapping: old Phase 1 (foundation) is complete and hardened under **Phase 0** here; old Phases 2–5 correspond roughly to Phases 1, 2, 3, and 6 below.

---

## Phase 0 — Foundation Hardening ✅ Complete

Stabilize what exists before feature expansion.

**Scope**

- Resolve migration currency-preservation issue (migration 002 must not relabel historical USD/NULL transactions as KES; preserve original currency, KES is default for _new_ records only).
- Verify CI, dependency compatibility, and test coverage.
- Validate authentication and offline demo-mode isolation.
- Verify database migration recovery and integrity on existing and fresh installations.

**Exit condition:** Existing installations upgrade safely and all quality gates (`typecheck`, `lint`, `format:check`, `test:ci`) pass.

**Spec:** [`PHASE_0_FOUNDATION_HARDENING.md`](./PHASE_0_FOUNDATION_HARDENING.md)

---

## Phase 1 — Local Planner & Task Engine

**Scope**

- Task creation, editing, completion, deletion.
- Priority, status, due dates, filtering.
- Today / Upcoming / All / Completed views.
- Local due-date reminders via on-device notifications (delivered post-1.3.2 — see Phase 1 spec).
- Recurring tasks — **explicitly deferred** by product decision; no recurrence columns, occurrence generation, or completion history in Phase 1.
- Local SQLite repository and validation.
- Fully offline operation.

**Status:** In progress — 1.1 task engine merged (PR #1); 1.2 covered by 1.1 tests; 1.3 Planner interface merged (PR #4); 1.3.1 reliability hardening merged (PR #5); 1.3.2 reliability fixes merged (PR #6); local task reminders + native date pickers delivered via PR #14; recurrence explicitly deferred (decision recorded in Phase 1 spec); remaining: on-device exit verification.

**Implementation increments:** 1.1 task data foundation (migration 004, domain types, repository, validation, atomic outbox) → 1.2 task workflows (covered by 1.1 service-layer tests — no separate build) → 1.3 Planner interface → 1.3.1/1.3.2 reliability hardening → reminders/date-picker UX via PR #14 → recurrence **deferred by decision** (no increment scheduled) → exit verification. Habits and goals are outside Phase 1.

**Exit condition:** A user can manage daily responsibilities without internet access.

**Spec:** [`PHASE_1_PLANNER_ENGINE.md`](./PHASE_1_PLANNER_ENGINE.md)

---

## Phase 2 — Financial Engine

- Income and expense recording.
- Transaction categories (fixed taxonomy — delivered in 2.1, covers increment 2.3).
- Monthly financial summaries.
- Budget envelopes.
- ~~Available-balance calculations~~ — **blocked pending an approved opening-balance/account model**; Phase 2.4 ships net cash flow only, which is not a balance.
- Transaction history and filtering.
- Savings targets.

**Status:** In progress — 2.1 financial data foundation merged (PR #7); 2.2 income & expense management merged (PR #8); 2.3 categories covered by 2.1; 2.4 monthly calculations merged (PR #9); 2.5 budget envelopes merged (PR #10); 2.6 savings targets merged (PR #11); 2.7 finance dashboard & transaction history merged (PR #12); 2.8 verification & hardening merged (PR #13).

**Exit condition:** Financial figures are calculated from persisted transactions using correct integer minor-unit arithmetic; all screens show real data, not placeholders.

**Spec:** [`PHASE_2_FINANCIAL_ENGINE.md`](./PHASE_2_FINANCIAL_ENGINE.md)

---

## Phase 3 — Synchronization Engine

- Outbox processing.
- Background synchronization.
- Laravel API integration.
- Idempotency and duplicate prevention.
- Retry and failure recovery.
- Conflict detection and resolution.
- Tombstones and incremental pull.

**Status:** Audit complete — reconciliation & readiness report in [`PHASE_3_SYNC_ENGINE.md`](./PHASE_3_SYNC_ENGINE.md); awaiting product-owner decisions D1–D8 before implementation spec.

**Exit condition:** Offline changes synchronize reliably without data loss or duplicate financial records.

**Spec:** [`PHASE_3_SYNC_VISION.md`](./PHASE_3_SYNC_VISION.md) (vision) · [`PHASE_3_SYNC_ENGINE.md`](./PHASE_3_SYNC_ENGINE.md) (reconciliation audit)

---

## Phase 4 — Life Goals & Integrated Command Center

Major differentiation begins.

- Dedicated goals and milestones.
- Goals linked to tasks.
- Goals linked to savings targets.
- Daily and weekly planning.
- Home dashboard with live task and financial summaries.
- Progress toward personal objectives.

**Exit condition:** A user can create a goal, break it into actions, track its financial requirements, and measure progress.

---

## Phase 5 — Financially Intelligent Planner & Kenya Features

- Estimated cost of planned activities.
- Budget impact of planned purchases.
- Upcoming bill tracking.
- Cashflow forecasting.
- M-Pesa statement import (manual entry → statement import → categorized import → reconciliation → authorized APIs).
- Localized financial categories.
- Kiswahili localization groundwork.

**Exit condition:** LifePilot can explain how planned activities and financial commitments affect available resources.

---

## Phase 6 — Behavioral Intelligence & Insights

- Habit consistency.
- Task completion trends.
- Spending patterns.
- Savings progress.
- Time allocation.
- Weekly reviews.
- Data-driven recommendations.

**Exit condition:** Analytics are based on real user activity and can explain their calculations.

---

## Phase 7 — Personal AI Assistant

Future capability, gated on reliable underlying data.

- Natural-language questions about personal data.
- Goal and budget recommendations.
- Daily planning suggestions.
- Spending and habit pattern explanations.
- User-confirmed actions only — no silent consequential actions.

**Exit condition:** AI uses authorized, reliable data and cannot silently execute consequential financial or personal actions.

---

## Non-Negotiable Engineering Rules

1. **Offline-first** — local operations work without network access.
2. **Financial correctness** — integer minor units, explicit currencies, no floating-point financial math.
3. **Data integrity** — migrations preserve existing user data; historical migrations are immutable.
4. **Synchronization safety** — idempotency, conflict handling, recoverable retries.
5. **Privacy** — personal financial data is never exposed to analytics or AI without appropriate authorization.
6. **Testability** — repositories, financial calculations, sync logic, and goal calculations have automated tests.
7. **No fake metrics** — dashboards derive values from actual persisted records.

## Architecture Direction

Preserve the existing architecture; extend through feature modules introduced incrementally:

| Layer                | Responsibility                                              |
| :------------------- | :---------------------------------------------------------- |
| `app/`               | Navigation and screen composition                           |
| `src/features/*`     | Domain logic per pillar (planner, finance, goals, insights) |
| `src/database/`      | SQLite schema, migrations, repositories                     |
| `src/services/api/`  | Laravel API contracts                                       |
| `src/services/sync/` | Outbox worker and conflict resolution                       |
| `src/schemas/`       | Zod validation                                              |
| `src/stores/`        | UI, authentication, synchronization state                   |

Local-first operations are the default; the server provides account continuity, backup, and synchronization — features must not depend on the Laravel backend to function.

## Navigation Model

The five existing tabs remain primary navigation; new capabilities are absorbed into existing destinations rather than adding tabs:

- **Home** — today's overview, priorities, financial snapshot, goals.
- **Planner** — tasks, habits, scheduling, time allocation.
- **Finance** — transactions, budgets, bills, savings, forecasts.
- **Insights** — time, financial, habit, and goal performance.
- **Profile** — account, preferences, security, backups, export, settings.

Goals are reachable from Home and Planner initially; a dedicated Goals section is added only if the experience warrants it.
