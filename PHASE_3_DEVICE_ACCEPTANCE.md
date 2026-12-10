# Phase 3 — Device Acceptance Setup & Checklist

**Date:** 2026-12-10
**Status:** Environment prepared; on-device execution pending.
**Scope:** Tasks + transactions sync only. Budgets, savings targets, and contributions remain local-only.

> All API-contract scenarios are already proven by `tests/Feature/SyncAcceptanceTest.php` on `lifepilot-api` (`master` @ `89261a1`, 49/49 tests pass). This document covers only the remaining **physical two-device** gate. Do not mark unexecuted items as passed.

---

## 1. Repository state (verified 2026-12-10)

| Repo               | Branch   | HEAD      | Tree  | Remote |
| ------------------ | -------- | --------- | ----- | ------ |
| `lifepilot-mobile` | `main`   | `07b44c2` | clean | synced |
| `lifepilot-api`    | `master` | `89261a1` | clean | synced |

- Mobile CI: GitHub Actions **green** through run #76 (`3f028fc`, `7c34b02`, `07b44c2` — latter two are docs-only revisions of `PHASE_3_FINAL_REVIEW.md`).
- API CI: **none configured** — `php artisan test` locally is the only gate (49/49 pass, 851 assertions).
- Open PRs: none in either repository.

## 2. API configuration — verified live

| Check        | Result                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Server       | `php artisan serve` running, bound `0.0.0.0:8000`                                                                                   |
| Reachability | `http://192.168.100.28:8000/api/v1/auth/login` → 422 (route live, validation working) via LAN IP                                    |
| Database     | SQLite `database/database.sqlite`, all 6 migrations applied (incl. `request_fingerprint`)                                           |
| Auth         | Sanctum **token** auth (`Bearer` header); no stateful domains required for API tokens                                               |
| CORS         | `Access-Control-Allow-Origin: *` — acceptable for dev; React Native sends no `Origin` header anyway. **Tighten before production.** |

## 3. Mobile configuration

`src/constants/config.ts` resolves the API base URL:

```ts
apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8000/api/v1';
```

| Client type      | `EXPO_PUBLIC_API_URL` value                             |
| ---------------- | ------------------------------------------------------- |
| Physical device  | `http://192.168.100.28:8000/api/v1`                     |
| Android emulator | `http://10.0.2.2:8000/api/v1` (default — host loopback) |
| iOS simulator    | `http://localhost:8000/api/v1`                          |

**Launch command (PowerShell):**

```powershell
$env:EXPO_PUBLIC_API_URL="http://192.168.100.28:8000/api/v1"; npx expo start
```

(Bash: `EXPO_PUBLIC_API_URL=http://192.168.100.28:8000/api/v1 npx expo start`)

> `10.0.2.2` and `localhost` will **not** work from a physical device — they refer to the device itself/emulator host loopback. Always use the PC's LAN IP for physical devices.

**Firewall:** if the phone cannot reach the API, allow inbound TCP port 8000 in Windows Firewall (Private network profile).

## 4. Two-client setup

- **Client A & B:** two independent installations (two phones, phone + emulator, or two Expo Go profiles) on the **same test account**.
- **Client C:** a **separate account** for isolation checks.
- Both clients must use the same `EXPO_PUBLIC_API_URL`.

## 5. Device acceptance checklist

For every scenario record: preconditions, actions, expected result, actual result, PASS/FAIL, evidence (screenshots/logs).

| #   | Scenario                        | Steps                                                                       | Expected result                                                                     | Result |
| --- | ------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| 1   | Task sync A → B                 | Create/update a task on A → trigger sync → open B → pull                    | Task appears on B with same fields and revision                                     | ☐      |
| 2   | Transaction sync B → A          | Create/update an expense/income transaction on B → sync → pull on A         | Transaction appears on A; `amountMinor`/`currency` preserved                        | ☐      |
| 3   | Offline conflict resolution     | Edit the same synced record on A and B while offline → reconnect both       | Exactly one `applied`; the other gets an explicit conflict UI — no silent overwrite | ☐      |
| 4   | Tombstone propagation           | Delete a synced record on A → sync → pull on B                              | Deletion propagates; record gone on B and cannot resurrect                          | ☐      |
| 5   | Idempotent retry                | Interrupt a push (airplane mode mid-sync) or replay the same op → resync    | Status `duplicate`; no double entity or sync event                                  | ☐      |
| 6   | Pagination > 500 changes        | Generate >500 pending changes → sync → pull on the other client             | All records arrive; zero skipped or duplicated                                      | ☐      |
| 7   | Token refresh with pending ops  | Allow access token to expire with ops queued → trigger sync                 | Refresh succeeds silently; pending ops flush; no data loss                          | ☐      |
| 8   | Logout / account-switch warning | Queue pending syncable + local-only data → attempt logout or account switch | Warning dialog accurate; **cancel preserves all local data**; confirm follows spec  | ☐      |
| 9   | Cross-account isolation         | Log in as account C → attempt to view/modify A's records                    | C cannot read or modify A's data                                                    | ☐      |
| 10  | Local-only entity protection    | Create/edit budgets, savings targets, contributions                         | Never enqueued or uploaded (server returns 422 if forced)                           | ☐      |

## 6. Retained risks (do not hide)

- **No true parallel-connection concurrency test** — PHPUnit runs single-process against SQLite `:memory:`; the PK-race path is covered by same-batch duplicate and trigger-injected rollback tests only. Verify on staging/MySQL before production.
- **Task payload validation gap** — server-side strict validation exists for transactions only; task payloads remain unvalidated (flagged for follow-up, out of Phase 3 scope).
- **No API CI pipeline** — API tests run locally only; consider adding a GitHub Actions workflow.
- **CORS `Access-Control-Allow-Origin: *`** — fine for development and irrelevant to React Native, but must be restricted before production.
- Snapshot high-water read is outside a transaction (sub-millisecond race; self-corrects via revision guard on next pull).

## 7. Decision gate

Phase 3 is **contract-verified** (all automated suites + API two-client acceptance pass). It becomes **COMPLETE** only after scenarios 1–10 above are executed on real devices/emulators with recorded evidence. If any scenario fails: reproduce, identify root cause, add regression coverage, apply the smallest safe fix, rerun affected suites — no Phase 4 work until then.
