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
starts a disposable PostgreSQL database and the same HTTPS server in an isolated
container network with no published ports. The script enables `POST /auth/check`
for that server and removes both containers afterward.

The Node test client uses `NODE_EXTRA_CA_CERTS` to trust the public certificate
generated for that run and verifies the server at `127.0.0.1`. The test generates
a fictional password and submits it in a JSON body. Expect both the username
and case-varied email to verify, the same false result for a wrong password and
an unknown identifier, and rejection of malformed or oversized bodies.

The endpoint returns `200` with `{"verified":true}` or `{"verified":false}` for
a completed credential check. A successful response is a one-request result.

## Try the credential-check form in Brave

Run this from the repository root with Docker running. Stop the default
Compose server first if it already occupies port 3000.

```sh
bash db/test-postgresql.sh --browser-auth-check
```

The script prints the public certificate path and a disposable account. Leave
the terminal running. The app binds to host loopback and PostgreSQL listens
on the containers' shared loopback.

On macOS, import the exact public certificate printed by the script into
your login keychain. In Keychain Access, open that certificate and set its
**Secure Sockets Layer (SSL)** trust to **Always Trust**. This applies to
the certificate from this run. [Apple's Keychain Access guide](https://support.apple.com/guide/keychain-access/kyca11871/mac)
and [Brave's TLS policy](https://github.com/brave/brave-browser/wiki/TLS-Policy)
describe how local trust is configured and used.

Open `https://127.0.0.1:3000/auth/check-form` in Brave. If Brave displays a
certificate warning, stop before entering credentials. With a trusted
connection, try the fictional username and a lowercased email with the
printed password. Both should show **Credentials verified.** A wrong
password and an unknown username should show the same error.

Remove the exercise certificate from your login keychain when finished.
Press Enter in the exercise terminal to remove the containers and temporary
certificate file.
