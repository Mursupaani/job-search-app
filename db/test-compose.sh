#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

if env -u POSTGRES_PASSWORD docker compose --env-file /dev/null config >/dev/null 2>&1; then
    echo "Expected docker compose config to fail when POSTGRES_PASSWORD is unset." >&2
    exit 1
fi

tmp_dir=$(mktemp -d)
project_suffix=$(printf '%s' "${tmp_dir##*/}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')
export COMPOSE_PROJECT_NAME="job-search-test-${project_suffix}"
POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_PASSWORD
if ! docker compose --env-file /dev/null config >/dev/null; then
    echo "Expected docker compose config to succeed when AI_KEY_ENCRYPTION_KEY is omitted." >&2
    exit 1
fi
AI_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
export AI_KEY_ENCRYPTION_KEY

compose() {
    docker compose --env-file /dev/null "$@"
}

cleanup() {
    compose down --volumes --remove-orphans --rmi local >/dev/null 2>&1 || true
    rm -rf "$tmp_dir"
}
trap cleanup EXIT

if ! compose up --build --wait --wait-timeout 90; then
    compose logs >&2 || true
    exit 1
fi

postgres_id=$(compose ps -q postgres)
if [[ -z "$postgres_id" ]]; then
    echo "PostgreSQL container is not running." >&2
    exit 1
fi
published_ports=$(docker inspect --format '{{range $port, $bindings := .NetworkSettings.Ports}}{{if $bindings}}{{$port}} {{end}}{{end}}' "$postgres_id")
if [[ -n "$published_ports" ]]; then
    echo "Unexpected published ports on postgres container: $published_ports" >&2
    exit 1
fi
postgres_networks=$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$postgres_id")
if [[ "$postgres_networks" != "${COMPOSE_PROJECT_NAME}_internal " ]]; then
    echo "Expected postgres to attach only to internal network, got: $postgres_networks" >&2
    exit 1
fi

migrate_id=$(compose ps -a -q migrate)
if [[ -z "$migrate_id" ]]; then
    echo "Migration container was not created." >&2
    exit 1
fi
migrate_exit=$(docker inspect --format '{{.State.ExitCode}}' "$migrate_id")
if [[ "$migrate_exit" != "0" ]]; then
    echo "Expected migrate container exit code 0, got $migrate_exit" >&2
    compose logs migrate >&2 || true
    exit 1
fi

compose exec -T app sh -ec '
    for path in tests exercise db scripts src/local-auth-server.ts src/auth-check-form.html src/auth-check-form.js node_modules/typescript node_modules/@types; do
        if test -e "$path"; then
            echo "Test, exercise, migration, or dev-only path found in app container: $path" >&2
            exit 1
        fi
    done
    for required_path in src/ai-crypto.ts src/ai-gateway.ts src/ai-limits.ts src/ai-redaction.ts src/ai-routes.ts src/app-server.ts src/career-profile.ts src/db.ts src/ecb-rates.ts src/gemini-client.ts src/matching-scoring.ts src/matching.ts web-dist/index.html; do
        if test ! -e "$required_path"; then
            echo "Required product path missing from app container: $required_path" >&2
            exit 1
        fi
    done
'

compose exec -T app cat /tmp/job-search-tls/cert.pem > "$tmp_dir/cert.pem"

health_body=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    https://127.0.0.1:3000/health)
if [[ "$health_body" != '{"status":"ok"}' ]]; then
    echo "Unexpected /health response: $health_body" >&2
    exit 1
fi

root_html=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    https://127.0.0.1:3000/)
if [[ "$root_html" != *'<div id="root"></div>'* ]]; then
    echo "Unexpected / HTML response." >&2
    exit 1
fi

session_body=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    https://127.0.0.1:3000/auth/session)
if [[ "$session_body" != '{"authenticated":false}' ]]; then
    echo "Unexpected /auth/session response: $session_body" >&2
    exit 1
fi

auth_check_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --output /dev/null --write-out '%{http_code}' --request POST \
    https://127.0.0.1:3000/auth/check)
if [[ "$auth_check_status" != "404" ]]; then
    echo "Expected 404 for POST /auth/check, got $auth_check_status" >&2
    exit 1
fi

for retired_path in /auth/check-form /auth/check-form.js /auth/signed-in; do
    retired_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
        --output /dev/null --write-out '%{http_code}' \
        "https://127.0.0.1:3000${retired_path}")
    if [[ "$retired_status" != "404" ]]; then
        echo "Expected 404 for GET $retired_path, got $retired_status" >&2
        exit 1
    fi
