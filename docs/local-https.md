# Run the local HTTPS server

With Docker running, start the HTTPS server from the repository root.

```sh
docker compose up --build --wait
```

The [development image](../server/Dockerfile) supplies Node.js and OpenSSL.
The container generates a one-day certificate and keeps the private key
inside the container. Docker publishes port 3000 on the host's loopback
address. Copy the public certificate to a temporary directory so curl can
verify the connection.

```sh
job_search_tls_dir=$(mktemp -d)
docker compose cp server:/tmp/job-search-tls/cert.pem "$job_search_tls_dir/cert.pem"
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/health
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/missing
curl -i --cacert "$job_search_tls_dir/cert.pem" -X POST https://127.0.0.1:3000/health
```

Expect 200 with `{"status":"ok"}`, 404, and 405 with `Allow: GET`, respectively.
Run `docker compose down` when you finish to remove the container and its key.

## Check fictional credentials

From the repository root, run `bash db/test-postgresql.sh --auth-check`. This
starts a disposable PostgreSQL database and the `auth-check-tests` image in an
isolated container network with no published ports. The script starts the
exercise entry point, which serves `POST /auth/check` alongside the product
routes, and removes both containers afterward. The default Compose image
(`local-https`) contains only the health server.

To verify the slim product runtime image (`app`) itself, run
`bash db/test-postgresql.sh --app-check`. It starts `app` (`src/app-server.ts`,
built with `npm ci --omit=dev` and `web-dist/`) without test or exercise files,
checks that exercise routes (`/auth/check`, `/auth/check-form`,
`/auth/check-form.js`, `/auth/signed-in`) return `404`, and runs tests from a
separate `app-tests` container.

The Node test client uses `NODE_EXTRA_CA_CERTS` to trust the public certificate
generated for that run and verifies the server at `127.0.0.1`. The test generates
a fictional password and submits it in a JSON body. Expect both the username
and case-varied email to verify, the same false result for a wrong password and
an unknown identifier, and rejection of malformed or oversized bodies.

The endpoint returns `200` with `{"verified":true}` or `{"verified":false}` for
a completed credential check. A successful response is a one-request result.

## Try the credential-check form in a browser

Run this from the repository root with Docker running. Stop the default
Compose server first if it already occupies port 3000.

```sh
bash db/test-postgresql.sh --browser-auth-check
```

The script runs the dedicated `local-exercise` image (layered over `app` with
no automated test files), seeds a disposable account via
`exercise/fictional-account.ts`, and prints the public certificate path and
credentials. Leave the terminal running. The app binds to host loopback and
PostgreSQL listens on the containers' shared loopback.

Trust the exact public certificate printed by the script for HTTPS. If your
browser supports importing this certificate into its own trust store, use
that. Otherwise, use the operating system trust store your browser reads.
On macOS, one option is to set SSL trust for this certificate in your login
keychain. See [Apple's certificate trust guide](https://support.apple.com/guide/keychain-access/kyca11871/mac).

Open `https://127.0.0.1:3000/auth/check-form` in your browser. If it displays a
certificate warning, stop before entering credentials. With a trusted
connection, try the fictional username and a lowercased email with the
printed password. Both should show **Credentials verified.** A wrong
password and an unknown username should show the same error.

Remove the exercise certificate from the trust store you used when finished.
Press Enter in the exercise terminal to remove the containers and temporary
certificate file.

## Try a regular sign-in session

Use the same browser exercise command and certificate trust steps above. Before
entering the fictional credentials, open
`https://127.0.0.1:3000/auth/signed-in` in a new tab in a fresh browser session.
Expect **Sign in first.** In the form tab, enter the printed fictional
credentials and select **Sign in**. The browser opens the **Signed in** page.
Use your browser's reload shortcut, such as Ctrl+R on Windows or Linux or
Command+R on macOS. The page should still open. Select **Sign out** to revoke
the session on the server, clear the cookie, and return to the sign-in form.
Revisit `https://127.0.0.1:3000/auth/signed-in` (or use your browser's Back
button) and expect **Sign in first.**

The browser sends the session cookie on the next HTTPS request. PostgreSQL
stores a hash of the token and a deadline 30 minutes from sign-in. Reloading
does not extend the deadline. Clicking **Sign out** on `/auth/signed-in` submits a same-origin `POST` to
`/auth/sign-out`, sets `revoked_at` on the matching row in PostgreSQL, clears
the `__Host-` cookie with `Max-Age=0`, and redirects back to `/auth/check-form`
with `303 See Other` in `local-exercise` (or `/` in the product `app` target,
and returns `204 No Content` in both when the request includes
`Accept: application/json`, as used by the React shell at `/`). The automated
test checks both expiry and sign-out revocation (including replaying the old
cookie after sign-out) and verifies that the rejected cookie receives `401
Unauthorized`. This exercise covers regular sign-in, a protected read-only
page, and sign-out. Remember me and password reset are follow-up work.

## Try the React browser shell

Use the same browser exercise command and certificate trust steps above (`bash
db/test-postgresql.sh --browser-auth-check`), then open
`https://127.0.0.1:3000/` in your browser with DevTools Console open after
trusting the printed certificate:

1. On load, the React app checks the session via `GET /auth/session` (`200` with
   `{"authenticated":false}` when signed out, so DevTools Console stays free of
   `401` errors) and shows the sign-in form.
2. Enter the printed fictional username (or email) and password and select
   **Sign in**.
3. Paste a multi-line job posting with indentation and a valid `https://` source
   URL, then select **Save posting**. Confirm the new posting appears at the top
   of **Your saved postings** and opens in **Selected posting** with whitespace
   preserved and a clickable `rel="noopener noreferrer"` link.
4. Save a second posting without a source URL (`No source link saved`), and test
   an invalid URL such as `javascript:alert(1)` to confirm inline validation
   blocks it.
5. Reload the page to confirm the `__Host-` session cookie and PostgreSQL rows
   persist, click each saved posting to reopen it (`GET /api/postings/:id`), and
   select **Sign out** (`POST /auth/sign-out` with `Accept: application/json`,
   clearing the cookie and returning `204`) to return to the sign-in form with
   in-memory postings cleared.

## Save and reopen a posting over local HTTPS

The product `app` entry point (`src/app-server.ts`, also included in
`local-exercise`) exposes authenticated job-posting routes backed by
the `job_postings` table:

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

`bash db/test-postgresql.sh --auth-check` exercises these routes with two
fictional accounts, sign-out revocation, CSRF rejection, and payload validation.
To try the routes by hand against `bash db/test-postgresql.sh --browser-auth-check`,
sign in with `curl` using the printed certificate path and disposable account:

```sh
cookies=$(mktemp)
curl -fsS --cacert /path/from/script/cert.pem -c "$cookies" \
  -H 'Origin: https://127.0.0.1:3000' -H 'Content-Type: application/json' \
  -d '{"identifier":"fictional-pilot","password":"<printed-password>"}' \
  https://127.0.0.1:3000/auth/sign-in

curl -i --cacert /path/from/script/cert.pem -b "$cookies" \
  -H 'Origin: https://127.0.0.1:3000' -H 'Content-Type: application/json' \
  -d '{"originalText":"Fictional backend role","sourceUrl":"https://jobs.example.test/roles/1"}' \
  https://127.0.0.1:3000/api/postings

curl -i --cacert /path/from/script/cert.pem -b "$cookies" \
  https://127.0.0.1:3000/api/postings/1
```

Remove the temporary cookie file when finished (`rm -f "$cookies"`).
