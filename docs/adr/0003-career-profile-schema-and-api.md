# ADR 0003: Career Profile Schema, Missing Indexes, and Authenticated API

- **Status:** Accepted
- **Date:** 2026-12-17
- **Issue:** [#89](https://github.com/Mursupaani/job-search-app/issues/89)

## Context

The prototype currently supports account sign-in, session management (`sessions`), and saving pasted job postings (`job_postings`), while `docs/database-schema.md` and `HARNESS.md` §3 define a verified career profile (`profiles`, `profile_links`, `skills`, `career_facts`, `career_fact_skills`) as the foundation for job matching, CV recommendations, and cover-letter drafting.

Before building the React Profile UI (Step 3), we need the durable PostgreSQL schema, owner-scoped foreign keys, missing indexes on existing tables (`job_postings` and `sessions`), multi-statement transaction support in `server/src/db.ts`, and the authenticated `/api/profile*` HTTP contract.

### Primary Standards & References

- **PostgreSQL Constraints, Multicolumn Indexes, and Case Folding:** [Foreign Key Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-FK), [Multicolumn Indexes](https://www.postgresql.org/docs/current/indexes-multicolumn.html), and [Collation (`casefold` / `pg_unicode_fast`)](https://www.postgresql.org/docs/current/collation.html) — Composite owner-scoped foreign keys (`(fact_id, account_id)`, `(skill_id, account_id)`) enforce tenant isolation inside PostgreSQL so cross-account linking cannot succeed even under application bugs. Because PostgreSQL does not automatically index referencing foreign-key columns, explicit indexes are created on `sessions (account_id)`, `job_postings (owner_id, created_at DESC, id DESC)`, and all new child tables.
- **`node-postgres` Transactions:** [node-postgres Transactions](https://node-postgres.com/features/transactions) — Multi-statement writes (ensuring a `profiles` row exists before child writes, reordering links atomically, syncing `career_fact_skills`) execute on a single checked-out `PoolClient` inside `BEGIN ... COMMIT` / `ROLLBACK`, passing any rollback error to `client.release(err)` so broken connections are discarded.
- **OWASP IDOR/BOLA, Input Validation, and REST Security:** [IDOR Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html), [Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html), and [REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) — Enforce server-side session authentication, same-origin CSRF checks, strict allowlist validation (types, lengths, control-character/NUL rejection, enum allowlists), uniform `404` responses for missing and cross-account IDs, and `400` when linking nonexistent or foreign `skillIds` / `factIds`.
- **HTTP Semantics & URL Parsing:** [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html) and [WHATWG URL Standard](https://url.spec.whatwg.org/) — Safe/idempotent `GET` (returning default empty profile state without writing to the database), idempotent `PUT`/`DELETE`, `201 Created` + `Location` on `POST`, `204 No Content` on `DELETE`, `409 Conflict` on duplicate case-folded skill names per account, `415` on non-JSON payloads, `413` + `Connection: close` over 64 KiB, and strict `http:`/`https:` URL scheme allowlisting.

## Decisions

### 1. Database Migration (`db/migrations/005_career_profiles_and_indexes.sql`)

- **Missing indexes on existing tables:**
  - `job_postings_owner_created_id_idx` on `job_postings (owner_id, created_at DESC, id DESC)`
  - `sessions_account_id_idx` on `sessions (account_id)`
- **`profiles` (1:1 with `accounts`):**
  - `account_id integer PRIMARY KEY REFERENCES accounts (id)`
  - Single `display_name text NOT NULL DEFAULT ''` (≤ 120 chars), optional `headline` (≤ 200), `introduction` (≤ 2000), `contact_email` (≤ 254, kept separate from `accounts.sign_in_email` per `HARNESS.md` §3), `phone` (≤ 50), `city` (≤ 120), `country` (≤ 120), and `street_address` (≤ 200).
  - Ten separate CV and cover-letter inclusion booleans across five pairs: `email`, `phone`, `city`, `country` (default `true`), and `street_address` (default `false` per `HARNESS.md` §3).
  - `created_at` and `updated_at` (`timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`).
- **`profile_links`:**
  - `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `account_id integer NOT NULL REFERENCES profiles (account_id)`
  - `label` (trimmed 1–120 chars), `url` (1–2048 chars; API enforces `http:`/`https:`), `include_on_cv` (`true`), `include_on_cover_letter` (`true`), `sort_order integer NOT NULL DEFAULT 0`, `created_at`, `updated_at`.
  - Index `profile_links_account_order_idx` on `(account_id, sort_order, id)` supporting ordered reads and drag-to-reorder.
- **`skills`:**
  - `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `account_id integer NOT NULL REFERENCES profiles (account_id)`
  - `name text COLLATE pg_unicode_fast NOT NULL` (`1–120` chars, `name = btrim(name)`), `category` (`'technical'` | `'professional'`), optional `proficiency` (≤ 80), optional `notes` (≤ 500), `source` (`'manual'` | `'cv_extract'` | `'interview'`, default `'manual'`), `confirmed boolean NOT NULL DEFAULT false`, `confirmed_at timestamptz` (`CHECK ((confirmed = true) = (confirmed_at IS NOT NULL))`), `created_at`, `updated_at`.
  - `UNIQUE (id, account_id)` for composite FK targeting, and `UNIQUE INDEX skills_account_name_casefold_idx ON skills (account_id, casefold(name))` preventing duplicate skill names per account while allowing different accounts to share skill names.
- **`career_facts`:**
  - `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `account_id integer NOT NULL REFERENCES profiles (account_id)`
  - `category` (`'experience'` | `'education'` | `'language'` | `'project'` | `'certification'` | `'volunteering'` | `'hobby'` | `'other'`).
  - `title` (1–200), optional `organization` (≤ 200; employer/school/project name kept on server during Gemini scoring per `HARNESS.md` §8), optional `organization_description` (≤ 500; AI-safe industry/domain/size context sent when `organization` is redacted), `summary` (1–4000; responsibilities and skill usage), optional `outcomes` (≤ 2000), optional `context` (≤ 1000).
  - Hybrid timing fields: optional `start_month` / `end_month` (`YYYY-MM`, enforced `end_month >= start_month` when both present) plus optional `duration` (≤ 120) and `recency` (≤ 120) text.
  - Optional language proficiency fields: `proficiency` (`'native'` | `'fluent'` | `'professional'` | `'intermediate'` | `'basic'`) and `proficiency_level` (≤ 40, e.g. `C1`, `B2`, `YKI 4`).
  - `source` (`'manual'` | `'cv_extract'` | `'interview'`, default `'manual'`), `confirmed boolean NOT NULL DEFAULT false`, `confirmed_at timestamptz` (`CHECK ((confirmed = true) = (confirmed_at IS NOT NULL))`), `created_at`, `updated_at`, and `UNIQUE (id, account_id)`.
  - Index `career_facts_account_confirmed_idx` on `(account_id, confirmed, id)`.
- **`career_fact_skills`:**
  - `account_id`, `fact_id`, `skill_id`, `PRIMARY KEY (fact_id, skill_id)`.
  - Composite owner-scoped foreign keys `(fact_id, account_id) REFERENCES career_facts (id, account_id) ON DELETE CASCADE` and `(skill_id, account_id) REFERENCES skills (id, account_id) ON DELETE CASCADE`. Deleting a skill or fact removes only join rows while keeping the other entity intact.
  - Indexes on `(skill_id, account_id)` and `(account_id, fact_id)`.

### 2. Transaction Helper & Shared HTTP Validation

- Add `withTransaction<T>(fn, pool)` in `server/src/db.ts` using a dedicated `PoolClient` (`BEGIN` / `COMMIT` / `ROLLBACK`, releasing broken connections via `client.release(rollbackError)`).
- Extract shared request-parsing and URL validation helpers into `server/src/http-request.ts` (`parsePositiveIntId`, `isJsonContentType`, `readJsonBody`, `parseHttpUrl`) and reuse them in both `server/src/job-postings.ts` and `server/src/career-profile.ts`.

### 3. Authenticated Career Profile API (`server/src/career-profile.ts` & `server/src/app-server.ts`)

All `/api/profile*` routes reuse `server/src/http-response.ts` (security headers + sanitized `logServerError`) and `server/src/local-session.ts` (`readSessionToken`, `isSameOriginRequest`, `runWithSession`). Every mutating route enforces session cookie presence (`401`), same-origin CSRF (`403`), `application/json` when a body is expected (`415`), 64 KiB body cap (`413` + `Connection: close`), strict payload allowlist validation (`400`), active DB session (`401`), and owner-scoped writes (`404` on missing or foreign IDs).

- **`GET /api/profile`:** Returns `200` `{ profile, links, skills, facts }`. Fresh accounts without a `profiles` row receive default profile fields and empty lists without writing to PostgreSQL. Child `POST` routes auto-ensure `profiles` (`INSERT INTO profiles (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING`) inside the transaction.
- **`PUT /api/profile`:** Upserts `profiles` details and all 10 inclusion toggles, returning `200` `{ profile }`.
- **`GET /api/profile/links`, `POST /api/profile/links`, `PUT /api/profile/links/order`, `PUT /api/profile/links/:id`, `DELETE /api/profile/links/:id`:** Ordered by `sort_order ASC, id ASC`. `PUT /api/profile/links/order` takes `{ linkIds: number[] }` and atomically updates `sort_order = 0..n-1`, rejecting missing, duplicate, or foreign link IDs with `400`.
- **`GET /api/profile/skills` (`?category=technical|professional`), `POST /api/profile/skills`, `PUT /api/profile/skills/:id`, `POST /api/profile/skills/:id/confirm`, `DELETE /api/profile/skills/:id`:** Manual skill creation sets `source = 'manual'`, `confirmed = true`, `confirmed_at = CURRENT_TIMESTAMP`, and optionally links existing `factIds` (verified owner-scoped; missing/foreign -> `400`). Duplicate case-folded skill names per account return `409 Conflict`. `PUT` preserves `source`/`confirmed`/`confirmed_at`; `POST .../confirm` sets or clears `confirmed` and `confirmed_at`.
- **`GET /api/profile/facts` (`?confirmed=true|false`), `POST /api/profile/facts`, `PUT /api/profile/facts/:id`, `POST /api/profile/facts/:id/confirm`, `DELETE /api/profile/facts/:id`:** Manual fact creation starts `source = 'manual'`, `confirmed = false`, `confirmed_at = NULL`, and optionally links `skillIds` (verified owner-scoped; missing/foreign -> `400`). `PUT` updates editable fields and `skillIds` while preserving `source`, `confirmed`, and `confirmed_at`. `POST .../confirm` (`{ confirmed: boolean }`) explicitly sets or clears confirmation and `confirmedAt`.

### 4. Fictional Profile Seeding (`app-tests` / `profiles: [seed]` Only) & Out-of-Scope Boundaries

- Extend `server/tests/fictional-account.ts` so CLI runs (`seed-fictional-account` in `compose.yaml` and `--browser-app` in `db/test-postgresql.sh`) seed a pre-filled fictional profile (`profiles`, `profile_links`, `skills`, confirmed + unconfirmed `career_facts`, and `career_fact_skills`) while `createFictionalAccount()` defaults `seedProfile` to `false` for unit/API test isolation. Keep all fictional data out of the slim `app` runtime image.
- **Out of scope:** PDF/`.docx` uploads, `uploaded_files`, profile photo storage, AI extraction, account-deletion cascade policy, and the React Profile UI (Step 3).

## Trade-offs & Failure Modes

- **Preserving `confirmed` on `PUT /api/profile/facts/:id` vs. auto-resetting on edit:** Preserving `confirmed` lets users fix typos on already-verified facts without forcing a repeat confirmation click, while unconfirmed facts remain unconfirmed until `POST .../confirm` is explicitly called (and confirmed facts can be unconfirmed explicitly with `{ confirmed: false }`).
- **Storing `organization` alongside `organization_description`:** Keeps employer/school/project names available locally for CVs and cover letters while giving future Gemini scoring jobs a non-identifying industry/scale description when `organization` is redacted per `HARNESS.md` §8.
- **Lean `skills` + linked `career_facts`:** Keeping detailed usage evidence, dates, and outcomes in `career_facts` avoids duplicate/stale duration numbers on `skills` while still letting users record usage details via `career_fact_skills`.
- **Failure modes verified:** Composite FK rejection (`23503`) on cross-account `career_fact_skills`, `CHECK` rejections (`23514`) on invalid dates/categories/proficiencies/confirmation timestamps, case-folded duplicate skill rejection (`409`), strict `http:`/`https:` URL allowlist (`400`), CSRF (`403`), session revocation (`401`), cross-account IDOR (`404`), and transaction rollback on mid-write errors.

## Acceptance Criteria

1. `db/migrations/005_career_profiles_and_indexes.sql` applies idempotently, creates both missing indexes (`job_postings_owner_created_id_idx`, `sessions_account_id_idx`) and the five career-profile tables, and passes SQL constraint and cross-account isolation checks in `db/test-postgresql.sh`.
2. `withTransaction` in `server/src/db.ts` commits on success and rolls back cleanly on errors.
3. All `/api/profile*` routes pass TDD unit and HTTPS integration tests covering CRUD, ordering, confirmation, filtering, `409` duplicate skills, strict validation, CSRF, session revocation, and cross-account `404`/`400` isolation.
4. `server/Dockerfile` `app` target excludes `tests/`, fixtures, and fictional data while `server-typecheck`, `db/test-postgresql.sh` (all modes), and `db/test-compose.sh` pass.
