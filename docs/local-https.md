# Run the local HTTPS app stack

With Docker running, start the persistent app stack from the repository root:

```sh
bash scripts/dev.sh
```

This creates a local gitignored `.env` (mode `0600`) with generated
`POSTGRES_PASSWORD` and `AI_KEY_ENCRYPTION_KEY` values if one does not exist
yet, starts Docker Compose (`postgres` -> `migrate` -> `app`), seeds both a
fictional admin account (`fictional-pilot`) and a fictional member account
(`fictional-member`) on first run, and exports the active public TLS
certificate to the gitignored `local-https-cert.pem` (overwritten on each
start). Manage the persistent stack with:

- `bash scripts/dev.sh --reset-passwords` — rotate disposable passwords and
  revoke existing sessions for the seeded accounts.
- `bash scripts/dev.sh --reset` (or `--reset --yes`) — wipe the persistent
  `postgres_data` volume (after confirmation), restart Compose, and reseed.
- `bash scripts/dev.sh --stop` — stop Compose and remove `local-https-cert.pem`.

To configure `.env` manually instead (for example, to supply a Paid Tier
`GEMINI_API_KEY`), copy [`.env.example`](../.env.example):

```sh
cp .env.example .env
# Edit .env and set POSTGRES_PASSWORD to a random value, e.g.:
openssl rand -base64 24
# Optionally enable the Gemini AI gateway (Paid Tier only — never Free Tier with real data):
openssl rand -hex 32 # paste into AI_KEY_ENCRYPTION_KEY
# Paste your Paid Tier key into GEMINI_API_KEY (bootstrapped once encrypted into PostgreSQL)
```

Start the persistent Docker Compose stack manually from the repository root:

```sh
docker compose up --build --wait
```

[Compose](../compose.yaml) declares the single-source pinned PostgreSQL 19 image
(`x-postgres-image`, also read by [the PostgreSQL test script](../db/test-postgresql.sh))
and runs three default services:

1. `postgres` on an `internal` network (no published database ports) backed by a
   persistent `postgres_data` volume at `/var/lib/postgresql`.
2. One-shot `migrate`, which applies [`db/migrations/`](../db/migrations) via
   [`db/apply-migrations.sh`](../db/apply-migrations.sh) once PostgreSQL is
   healthy.
3. `app`, built from the slim `app` target in [the server Dockerfile](../server/Dockerfile),
   exposing HTTPS exclusively on `127.0.0.1:3000`.

Each time `app` starts, it generates an ephemeral 1-day self-signed certificate
in `/tmp/job-search-tls` inside an in-memory `tmpfs` mount so the private key
never touches disk. Export the active public certificate with `exec`:

```sh
job_search_tls_dir=$(mktemp -d)
docker compose exec -T app cat /tmp/job-search-tls/cert.pem > "$job_search_tls_dir/cert.pem"
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/health
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/auth/session
```

Expect `200` with `{"status":"ok"}` and `{"authenticated":false}`, respectively.

## Seed fictional accounts and open in a browser

Fictional test fixtures stay outside the `app` image. `bash scripts/dev.sh`
generates disposable passwords locally and passes them over stdin to the
separate `seed-fictional-account` service (under `profiles: ["seed"]`, built
from `app-tests`) so passwords are never written to container logs. To invoke
it manually:

```sh
admin_pw=$(openssl rand -hex 18)
member_pw=$(openssl rand -hex 18)
printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$admin_pw" "$member_pw" | \
  docker compose run --rm -T --build seed-fictional-account
```

It idempotently creates both `fictional-pilot` (admin: pre-filled profile, 2
sample fictional postings, and sample matching settings/preferences) and
`fictional-member` (member: pre-filled profile, 1 distinct fictional posting,
and a fresh matching onboarding state). If an existing account already holds
either fictional sign-in email under a different username, seeding aborts
cleanly and rolls back. Pass `--reset-passwords` to rotate their disposable
passwords and revoke their active sessions:

```sh
bash scripts/dev.sh --reset-passwords
```

