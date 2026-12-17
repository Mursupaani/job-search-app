#!/usr/bin/env bash
set -euo pipefail

if (( $# > 1 )); then
    printf 'Usage: %s [--verify-password | --app-check | --browser-app]\n' "$0" >&2
    exit 1
fi
mode=${1:-}
case "$mode" in
    ""|--verify-password|--app-check|--browser-app) ;;
    *)
        printf 'Usage: %s [--verify-password | --app-check | --browser-app]\n' "$0" >&2
        exit 1
        ;;
esac

container=""
server_container=""
browser_network=""
cert_dir=""
cleanup() {
    if [[ -n "$server_container" ]]; then
        docker stop "$server_container" >/dev/null 2>&1 || true
    fi
    if [[ -n "$container" ]]; then
        docker stop "$container" >/dev/null 2>&1 || true
    fi
    if [[ -n "$browser_network" ]]; then
        docker network rm "$browser_network" >/dev/null
    fi
    if [[ -n "$cert_dir" ]]; then
        rm -f "$cert_dir/cert.pem"
        rmdir "$cert_dir"
    fi
}
trap cleanup EXIT

network_args=(--network none)
https_host=127.0.0.1
if [[ "$mode" == --browser-app ]]; then
    cert_dir=$(mktemp -d)
    browser_network=$(docker network create "job-search-${cert_dir##*/}")
    # Publish only HTTPS. PostgreSQL listens on the shared container loopback.
    network_args=(--network "$browser_network" --publish "127.0.0.1:3000:3000")
    https_host=0.0.0.0
fi

container=$(docker run --detach --rm "${network_args[@]}" \
    --env POSTGRES_HOST_AUTH_METHOD=trust \
    --env POSTGRES_DB=job_search_test \
    postgres:19.0@sha256:bb6e70add742cd868fb62cb3b2f67d1dd2bdd2b65a521e778420748753687c60 \
    -c listen_addresses=127.0.0.1)

# The image starts a temporary socket-only server to initialize the database.
# Checking TCP inside the container waits for the final server.
for attempt in {1..30}; do
    if docker exec "$container" pg_isready --quiet --host=127.0.0.1 --username=postgres; then
        break
    fi
    if (( attempt == 30 )); then
        echo "The disposable PostgreSQL server did not become ready." >&2
        docker logs "$container" >&2
        exit 1
    fi
    sleep 1
done

run_sql() {
    docker exec --interactive "$container" psql -X --set=ON_ERROR_STOP=1 \
        --username=postgres --dbname=job_search_test --file=-
}

run_sql < db/migrations/001_accounts_and_job_postings.sql
if [[ "$mode" == --verify-password || "$mode" == --browser-app || "$mode" == --app-check ]]; then
    run_sql < db/migrations/002_account_passwords.sql
    run_sql < db/migrations/003_account_sign_in_email.sql
fi

if [[ "$mode" == --browser-app || "$mode" == --app-check ]]; then
    run_sql < db/migrations/004_sessions.sql
    server_image=$(docker build --quiet --file server/Dockerfile --target app .)
    server_container=$(docker run --detach --rm --init --network "container:$container" \
        --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
        --env HTTPS_HOST="$https_host" \
        --env NODE_EXTRA_CA_CERTS=/tmp/job-search-tls/cert.pem \
        "$server_image")
    for attempt in {1..30}; do
        if docker exec "$server_container" node -e \
            'fetch("https://127.0.0.1:3000/health", { signal: AbortSignal.timeout(1000) }).then(response => { if (!response.ok) process.exit(1); })' \
            >/dev/null 2>&1; then
            break
        fi
        if (( attempt == 30 )); then
            echo "The disposable HTTPS server did not become ready." >&2
            exit 1
        fi
        sleep 1
    done
    if [[ "$mode" == --app-check ]]; then
        docker exec "$server_container" sh -ec '
            for path in tests exercise src/local-auth-server.ts src/auth-check-form.html src/auth-check-form.js node_modules/typescript node_modules/@types; do
                if test -e "$path"; then
                    echo "Test, exercise, or dev-only path found in the app image: $path" >&2
                    exit 1
                fi
            done
            for required_path in src/app-server.ts web-dist/index.html; do
                if test ! -e "$required_path"; then
                    echo "Required product path missing from the app image: $required_path" >&2
                    exit 1
                fi
            done
        '
        cert_dir=$(mktemp -d)
        docker cp "$server_container:/tmp/job-search-tls/cert.pem" "$cert_dir/cert.pem"
        chmod 644 "$cert_dir/cert.pem"
        test_image=$(docker build --quiet --file server/Dockerfile --target app-tests .)
        docker run --rm --network "container:$container" \
            --mount "type=bind,source=$cert_dir/cert.pem,target=/tmp/app-cert.pem,readonly" \
            --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
            --env NODE_EXTRA_CA_CERTS=/tmp/app-cert.pem \
            "$test_image" \
            node --test tests/app-server.test.ts tests/job-postings.test.ts tests/web-app.test.ts
    else
        docker cp "$server_container:/tmp/job-search-tls/cert.pem" "$cert_dir/cert.pem"
        seed_image=$(docker build --quiet --file server/Dockerfile --target app-tests .)
        docker run --rm --network "container:$container" \
            --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
            "$seed_image" \
            node tests/fictional-account.ts
        printf 'Public certificate: %s\n' "$cert_dir/cert.pem"
        printf 'Open in your browser after trusting the certificate: https://127.0.0.1:3000/\n'
        read -r -p "Press Enter to remove the local app containers. "
    fi
elif [[ "$mode" == --verify-password ]]; then
    test_image=$(docker build --quiet --file server/Dockerfile --target password-tests .)
    # Share PostgreSQL's loopback interface without publishing a database port.
    docker run --rm --network "container:$container" \
        --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
        "$test_image"
else
    run_sql < db/tests/save_job_postings.sql
fi
