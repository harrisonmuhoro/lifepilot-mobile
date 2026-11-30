# Phase 3 — Synchronization Engine (Vision)

**Status:** Planned — not started. Gate: Phase 1 (Planner/task engine) and Phase 2 (Financial Engine) data models must be stable before implementation begins.
**Depends on:** Phase 1 + Phase 2 complete; Laravel REST API + MySQL backend (to be scaffolded in 3.1).
**Roadmap ref:** `LIFEPILOT_PRODUCT_ROADMAP.md` → Phase 3

---

## 1. Objective

Make LifePilot work reliably across devices and preserve user data when the app connects to a backend — without sacrificing offline-first operation. SQLite remains the device's immediate source of truth; a network failure must never prevent a user from recording a task or financial transaction locally.

## 2. Architecture

```
LifePilot app → local SQLite write + sync_outbox entry (atomic)
                    ↓ when connectivity available
            Laravel sync API (auth · validation · authorization · conflict checks)
                    ↓
               MySQL (user data + sync metadata)
                    ↓
        Pull remote changes back into SQLite (cursor-based)
```

## 3. Proposed increments (not yet approved specs)

| Increment | Scope                                                                                         |
| --------- | --------------------------------------------------------------------------------------------- |
| 3.1       | Backend synchronization architecture and API contracts (includes scaffolding Laravel + MySQL) |
| 3.2       | Authentication and secure device registration                                                 |
| 3.3       | Outbox processing, upload and retry engine                                                    |
| 3.4       | Pull synchronization and incremental cursors                                                  |
| 3.5       | Conflict detection and resolution                                                             |
| 3.6       | Multi-device synchronization and recovery                                                     |
| 3.7       | Security, reliability and integration testing                                                 |

## 4. Backend data model (MySQL)

MySQL mirrors the local SQLite entities — it is a synced replica with tenancy, versioning and idempotency added on top. SQLite remains authoritative on-device.

### Core tables

| Table          | Mirrors               | Notes                                                   |
| -------------- | --------------------- | ------------------------------------------------------- |
| `users`        | — (new)               | id, email, password_hash, created_at                    |
| `devices`      | — (new)               | id, user_id, device_name, last_seen_at, revoked_at      |
| `tasks`        | SQLite `tasks`        | UUID id, user_id, all task fields, `version`            |
| `transactions` | SQLite `transactions` | UUID id, user_id, `amount_minor`, `currency`, `version` |
| `sync_state`   | — (new)               | per-user-device pull cursor / high-water mark           |

### Required additions vs. local schema

- **`user_id` on every entity row** — multi-tenancy; every query scoped `WHERE user_id = ?`.
- **`version` integer, incremented per update** — conflict-detection primitive; clients send the version their edit was based on. Prefer this over timestamp comparison (cross-device clock skew).
- **`updated_at` + `deleted_at`** — already in local schema; soft deletes propagate identically.
- **Idempotency** — outbox record ID or a `client_mutation_id` column; retried uploads must not duplicate records or financial transactions.

### What is NOT stored server-side

- The `sync_outbox` itself (device-local queue state).
- Local UI state, filters, drafts.
- Secrets in plaintext (hashed tokens/passwords only).

## 5. Sync flow

- **Push:** drain `sync_outbox` → `POST /api/sync/push` batches of `{entity_type, entity_id, operation, payload, version, client_mutation_id}`. Server upserts transactionally, returns per-record results.
- **Pull:** client sends cursor → `GET /api/sync/pull?since=...` returns changed records + tombstones. Never full-table dumps.
- **Payload contract:** current `TaskOutboxPayload` is versioned (`{version:1, entity, task}`); Phase 3 needs a generic envelope so finance records use the same pipeline.

## 6. Non-negotiable requirements

- Idempotent API operations — retries must not duplicate records or transactions.
- Atomic local writes — record change + outbox event succeed or fail together (already implemented and tested).
- Per-user data isolation — no cross-user leakage.
- Cursor-based incremental sync, not full downloads.
- Safe retry with backoff and recovery after app restarts.
- Conflict resolution that never silently overwrites financial data — for money, prefer immutable entries + reversal records over last-write-wins; conflicts need an auditable resolution path.
- Soft-deleted records must synchronize correctly.
- Secure token storage and refresh/revocation handling.
- Timezone-aware sync metadata.

## 7. Out of scope for Phase 3

- AI assistant, advanced financial analytics, habit engine, recurring-task engine, notification system, WebSocket/real-time infrastructure.

## 8. Existing foundation (already merged)

- `sync_outbox` table + `SyncOutboxRepository` (enqueue/status/retry primitives).
- Every task mutation enqueues an outbox record atomically inside `withTransaction` (Phase 1.1, PR #1) — proven by real-SQLite rollback tests.
- `synced` flag + `deleted_at` soft-delete semantics in local schema.
- Currency integrity (`amount_minor` INTEGER, preserved currency codes) from Phase 0.1/003.

## 9. Open questions for 3.1

- Laravel app location: new repo vs. monorepo folder.
- Generic outbox envelope shape covering tasks + transactions.
- Whether financial records are immutable-append (void/reversal) vs. editable — decides the conflict model.
- Auth scheme: Sanctum tokens vs. Passport; refresh-token rotation policy.
- Server-side outbox/idempotency table design.
