#!/bin/sh
set -eu
umask 077

tls_dir=/tmp/job-search-tls
mkdir -p "$tls_dir"
export HTTPS_CERT_FILE="$tls_dir/cert.pem"
export HTTPS_KEY_FILE="$tls_dir/key.pem"

openssl req -x509 -newkey rsa:2048 -noenc -days 1 \
  -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' \
  -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature,keyEncipherment' \
  -addext 'extendedKeyUsage=serverAuth' \
  -keyout "$HTTPS_KEY_FILE" -out "$HTTPS_CERT_FILE"

exec node "${1:-src/http-server.ts}"
