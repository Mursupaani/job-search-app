# Run the local HTTPS server

From the repository root, use the project's Node.js version (see the
[server Dockerfile](../server/Dockerfile)). Generate a disposable certificate
and key with the macOS `openssl` command or OpenSSL. The `-nodes` flag works
with macOS's bundled LibreSSL and is also accepted by OpenSSL. The certificate
identifies the server at the loopback address. The temporary directory keeps
both files outside the repository.

```sh
job_search_tls_dir=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' \
  -keyout "$job_search_tls_dir/key.pem" -out "$job_search_tls_dir/cert.pem"
HTTPS_CERT_FILE="$job_search_tls_dir/cert.pem" \
  HTTPS_KEY_FILE="$job_search_tls_dir/key.pem" node server/src/http-server.ts &
job_search_server_pid=$!
```

In the same terminal, after the server prints its listening address, pass
the public certificate to curl so it can verify the connection.

```sh
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/health
curl -i --cacert "$job_search_tls_dir/cert.pem" https://127.0.0.1:3000/missing
curl -i --cacert "$job_search_tls_dir/cert.pem" -X POST https://127.0.0.1:3000/health
```

Expect 200 with `{"status":"ok"}`, 404, and 405 with `Allow: GET`, respectively.
When finished, stop the server with `kill "$job_search_server_pid"`.