Trust the exported `$job_search_tls_dir/cert.pem` certificate for HTTPS in your
browser or operating system trust store. On macOS, one option is to set SSL
trust for this certificate in your login keychain. See
[Apple's certificate trust guide](https://support.apple.com/guide/keychain-access/kyca11871/mac).

Open `https://127.0.0.1:3000/` with DevTools Console open. If the browser
displays a certificate warning, stop before entering credentials.
With a trusted connection:

1. On load, the React app checks the session via `GET /auth/session` (`200` with
   `{"authenticated":false}` when signed out, so DevTools Console stays free of
   `401` errors) and shows the sign-in form.
2. Enter the printed fictional username (or lowercased email) and password and
   select **Sign in**. A wrong password and an unknown username should show the
   same error.
3. Paste a multi-line job posting with indentation and a valid `https://` source
   URL, then select **Save posting**. Confirm the new posting appears at the top
   of **Your saved postings** and opens in **Selected posting** with whitespace
   preserved and a clickable `rel="noopener noreferrer"` link.
4. Save a second posting without a source URL (`No source link saved`), and test
   an invalid URL such as `javascript:alert(1)` to confirm inline validation
   blocks it.
5. Reload the page to confirm the `__Host-` session cookie and PostgreSQL rows
   persist (PostgreSQL stores a hash of the token and a deadline 30 minutes from
   sign-in; reloading does not extend the deadline), click each saved posting to
   reopen it (`GET /api/postings/:id`), and select **Sign out** (`POST
   /auth/sign-out` with `Accept: application/json`, clearing the cookie with
   `Max-Age=0` and returning `204`) to return to the sign-in form with in-memory
   postings cleared.

When finished, run `docker compose down` to stop containers while keeping
`postgres_data` intact, or `docker compose down --volumes` to wipe the local
database volume. Because `app` generates a fresh ephemeral TLS certificate on
each container start, re-export and re-trust `cert.pem` after `docker compose
down` + `up` or container restarts, and remove temporary certificates from your
trust store when finished.

## Verify the Compose stack and product app image

- Run `bash db/test-compose.sh` to verify missing-password rejection,
  `postgres` -> `migrate` -> `app` startup order, `postgres` network isolation,
  `app` runtime-image isolation, retired exercise `404`s, seeding via
  `seed-fictional-account`, sign-in and saving a posting, and persistence across
  `docker compose down` and `docker compose up --wait` (with idempotent
  migrations and a freshly regenerated TLS certificate).
- Run `bash db/test-postgresql.sh --app-check` to run the full server API and
  React shell test suites (`app-server.test.ts`, `career-profile.test.ts`,
  `db.test.ts`, `http-response.test.ts`, `http-server.test.ts`,
  `job-postings.test.ts`, `matching-scoring.test.ts`, `matching.test.ts`, and
  `web-app.test.ts`) from a separate `app-tests` container against the slim
  `app` runtime image.

The Node test client uses `NODE_EXTRA_CA_CERTS` to trust the public certificate
generated for that run and verifies the server at `127.0.0.1`. The suite covers
health checks, credential and input validation, CSRF rejection (`Origin` and
`Sec-Fetch-Site`), `__Host-` session cookie attributes, server-enforced 30-minute
session expiry in PostgreSQL, `405`/`Allow` enforcement, sign-out revocation
(both `303` redirect to `/` and `204` JSON), authenticated job-posting routes,
and the React shell CSP and assets.

## Try a disposable browser session without `.env`

If you want a one-off ephemeral stack without creating `.env` or keeping a
volume, stop the persistent Compose stack if it occupies port 3000 and run:

```sh
bash scripts/dev.sh --ephemeral
```

This starts an isolated Docker Compose project (`postgres` -> `migrate` ->
`app`), seeds both fictional accounts (`fictional-pilot` and
`fictional-member`) from an external `app-tests` container, prints the
certificate path and credentials, and tears down all ephemeral containers,
volumes, and the certificate when you press Enter.

## Save and reopen a posting over local HTTPS

The product `app` entry point (`src/app-server.ts`) exposes authenticated
job-posting routes backed by the `job_postings` table:

- `POST /api/postings` accepts JSON `{ "originalText": "...", "sourceUrl": "https://..." }`
  (with optional `sourceUrl`), requires an active session cookie (`401`) and
  same-origin CSRF headers (`403`), validates `http:`/`https:` URLs (`400`),
  derives `owner_id` from the server session, and responds `201 Created` with a
  `Location: /api/postings/<id>` header.
- `GET /api/postings` returns `{ "postings": [...] }` for the signed-in account
  only, newest first.
- `GET /api/postings/:id` reopens one saved posting owned by the signed-in
  account, or returns `404 Not Found` for invalid IDs, missing rows, and
  postings owned by another account so existence cannot be enumerated.

To exercise these routes manually against the running Compose stack with
`curl`:

```sh
cookies=$(mktemp)
curl -fsS --cacert "$job_search_tls_dir/cert.pem" -c "$cookies" \
  -H 'Origin: https://127.0.0.1:3000' -H 'Content-Type: application/json' \
  -d '{"identifier":"fictional-pilot","password":"<printed-password>"}' \
  https://127.0.0.1:3000/auth/sign-in

curl -i --cacert "$job_search_tls_dir/cert.pem" -b "$cookies" \
  -H 'Origin: https://127.0.0.1:3000' -H 'Content-Type: application/json' \
  -d '{"originalText":"Fictional backend role","sourceUrl":"https://jobs.example.test/roles/1"}' \
  https://127.0.0.1:3000/api/postings

curl -i --cacert "$job_search_tls_dir/cert.pem" -b "$cookies" \
  https://127.0.0.1:3000/api/postings/1
```

Remove the temporary cookie file and certificate directory when finished
(`rm -f "$cookies"; rm -rf "$job_search_tls_dir"`).