done

fictional_username="fictional-pilot"
member_username="fictional-member"
fictional_password=$(openssl rand -hex 18)
member_password=$(openssl rand -hex 18)
seed_output=$(printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$fictional_password" "$member_password" | \
    compose run --rm -T --build seed-fictional-account)
if [[ "$seed_output" != *'Seeded admin account: fictional-pilot'* ]] || [[ "$seed_output" != *'Seeded member account: fictional-member'* ]]; then
    echo "Unexpected seed output: $seed_output" >&2
    exit 1
fi

sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$fictional_username" "$fictional_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
        --cookie-jar "$tmp_dir/cookies.txt" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$sign_in_status" != "204" ]]; then
    echo "Expected 204 on sign-in, got $sign_in_status" >&2
    exit 1
fi

create_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    --dump-header "$tmp_dir/create-headers.txt" \
    --output "$tmp_dir/create-body.json" \
    --write-out '%{http_code}' \
    -H 'Origin: https://127.0.0.1:3000' \
    -H 'Content-Type: application/json' \
    -d '{"originalText":"Fictional Compose persistence check","sourceUrl":"https://jobs.example.test/compose-1"}' \
    https://127.0.0.1:3000/api/postings)
if [[ "$create_status" != "201" ]]; then
    echo "Expected 201 creating posting, got $create_status" >&2
    exit 1
fi

posting_location=$(tr -d '\r' < "$tmp_dir/create-headers.txt" | awk 'tolower($1) == "location:" { print $2; exit }')
if [[ ! "$posting_location" =~ ^/api/postings/[0-9]+$ ]]; then
    echo "Unexpected Location header: $posting_location" >&2
    exit 1
fi

created_body=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    "https://127.0.0.1:3000${posting_location}")
if [[ "$created_body" != *'Fictional Compose persistence check'* ]]; then
    echo "Expected saved posting body before restart." >&2
    exit 1
fi

admin_postings=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/api/postings)
if [[ "$admin_postings" != *'Kallio Software Example Oy'* ]] || [[ "$admin_postings" != *'Saimaa Cloud Example Oy'* ]] || [[ "$admin_postings" == *'Tammer Data Example Oy'* ]]; then
    echo "Unexpected seeded admin postings: $admin_postings" >&2
    exit 1
fi

admin_matching=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/api/matching)
if [[ "$admin_matching" != *'monthly_salary_eur'* ]] || [[ "$admin_matching" != *'Full-stack product engineering'* ]]; then
    echo "Unexpected seeded admin matching data: $admin_matching" >&2
    exit 1
fi

member_sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$member_username" "$member_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
        --cookie-jar "$tmp_dir/member-cookies.txt" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$member_sign_in_status" != "204" ]]; then
    echo "Expected 204 on member sign-in, got $member_sign_in_status" >&2
    exit 1
fi

member_session=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    https://127.0.0.1:3000/auth/session)
if [[ "$member_session" != *'"authenticated":true'* ]] || [[ "$member_session" != *'"role":"member"'* ]]; then
    echo "Expected member session with role member, got: $member_session" >&2
    exit 1
fi

member_profile=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    https://127.0.0.1:3000/api/profile)
if [[ "$member_profile" != *'"displayName":"Mika Example"'* ]]; then
    echo "Expected seeded fictional member profile, got: $member_profile" >&2
    exit 1
fi

