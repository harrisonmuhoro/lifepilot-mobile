# lifepilot-api — Repository Setup Plan (Phase 3, D1)

**Status:** Plan + observed local state. No remote exists yet; nothing below invents a URL, credential, or deployment target.
**Companion spec:** `PHASE_3_SYNC_SPEC.md` (mobile repo) defines the API contract this repo implements.

---

## 1. Repository identity

| Item         | Value                                                                           |
| ------------ | ------------------------------------------------------------------------------- |
| Name         | `lifepilot-api`                                                                 |
| Type         | Laravel API-only application (no frontend assets, no Blade views needed)        |
| Local path   | `D:\wamp64\www\lifepilot\lifepilot-api` (sibling of `lifepilot-mobile`)         |
| Remote       | `https://github.com/harrisonmuhoro/lifepilot-api` (private, created 2026-12-04) |
| Independence | Independently deployable; mobile works fully with sync disabled.                |

## 2. Observed local state (verified, not aspirational)

- Laravel `^13.17`, PHP `^8.3`, `laravel/sanctum ^4.0` (`composer.json`).
- `.env`: `APP_ENV=local`, `APP_URL=http://localhost:8000`, `DB_CONNECTION=mysql`.
- `phpunit.xml`: tests run on `sqlite` `:memory:` — no MySQL needed for CI/local tests.
- Git: `master` has the initial scaffold commit; Phase 3 work (SyncController/AuthController changes, `SyncApiTest.php`, pint formatting, Boost config) is committed on `feature/phase-3-sync` — PR #1 open against `master`. Working tree clean.
- Structure already present: `app/Models/{User,Task,Transaction,SyncOperation,SyncEvent,RefreshToken}.php`, `app/Services/SyncService.php`, `app/Http/Controllers/{AuthController,SyncController}.php`, migrations for users/cache/jobs/personal_access_tokens/sync tables, `routes/api.php` with `v1` prefix.

## 3. Required environment & configuration

**`.env` (local dev)**

```dotenv
APP_NAME=LifePilot
APP_ENV=local
APP_KEY=            # php artisan key:generate
APP_URL=http://localhost:8000
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=lifepilot
DB_USERNAME=...     # owner-provided, never committed
DB_PASSWORD=...     # owner-provided, never committed
SANCTUM_STATEFUL_DOMAINS=   # n/a for token auth; leave default
```

**Requirements**

- PHP ≥ 8.3 with `pdo_mysql`, `sqlite3` (tests), `mbstring`, `openssl`.
- Composer; `composer install`.
- MySQL 8 for dev/prod data; sqlite :memory: for tests.
- `php artisan key:generate`, `php artisan migrate`.
- Serve: `php artisan serve` (local) — port 8000 matches `APP_URL`.

**Mobile-side config** — `Config.apiBaseUrl` in the mobile repo must point at this server (currently a localhost/dev value; set per environment, never hardcode production secrets).

## 4. Proposed structure (Laravel conventions, mostly already in place)

```
app/
  Http/Controllers/AuthController.php     # register/login/refresh/logout
  Http/Controllers/SyncController.php     # push/pull
  Models/                                 # User, Task, Transaction,
                                          # SyncOperation, SyncEvent, RefreshToken
  Services/SyncService.php                # revision checks, idempotency,
                                          # sync_events writes — all in DB txns
database/migrations/                      # users, sanctum tokens, sync tables,
                                          # refresh_tokens
routes/api.php                            # v1: auth/* + sync/* under auth:sanctum
tests/Feature/SyncApiTest.php             # contract tests (12, passing)
```

Conventions to keep: Form Requests for push validation, API Resources or plain arrays consistent with existing controllers, all entity queries scoped by `user_id` from the token.

## 5. Setup steps (fresh clone → running)

```sh
git clone https://github.com/harrisonmuhoro/lifepilot-api.git   # private — auth required
cd lifepilot-api
composer install
cp .env.example .env
php artisan key:generate
# configure DB_* in .env (MySQL schema must exist)
php artisan migrate
php artisan test          # sqlite :memory:, no DB setup needed
php artisan serve         # http://localhost:8000
```

Seed/dev user: create via `POST /api/v1/auth/register` or `php artisan tinker` — no seeder required for Phase 3.

## 6. Security & tenancy requirements (contract-level)

- Every `tasks`/`transactions`/`sync_*` query scoped `WHERE user_id = <token user>`; entity ids are UUIDs but are **never** an authorization boundary alone.
- `sync_operations.client_mutation_id` is the idempotency PK — checked inside the same DB transaction as the write.
- `sync_events` written in the same transaction as each accepted mutation (atomicity is the correctness guarantee).
- `refresh_tokens` stores sha256 hashes only; rotation revokes the family on reuse.
- Rate limiting on `auth/*` endpoints (Laravel `throttle` middleware) — verify present before production.
- HTTPS mandatory outside local dev.

## 7. Open items requiring owner input

1. ~~Git remote URL + visibility~~ — resolved: private repo `harrisonmuhoro/lifepilot-api` created; Phase 3 work is on `feature/phase-3-sync` (PR open).
2. Production hosting target and MySQL provisioning.
3. Token TTL confirmation (spec proposes access 15 min / refresh 30 days).
4. Whether a staging environment is needed before mobile release.
