# Phase 3 Sync Implementation Guardrails

This note records the approved boundaries for the LifePilot Mobile Phase 3 synchronization work. The phase specification remains the source of truth for detailed acceptance criteria.

## Scope

- Synchronize tasks and transactions only.
- Keep synchronization foreground-only; background scheduling is out of scope for this phase.
- Do not expand synchronization to budgets, savings targets, or other entities without explicit scope approval.

## Required integrity rules

- Use server-controlled revisions for synchronized records.
- Reject stale writes atomically rather than allowing a check/write race.
- Require explicit idempotency keys for retried operations.
- Define and enforce the authentication-token lifecycle.
- On confirmed logout, wipe the account's synchronized local data according to the approved logout policy.

## Implementation discipline

- Treat the local outbox as pending work, not proof that a change reached the server.
- Preserve local data integrity when requests fail or conflict; do not silently apply last-write-wins to financial records.
- Add tests for retries, stale revisions, logout cleanup, and partial/network failures before considering sync complete.

This document is a concise implementation checklist, not evidence that these behaviors are already implemented or tested.
