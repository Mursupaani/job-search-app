# ADR 0002: Docker Compose Product App Stack, Startup Migrations, and Persistent PostgreSQL

- **Status:** Accepted
- **Date:** 2026-12-17
- **Issue:** [#81](https://github.com/Mursupaani/job-search-app/issues/81)

## Context

`compose.yaml` currently starts only a health-check scaffold (`local-https` running `server/src/http-server.ts`), while the product app (`server/src/app-server.ts`, built as the slim `app` target in `server/Dockerfile`) and PostgreSQL migrations (`db/apply-migrations.sh`) are exercised only through disposable `docker run` commands in `db/test-postgresql.sh`.

With PostgreSQL connection pooling, bounded Argon2id concurrency, graceful `SIGTERM`/`SIGINT` draining, and tracked lexical migrations established in [ADR 0001](0001-db-pooling-argon2-concurrency-and-migrations.md), `compose.yaml` can now switch to running the persistent product app stack for local development and CI verification.

### Primary Standards & References

- **PostgreSQL 18+/19 Official Docker Image:** [`docker-library/postgres` PR #1259](https://github.com/docker-library/postgres/pull/1259) and [Docker Hub `postgres`](https://hub.docker.com/_/postgres) — `PGDATA` defaults to `/var/lib/postgresql/19/docker` and `VOLUME` is declared at `/var/lib/postgresql` (not the legacy `/var/lib/postgresql/data`), so persistent named volumes must mount at `/var/lib/postgresql`.
- **PostgreSQL Readiness & Authentication:** [`pg_isready`](https://www.postgresql.org/docs/current/app-pgisready.html) and [Client Authentication](https://www.postgresql.org/docs/current/auth-pg-hba-conf.html) — probe TCP (`pg_isready -h 127.0.0.1 -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"`) so healthchecks wait past the temporary socket-only `initdb` server and avoid `role "root"` log noise; require `POSTGRES_PASSWORD` with default `scram-sha-256` authentication rather than `trust`.
- **Docker Compose Startup Order:** [Compose Startup Order](https://docs.docker.com/compose/how-tos/startup-order/) — use `depends_on` conditions `service_healthy` for `postgres` and `service_completed_successfully` for the one-shot `migrate` service (`restart: "no"`), and set `init: true` on `app` so PID 1 forwards `SIGTERM`/`SIGINT` cleanly for ADR 0001 graceful shutdown.
- **OWASP Docker Security Cheat Sheet:** [Docker Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html) — publish `app` exclusively on host loopback (`127.0.0.1:3000:3000`), publish no host port for `postgres`, isolate backend traffic on an `internal: true` network, run containers non-root (`postgres`, `node`), mount migration inputs read-only (`:ro`), drop capabilities (`cap_drop: [ALL]`, `no-new-privileges:true`), set `read_only: true` with `tmpfs: [/tmp]` where writable scratch space is required, and keep credentials outside source code (`${POSTGRES_PASSWORD:?...}` via gitignored `.env`, documented in `.env.example`).
- **Single-Source Dependency Pins (`AGENTS.md`):** Declare the pinned `postgres:19.0@sha256:...` digest once in `compose.yaml` via a YAML anchor (`x-postgres-image: &postgres-image`) and have `db/test-postgresql.sh` read that declaration.

## Decisions

### 1. Compose Stack Topology & Credentials

- **`postgres` service:**
  - Uses `*postgres-image` (`postgres:19.0@sha256:bb6e70add742cd868fb62cb3b2f67d1dd2bdd2b65a521e778420748753687c60`).
  - Mounts persistent named volume `postgres_data:/var/lib/postgresql`.
  - Attaches only to the `internal` (`internal: true`) network with no published host ports.
  - Requires `POSTGRES_PASSWORD` (`${POSTGRES_PASSWORD:?...}`) via local gitignored `.env` (templated in `.env.example`) or shell environment, defaulting `POSTGRES_DB` and `POSTGRES_USER` to `job_search`.
  - Healthcheck runs `pg_isready -h 127.0.0.1 -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"`.
- **`migrate` one-shot service:**
  - Reuses `*postgres-image`, runs as non-root `user: postgres`, `restart: "no"`, `read_only: true` with `tmpfs: [/tmp]`, `cap_drop: [ALL]`, and `no-new-privileges:true`.
  - Mounts `./db/apply-migrations.sh:/usr/local/bin/apply-migrations.sh:ro` and `./db/migrations:/migrations:ro`.
  - Overrides `entrypoint` to invoke `bash /usr/local/bin/apply-migrations.sh /migrations` directly against `PGHOST=postgres` after `postgres` reaches `service_healthy`.
- **`app` service:**
  - Builds `server/Dockerfile` target `app` with `init: true`, `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, and `no-new-privileges:true`.
  - Depends on `postgres` (`service_healthy`) and `migrate` (`service_completed_successfully`).
  - Attaches to `internal` (for PostgreSQL access) and `frontend` (bridge network for loopback port publishing `127.0.0.1:3000:3000`).
  - Healthcheck probes `https://127.0.0.1:3000/health` using `NODE_EXTRA_CA_CERTS=/tmp/job-search-tls/cert.pem`.
- **`seed-fictional-account` service (`profiles: ["seed"]`):**
  - Builds `server/Dockerfile` target `app-tests` and runs `node tests/fictional-account.ts` against `PGHOST=postgres`.
  - Excluded from default `docker compose up` via `profiles: ["seed"]` so fictional fixtures stay out of the `app` runtime image while developers and tests can seed a disposable account via `docker compose run --rm --build seed-fictional-account`.

### 2. Retire Standalone `local-https` Docker Stage

- Fold OpenSSL installation, `server/start-local-https.sh`, and `server/src/http-server.ts` directly into the `app` stage in `server/Dockerfile`.
- Keep `server/src/http-server.ts` as the shared HTTPS/health/shutdown module tested by `server/tests/http-server.test.ts` and `app-tests`.
- Replace the `Test the local HTTPS container` CI job step in `.github/workflows/repository-check.yml` with `bash db/test-compose.sh`.

### 3. Ephemeral Per-Start TLS Certificates & Local Workflows

- Keep `server/start-local-https.sh` generating an ephemeral 1-day self-signed certificate and private key in `/tmp/job-search-tls` (backed by in-memory `tmpfs` in `app`) on each container start so private keys never persist on disk.
- Export the active public certificate with `docker compose exec -T app cat /tmp/job-search-tls/cert.pem` (reading directly from the container's `tmpfs`, avoiding `docker cp` limitations on `tmpfs` mounts), and re-export/re-trust after `docker compose down` + `up` or container restarts.
- Update `docs/local-https.md` for the persistent Compose workflow while retaining `bash db/test-postgresql.sh --browser-app` as the disposable zero-`.env` preview path.

## Trade-offs & Failure Modes

- **Re-trusting ephemeral TLS certificates across restarts:** Generating a new keypair per container start avoids storing TLS private keys in host bind mounts or volumes, at the cost of requiring developers (and persistence tests) to re-export and re-trust `cert.pem` after `app` restarts. Persistent TLS material for a real server will be designed separately before hosting deployment.
- **`read_only: true` + `tmpfs: [/tmp]` and `docker cp`:** Mounting `/tmp` as `tmpfs` keeps ephemeral TLS keys in memory and `read_only: true` prevents filesystem tampering, but `docker cp` cannot reliably read from a `tmpfs` mount; `docker compose exec -T app cat /tmp/job-search-tls/cert.pem` is required instead.
- **`migrate` custom `entrypoint`:** Bypassing the official PostgreSQL image `docker-entrypoint.sh` avoids accidentally initializing a cluster inside the `migrate` container when `PGHOST=postgres` is set; it assumes `apply-migrations.sh` receives `PGHOST`, `PGUSER`, `PGDATABASE`, and `PGPASSWORD` directly.
- **Volume lifecycle:** `docker compose down` stops and removes containers while preserving `postgres_data`; `docker compose down --volumes` intentionally destroys local prototype data.

## Acceptance Criteria

1. `compose.yaml` refuses to start if `POSTGRES_PASSWORD` is unset, and starts `postgres` -> `migrate` -> `app` cleanly with `docker compose up --build --wait` when `.env` or environment variables supply `POSTGRES_PASSWORD`.
2. `postgres` is isolated on the `internal` network with no published host ports, and `app` publishes only `127.0.0.1:3000:3000`.
3. `app` retains runtime-image isolation (no `tests/`, `exercise/`, `db/`, retired auth-exercise files, or devDependencies; retired `/auth/check*` and `/auth/signed-in` routes return `404`).
4. `seed-fictional-account` runs only under `profiles: ["seed"]` and enables signing in and saving postings via the Compose `app` stack.
5. Persisted sessions and saved postings survive `docker compose down` followed by `docker compose up --wait` (idempotent `migrate` re-run, fresh TLS cert exported via `exec`, and data intact in `postgres_data`).
6. `db/test-postgresql.sh` reads the pinned `postgres:19.0@sha256:...` image from `compose.yaml` and all modes pass alongside `bash db/test-compose.sh` in CI.
