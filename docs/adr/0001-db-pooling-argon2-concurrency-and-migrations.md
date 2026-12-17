# ADR 0001: PostgreSQL Connection Pooling, Argon2id Concurrency Limiting, and Lexical Migrations

- **Status:** Accepted
- **Date:** 2026-12-17
- **Issue:** [#77](https://github.com/Mursupaani/job-search-app/issues/77)

## Context

The prototype server currently opens and closes a new `pg.Client` on every authenticated request (`server/src/local-session.ts` and `server/src/auth-check.ts`), performs unbounded concurrent Argon2id derivations (`server/src/account-password.ts`), and applies migrations with hardcoded file lists inside `db/test-postgresql.sh` without tracking or checksum verification.

Before adding Docker Compose multi-container orchestration and expanding the schema, we need durable boundaries for database connections, password-hashing resource limits, graceful shutdown, and deterministic schema migrations.

### Primary Standards & References

- **node-postgres (`pg.Pool`):** [Pool API](https://node-postgres.com/apis/pool) — use a single shared pool with bounded `connectionTimeoutMillis` (default `0` waits indefinitely), server-side `statement_timeout`, client-side `query_timeout`, an idle `pool.on("error")` listener to avoid unhandled-error crashes on backend restarts, and `pool.end()` on shutdown.
- **PostgreSQL Timeouts, Transactional DDL, and Advisory Locks:** [Client Connection Defaults](https://www.postgresql.org/docs/current/runtime-config-client.html) (`statement_timeout`, `lock_timeout`), [Transactional DDL](https://www.postgresql.org/docs/current/tutorial-transactions.html), and [Explicit Locking — Advisory Locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS).
- **Node.js HTTP/HTTPS Graceful Shutdown:** [`http.Server.close()`](https://nodejs.org/api/http.html#serverclosecallback) — in Node 19+, `server.close()` stops accepting new connections, closes idle keep-alive sockets, and waits for in-flight requests; pair with an `.unref()`'d deadline calling `server.closeAllConnections()`.
- **OWASP Password Storage & libuv Threadpool:** [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id) and [libuv Thread Pool](https://docs.libuv.org/en/v1.x/threadpool.html) — Argon2id (`19 MiB`, `t=2`, `p=1`) runs on libuv's 4-thread pool and creates a memory/thread-starvation DoS vector under unbounded concurrent sign-ins.
- **HTTP Overload Semantics:** [RFC 9110 §15.6.4 (`503 Service Unavailable`)](https://www.rfc-editor.org/rfc/rfc9110.html#name-503-service-unavailable) and `Retry-After`.

## Decisions

### 1. Shared PostgreSQL Pool & Graceful Shutdown

- Add `server/src/db.ts` exporting `QueryExecutor` (`Pick<Pool, "query">`), `defaultPoolConfig`, `createPool()`, `getPool()`, and `closePool()`.
- Configure `defaultPoolConfig` with:
  - `max: 10`
  - `connectionTimeoutMillis: 5000`
  - `idleTimeoutMillis: 30000`
  - `statement_timeout: 10000`
  - `query_timeout: 15000`
- Attach a `pool.on("error", ...)` listener that logs only a sanitized error identifier (`error.code ?? error.name`), never connection strings, credentials, or SQL payloads.
- Replace per-request `new Client()` in `server/src/local-session.ts` and `server/src/auth-check.ts` with `getPool()`.
- Ensure `verifyAccountPassword` runs its indexed lookup via `pool.query(...)` and releases the pool slot immediately *before* entering Argon2id hashing or waiting in the concurrency queue.
- Add optional `{ onShutdown, shutdownTimeoutMs }` to `startHttpsServer` in `server/src/http-server.ts` handling `SIGTERM` and `SIGINT`: stop accepting new requests via `server.close()`, run `onShutdown()` (`closePool()` in `server/src/app-server.ts`), and enforce a 10 s `.unref()`'d `server.closeAllConnections()` fallback.
- Keep `server/src/http-server.ts` free of `pg` / `db.ts` so the `local-https` Docker target remains isolated.

### 2. Bounded Argon2id Concurrency Limiter

- Add a FIFO concurrency gate (`createConcurrencyLimiter(2, 4)`) around `derivePasswordKey` in `server/src/account-password.ts`:
  - `maxConcurrent = 2` (bounds active Argon2id memory to ~38 MiB and leaves 2 of 4 libuv worker threads free for file/DNS I/O).
  - `maxQueued = 4` (absorbs brief bursts without false rejections; up to 6 concurrent sign-ins handled smoothly).
  - Overflow rejects immediately with `PasswordHashBusyError`.
- Both real password checks and dummy hashes for unknown identifiers pass through the same limiter so overload shedding does not leak account existence.
- Map `PasswordHashBusyError` in `server/src/auth-check.ts` to HTTP `503 Service Unavailable` with `Retry-After: 1`, `Cache-Control: no-store`, `Content-Type: application/json`, and `{"error":"Sign-in is temporarily busy. Try again shortly."}`.

### 3. Lexical Migration Runner & Tracking Table

- Add `db/apply-migrations.sh`, an executable `psql` migration runner usable both by `db/test-postgresql.sh` (including pure-SQL mode with no Node build) and upcoming Compose startup migrations, keeping `db/migrations/` and DDL privileges out of the slim `app` runtime image.
- Create the tracking table idempotently:
  ```sql
  CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  ```
- Hold a session-level advisory lock (`pg_advisory_lock(hashtextextended('job_search_schema_migrations', 0))`) across the run, set `lock_timeout = '5s'` and `statement_timeout = '60s'`, enumerate `db/migrations/*.sql` in `LC_ALL=C` lexical order, validate filenames (`^[0-9]+_[a-z0-9_]+\.sql$`), verify SHA-256 checksums on already-applied versions (failing loudly on mismatch), and execute each unapplied migration plus its `INSERT INTO schema_migrations` inside one `BEGIN ... COMMIT` transaction.
- Remove the per-file `BEGIN;`/`COMMIT;` wrappers from `db/migrations/001`–`004` (safe now while only disposable test databases exist) so the runner's outer transaction owns atomicity across DDL and tracking.
- Update `db/test-postgresql.sh` to apply all `db/migrations/*.sql` via `db/apply-migrations.sh` across every mode.

## Trade-offs & Failure Modes

- **Small FIFO queue vs. fail-fast (`maxQueued = 0`):** Queuing 4 requests adds modest latency (~100–250 ms) during small bursts while preventing false `503` responses on double-clicks. If future traffic requires tighter latency bounds or multi-process scaling, `maxQueued` or process-level rate limiting can be tuned independently.
- **`psql` runner vs. Node migration runner:** Keeping DDL in `db/apply-migrations.sh` avoids copying `db/migrations/` into the `app` image and prepares for least-privilege runtime DB credentials, at the cost of requiring `psql` and `sha256sum` (already present in the pinned `postgres:19.0` image).
- **Failure modes verified:** Pool query timeouts (`57014`), idle client error handling without process crash, Argon2id slot release on errors, `503` shedding without holding DB connections, migration checksum tamper rejection, and atomic DDL rollback on failed migrations.

## Acceptance Criteria

1. `server/src/db.ts` provides shared `pg.Pool` management with explicit timeouts, idle error handling, and clean `SIGTERM`/`SIGINT` shutdown via `server/src/app-server.ts` and `server/src/http-server.ts`.
2. `server/src/local-session.ts` and `server/src/auth-check.ts` no longer instantiate per-request `new Client()` instances and do not hold DB connections across Argon2id hashing.
3. Argon2id hashing/verification enforces `maxConcurrent = 2`, `maxQueued = 4`, returning `503` + `Retry-After: 1` on overflow.
4. `db/apply-migrations.sh` and `db/test-postgresql.sh` apply `db/migrations/*.sql` in `LC_ALL=C` lexical order across all modes, verify idempotency, reject checksum mismatches, and roll back failed migrations atomically.
5. Runtime-image isolation stays intact: `db/migrations/` and `tests/` remain excluded from `app`, and `src/db.ts` and `db/` remain excluded from `local-https`.