member_postings=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    https://127.0.0.1:3000/api/postings)
if [[ "$member_postings" != *'Tammer Data Example Oy'* ]] || [[ "$member_postings" == *'Kallio Software Example Oy'* ]]; then
    echo "Unexpected seeded member postings: $member_postings" >&2
    exit 1
fi

member_matching=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    https://127.0.0.1:3000/api/matching)
if [[ "$member_matching" != *'"preferences":[]'* ]] || [[ "$member_matching" != *'"setupCompletedAt":null'* ]]; then
    echo "Expected fresh matching state for member, got: $member_matching" >&2
    exit 1
fi

cross_account_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    --output /dev/null --write-out '%{http_code}' \
    "https://127.0.0.1:3000${posting_location}")
if [[ "$cross_account_status" != "404" ]]; then
    echo "Expected 404 when member accesses admin posting, got $cross_account_status" >&2
    exit 1
fi

second_seed=$(printf '{}\n' | compose run --rm -T seed-fictional-account)
if [[ "$second_seed" != *'Admin account already exists: fictional-pilot'* ]] || [[ "$second_seed" != *'Member account already exists: fictional-member'* ]]; then
    echo "Expected idempotent re-seed output, got: $second_seed" >&2
    exit 1
fi

admin_session_after_reseed=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/auth/session)
if [[ "$admin_session_after_reseed" != *'"authenticated":true'* ]]; then
    echo "Expected admin session to stay active after idempotent re-seed, got: $admin_session_after_reseed" >&2
    exit 1
fi

matching_put_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    --output /dev/null --write-out '%{http_code}' \
    --request PUT \
    -H 'Origin: https://127.0.0.1:3000' \
    -H 'Content-Type: application/json' \
    -d '{"skillsMinimum":0.75}' \
    https://127.0.0.1:3000/api/matching/settings)
if [[ "$matching_put_status" != "200" ]]; then
    echo "Expected 200 saving matching settings, got $matching_put_status" >&2
    exit 1
fi

ai_settings_status=$(curl --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    --output /dev/null --write-out '%{http_code}' \
    --request PUT \
    -H 'Origin: https://127.0.0.1:3000' \
    -H 'Content-Type: application/json' \
    -d '{"assessmentModel":null,"draftingModel":null,"previewBeforeSend":true,"monthlyTokenLimit":"100000","monthlySpendingCapAmount":null,"monthlySpendingCapCurrency":null}' \
    https://127.0.0.1:3000/api/ai/settings)
if [[ "$ai_settings_status" != "200" ]]; then
    echo "Expected 200 saving AI settings, got $ai_settings_status" >&2
    exit 1
fi

ai_preview_body=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    --request POST \
    -H 'Origin: https://127.0.0.1:3000' \
    -H 'Content-Type: application/json' \
    -d '{"modelId":"gemini-2.5-flash","promptText":"Fictional restart preview check","maxOutputTokens":16,"includeConfirmedProfile":false}' \
    https://127.0.0.1:3000/api/ai/requests)
ai_attempt_id=$(printf '%s' "$ai_preview_body" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); if (d.request.status !== "awaiting_preview") process.exit(1); console.log(d.request.attemptId);')
if [[ -z "$ai_attempt_id" ]]; then
    echo "Expected awaiting_preview request before restart." >&2
    exit 1
fi

compose down
if ! compose up --wait --wait-timeout 90; then
    compose logs >&2 || true
    exit 1
fi

migrate_id_after=$(compose ps -a -q migrate)
migrate_exit_after=$(docker inspect --format '{{.State.ExitCode}}' "$migrate_id_after")
if [[ "$migrate_exit_after" != "0" ]]; then
    echo "Expected idempotent migrate exit code 0 after restart, got $migrate_exit_after" >&2
    compose logs migrate >&2 || true
    exit 1
fi

compose exec -T app cat /tmp/job-search-tls/cert.pem > "$tmp_dir/cert-after-restart.pem"
if cmp -s "$tmp_dir/cert.pem" "$tmp_dir/cert-after-restart.pem"; then
    echo "Expected ephemeral TLS certificate to regenerate across container restart." >&2
    exit 1
fi

session_after=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/auth/session)
if [[ "$session_after" != *'"authenticated":true'* ]] || [[ "$session_after" != *'"role":"admin"'* ]]; then
    echo "Expected admin session to persist across restart, got: $session_after" >&2
    exit 1
