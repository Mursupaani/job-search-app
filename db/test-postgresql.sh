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

repo_root=$(cd "$(dirname "$0")/.." && pwd)
container=""
server_container=""
browser_network=""
cert_dir=""
cleanup() {
    if [[ -n "$server_container" ]]; then
        docker stop "$server_container" >/dev/null 2>&1 || true
        docker rm -f "$server_container" >/dev/null 2>&1 || true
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

postgres_image=$(awk '/^x-postgres-image:/ { print $NF; exit }' "$repo_root/compose.yaml")
if [[ "$postgres_image" != postgres:*@sha256:* ]]; then
    echo "Expected pinned x-postgres-image in compose.yaml, got: $postgres_image" >&2
    exit 1
fi

container=$(docker run --detach --rm "${network_args[@]}" \
    --mount "type=bind,source=$repo_root/db/migrations,target=/migrations,readonly" \
    --mount "type=bind,source=$repo_root/db/apply-migrations.sh,target=/usr/local/bin/apply-migrations.sh,readonly" \
    --env POSTGRES_HOST_AUTH_METHOD=trust \
    --env POSTGRES_DB=job_search_test \
    "$postgres_image" \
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

docker exec --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
    "$container" bash /usr/local/bin/apply-migrations.sh /migrations

if [[ "$mode" == --browser-app || "$mode" == --app-check ]]; then
    app_enc_key=$(openssl rand -hex 32)
    server_image=$(docker build --quiet --file server/Dockerfile --target app .)
    server_container=$(docker run --detach --init --network "container:$container" \
        --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test \
        --env HTTPS_HOST="$https_host" \
        --env AI_KEY_ENCRYPTION_KEY="$app_enc_key" \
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
            for path in tests exercise db src/local-auth-server.ts src/auth-check-form.html src/auth-check-form.js node_modules/typescript node_modules/@types; do
                if test -e "$path"; then
                    echo "Test, exercise, migration, or dev-only path found in the app image: $path" >&2
                    exit 1
                fi
            done
            for required_path in src/ai-crypto.ts src/ai-gateway.ts src/ai-limits.ts src/ai-redaction.ts src/ai-routes.ts src/app-server.ts src/career-profile.ts src/db.ts src/ecb-rates.ts src/gemini-client.ts src/http-request.ts src/matching-scoring.ts src/matching.ts web-dist/index.html; do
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
            node --test --test-concurrency=1 tests/ai-api.test.ts tests/ai-crypto.test.ts tests/ai-gateway.test.ts tests/ai-limits.test.ts tests/ai-redaction.test.ts tests/app-server.test.ts tests/career-profile.test.ts tests/db.test.ts tests/ecb-rates.test.ts tests/gemini-client.test.ts tests/http-response.test.ts tests/http-server.test.ts tests/job-postings.test.ts tests/matching-scoring.test.ts tests/matching.test.ts tests/web-app.test.ts
        docker kill --signal=SIGTERM "$server_container" >/dev/null
        exit_code=$(docker wait "$server_container")
        docker rm "$server_container" >/dev/null
        server_container=""
        if [[ "$exit_code" != "0" ]]; then
            echo "Expected graceful SIGTERM exit code 0, got $exit_code" >&2
            exit 1
        fi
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
    docker exec --env PGHOST=127.0.0.1 --env PGUSER=postgres --env PGDATABASE=job_search_test "$container" bash -euo pipefail -c '
        expected=$(cd /migrations && LC_ALL=C printf "%s\n" *.sql)
        actual=$(psql -X -At --set=ON_ERROR_STOP=1 --command="SELECT version FROM schema_migrations ORDER BY applied_at, version")
        if [[ "$actual" != "$expected" ]]; then
            printf "Unexpected schema_migrations rows:\n%s\nExpected:\n%s\n" "$actual" "$expected" >&2
            exit 1
        fi

        before=$(psql -X -At --set=ON_ERROR_STOP=1 --command="SELECT version, applied_at FROM schema_migrations ORDER BY version")
        bash /usr/local/bin/apply-migrations.sh /migrations
        after=$(psql -X -At --set=ON_ERROR_STOP=1 --command="SELECT version, applied_at FROM schema_migrations ORDER BY version")
        if [[ "$after" != "$before" ]]; then
            echo "Re-running migrations modified schema_migrations timestamps." >&2
            exit 1
        fi

        tmp_dir=$(mktemp -d)
        trap "rm -rf \"$tmp_dir\"" EXIT
        cp /migrations/*.sql "$tmp_dir/"

        printf "\n-- tampered\n" >> "$tmp_dir/001_accounts_and_job_postings.sql"
        if bash /usr/local/bin/apply-migrations.sh "$tmp_dir" >/dev/null 2>&1; then
            echo "Expected checksum mismatch to fail." >&2
            exit 1
        fi

        cp /migrations/001_accounts_and_job_postings.sql "$tmp_dir/001_accounts_and_job_postings.sql"
        cat > "$tmp_dir/999_failing_migration.sql" <<SQL
CREATE TABLE broken_migration_check (id integer);
SELECT 1 / 0;
SQL
        if bash /usr/local/bin/apply-migrations.sh "$tmp_dir" >/dev/null 2>&1; then
            echo "Expected failing migration to exit non-zero." >&2
            exit 1
        fi

        rolled_back=$(psql -X -At --set=ON_ERROR_STOP=1 --command="SELECT (to_regclass('\''public.broken_migration_check'\'') IS NULL) AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '\''999_failing_migration.sql'\'')")
        if [[ "$rolled_back" != "t" ]]; then
            echo "Failed migration did not roll back atomically." >&2
            exit 1
        fi

        rm -f "$tmp_dir/999_failing_migration.sql"
        cat > "$tmp_dir/998_valid_before_invalid.sql" <<SQL
CREATE TABLE invalid_filename_precheck (id integer);
SQL
        cat > "$tmp_dir/999-invalid-name.sql" <<SQL
SELECT 1;
SQL
        if bash /usr/local/bin/apply-migrations.sh "$tmp_dir" >/dev/null 2>&1; then
            echo "Expected invalid migration filename to exit non-zero." >&2
            exit 1
        fi

        prevalidated=$(psql -X -At --set=ON_ERROR_STOP=1 --command="SELECT (to_regclass('\''public.invalid_filename_precheck'\'') IS NULL) AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '\''998_valid_before_invalid.sql'\'')")
        if [[ "$prevalidated" != "t" ]]; then
            echo "Invalid migration filename did not abort before earlier valid migrations ran." >&2
            exit 1
        fi
    '
    run_sql < "$repo_root/db/tests/save_job_postings.sql"
    run_sql < "$repo_root/db/tests/career_profile.sql"
    run_sql < "$repo_root/db/tests/matching.sql"
    run_sql < "$repo_root/db/tests/job_posting_metadata.sql"
    run_sql < "$repo_root/db/tests/ai_gateway.sql"
fi
