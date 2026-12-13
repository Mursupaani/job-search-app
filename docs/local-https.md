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