fi

reopened_body=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    "https://127.0.0.1:3000${posting_location}")
if [[ "$reopened_body" != *'Fictional Compose persistence check'* ]]; then
    echo "Expected saved posting to persist across restart." >&2
    exit 1
fi

reopened_profile=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/api/profile)
if [[ "$reopened_profile" != *'"displayName":"Aino Example"'* ]] || [[ "$reopened_profile" != *'"Seed Inventory Tracker"'* ]]; then
    echo "Expected seeded fictional profile to persist across restart." >&2
    exit 1
fi

reopened_matching=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/api/matching)
if [[ "$reopened_matching" != *'"skillsMinimum":0.75'* ]]; then
    echo "Expected saved matching settings to persist across restart, got: $reopened_matching" >&2
    exit 1
fi

reopened_ai_req=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    "https://127.0.0.1:3000/api/ai/requests/${ai_attempt_id}")
if [[ "$reopened_ai_req" != *'"status":"awaiting_preview"'* ]] || [[ "$reopened_ai_req" != *'Fictional restart preview check'* ]]; then
    echo "Expected pending AI preview to persist across restart without dispatching, got: $reopened_ai_req" >&2
    exit 1
fi

new_admin_password=$(openssl rand -hex 18)
new_member_password=$(openssl rand -hex 18)
reset_output=$(printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$new_admin_password" "$new_member_password" | \
    compose run --rm -T seed-fictional-account node tests/fictional-account.ts --reset-passwords)
if [[ "$reset_output" != *'Reset password for admin account: fictional-pilot'* ]] || [[ "$reset_output" != *'Reset password for member account: fictional-member'* ]]; then
    echo "Unexpected --reset-passwords output: $reset_output" >&2
    exit 1
fi

session_after_reset=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/cookies.txt" \
    https://127.0.0.1:3000/auth/session)
if [[ "$session_after_reset" != '{"authenticated":false}' ]]; then
    echo "Expected admin session to be revoked after --reset-passwords, got: $session_after_reset" >&2
    exit 1
fi

member_session_after_reset=$(curl --fail --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
    --cookie "$tmp_dir/member-cookies.txt" \
    https://127.0.0.1:3000/auth/session)
if [[ "$member_session_after_reset" != '{"authenticated":false}' ]]; then
    echo "Expected member session to be revoked after --reset-passwords, got: $member_session_after_reset" >&2
    exit 1
fi

old_admin_sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$fictional_username" "$fictional_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$old_admin_sign_in_status" != "401" ]]; then
    echo "Expected 401 signing in with old admin password after reset, got $old_admin_sign_in_status" >&2
    exit 1
fi

old_member_sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$member_username" "$member_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$old_member_sign_in_status" != "401" ]]; then
    echo "Expected 401 signing in with old member password after reset, got $old_member_sign_in_status" >&2
    exit 1
fi

reset_sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$fictional_username" "$new_admin_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$reset_sign_in_status" != "204" ]]; then
    echo "Expected 204 signing in with rotated admin password, got $reset_sign_in_status" >&2
    exit 1
fi

reset_member_sign_in_status=$(printf '{"identifier":"%s","password":"%s"}' "$member_username" "$new_member_password" | \
    curl --silent --show-error --cacert "$tmp_dir/cert-after-restart.pem" \
        --output /dev/null --write-out '%{http_code}' \
        -H 'Origin: https://127.0.0.1:3000' \
        -H 'Content-Type: application/json' \
        --data-binary @- \
        https://127.0.0.1:3000/auth/sign-in)
if [[ "$reset_member_sign_in_status" != "204" ]]; then
    echo "Expected 204 signing in with rotated member password, got $reset_member_sign_in_status" >&2
    exit 1
fi
