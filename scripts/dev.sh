#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf 'Usage: %s [--ephemeral | --reset-passwords]\n' "$0"
    printf '\n'
    printf 'Start the local HTTPS Job Search app stack with Docker Compose.\n'
    printf '\n'
    printf 'Options:\n'
    printf '  (default)          Start persistent Compose stack, create .env if missing,\n'
    printf '                     seed fictional admin + member accounts on first run,\n'
    printf '                     and export the active public TLS certificate.\n'
    printf '  --reset-passwords  Rotate disposable passwords for the seeded accounts in\n'
    printf '                     the persistent stack (revokes their existing sessions).\n'
    printf '  --ephemeral        Run an isolated throwaway Compose stack without .env\n'
    printf '                     and wipe its containers and database on Enter.\n'
    printf '  -h, --help         Show this help message and exit.\n'
}

ephemeral=false
reset_passwords=false
while (( $# > 0 )); do
    case "$1" in
        --ephemeral)
            ephemeral=true
            ;;
        --reset-passwords)
            reset_passwords=true
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            usage >&2
            exit 1
            ;;
    esac
    shift
done

if [[ "$ephemeral" == true && "$reset_passwords" == true ]]; then
    echo "Cannot combine --ephemeral with --reset-passwords." >&2
    usage >&2
    exit 1
fi

if ! docker info >/dev/null 2>&1; then
    echo "Docker does not appear to be running. Start Docker Desktop or the Docker daemon and retry." >&2
    exit 1
fi

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

if [[ "$ephemeral" == true ]]; then
    cert_dir=$(mktemp -d)
    project_suffix=$(printf '%s' "${cert_dir##*/}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')
    export COMPOSE_PROJECT_NAME="job-search-ephemeral-${project_suffix}"
    POSTGRES_PASSWORD=$(openssl rand -hex 24)
    AI_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
    export POSTGRES_PASSWORD AI_KEY_ENCRYPTION_KEY

    cleanup_ephemeral() {
        docker compose --env-file /dev/null down --volumes --remove-orphans >/dev/null 2>&1 || true
        rm -rf "$cert_dir"
    }
    trap cleanup_ephemeral EXIT
    trap 'exit 130' INT TERM

    if ! docker compose --env-file /dev/null up --build --wait; then
        echo "Failed to start ephemeral stack. If the persistent stack is using port 3000, stop it first with: docker compose down" >&2
        exit 1
    fi

    docker compose --env-file /dev/null run --rm --build seed-fictional-account
    docker compose --env-file /dev/null exec -T app cat /tmp/job-search-tls/cert.pem > "$cert_dir/cert.pem"

    printf 'Public certificate: %s\n' "$cert_dir/cert.pem"
    printf 'Open in your browser after trusting the certificate: https://127.0.0.1:3000/\n'
    read -r -p "Press Enter to stop and remove the ephemeral app containers and database. " || true
else
    if [[ ! -f "$repo_root/.env" ]]; then
        pg_password=$(openssl rand -hex 24)
        ai_enc_key=$(openssl rand -hex 32)
        (
            umask 077
            {
                printf 'POSTGRES_DB=job_search\n'
                printf 'POSTGRES_USER=job_search\n'
                printf 'POSTGRES_PASSWORD=%s\n' "$pg_password"
                printf '\n'
                printf 'AI_KEY_ENCRYPTION_KEY=%s\n' "$ai_enc_key"
                printf '\n'
                printf 'GEMINI_API_KEY=\n'
            } > "$repo_root/.env"
        )
        echo "Created gitignored .env with generated local POSTGRES_PASSWORD and AI_KEY_ENCRYPTION_KEY."
    fi

    docker compose up --build --wait

    if [[ "$reset_passwords" == true ]]; then
        docker compose run --rm --build seed-fictional-account node tests/fictional-account.ts --reset-passwords
    else
        docker compose run --rm --build seed-fictional-account
    fi

    cert_dir=$(mktemp -d)
    docker compose exec -T app cat /tmp/job-search-tls/cert.pem > "$cert_dir/cert.pem"

    printf 'Public certificate: %s\n' "$cert_dir/cert.pem"
    printf 'Open in your browser after trusting the certificate: https://127.0.0.1:3000/\n'
    printf 'Stop later with: docker compose down (add --volumes to wipe the local database)\n'
fi
