#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf 'Usage: %s [--reset [--yes] | --reset-passwords | --stop | --ephemeral]\n' "$0"
    printf '\n'
    printf 'Start or manage the local HTTPS Job Search app stack with Docker Compose.\n'
    printf '\n'
    printf 'Options:\n'
    printf '  (default)          Start persistent Compose stack, create .env if missing,\n'
    printf '                     seed fictional admin + member accounts on first run,\n'
    printf '                     and export the active public TLS certificate to\n'
    printf '                     local-https-cert.pem.\n'
    printf '  --reset            Wipe the persistent local database (postgres_data),\n'
    printf '                     restart Compose, and reseed fictional accounts.\n'
    printf '  --yes, -y          Skip the confirmation prompt (valid only with --reset).\n'
    printf '  --reset-passwords  Rotate disposable passwords for the seeded accounts in\n'
    printf '                     the persistent stack (revokes their existing sessions).\n'
    printf '  --stop             Stop the persistent Compose stack and remove\n'
    printf '                     local-https-cert.pem.\n'
    printf '  --ephemeral        Run an isolated throwaway Compose stack without .env\n'
    printf '                     and wipe its containers and database on Enter.\n'
    printf '  -h, --help         Show this help message and exit.\n'
}

mode=""
assume_yes=false
set_mode() {
    local next=$1
    if [[ -n "$mode" && "$mode" != "$next" ]]; then
        printf 'Cannot combine --%s with --%s.\n' "$mode" "$next" >&2
        usage >&2
        exit 1
    fi
    mode=$next
}

while (( $# > 0 )); do
    case "$1" in
        --ephemeral)
            set_mode "ephemeral"
            ;;
        --reset)
            set_mode "reset"
            ;;
        --reset-passwords)
            set_mode "reset-passwords"
            ;;
        --stop)
            set_mode "stop"
            ;;
        --yes|-y)
            assume_yes=true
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

if [[ "$assume_yes" == true && "$mode" != "reset" ]]; then
    echo "The --yes/-y flag is valid only with --reset." >&2
    usage >&2
    exit 1
fi

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"
cert_file="$repo_root/local-https-cert.pem"

if [[ "$mode" == "reset" && "$assume_yes" != true ]]; then
    read -r -p "This will wipe the local persistent database (postgres_data). Continue? [y/N] " reply || reply=""
    case "$reply" in
        y|Y) ;;
        *)
            echo "Reset cancelled."
            exit 1
            ;;
    esac
fi

if ! docker info >/dev/null 2>&1; then
    echo "Docker does not appear to be running. Start Docker Desktop or the Docker daemon and retry." >&2
    exit 1
fi

print_seeded_credentials() {
    local seed_output=$1
    local admin_password=$2
    local member_password=$3
    printf '%s\n' "$seed_output"
    if [[ "$seed_output" == *"Seeded admin account:"* || "$seed_output" == *"Reset password for admin account:"* ]]; then
        printf 'Fictional username: fictional-pilot\n'
        printf 'Fictional email: Fictional.Pilot@Example.test\n'
        printf 'Disposable password: %s\n' "$admin_password"
    fi
    if [[ "$seed_output" == *"Seeded member account:"* || "$seed_output" == *"Reset password for member account:"* ]]; then
        printf 'Fictional member username: fictional-member\n'
        printf 'Fictional member email: Fictional.Member@Example.test\n'
        printf 'Fictional member password: %s\n' "$member_password"
    fi
}

if [[ "$mode" == "stop" ]]; then
    docker compose down
    rm -f "$cert_file"
    echo "Stopped persistent Compose stack and removed local-https-cert.pem."
    exit 0
fi

if [[ "$mode" == "ephemeral" ]]; then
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
        echo "Failed to start ephemeral stack. If the persistent stack is using port 3000, stop it first with: bash scripts/dev.sh --stop" >&2
        exit 1
    fi

    admin_password=$(openssl rand -hex 18)
    member_password=$(openssl rand -hex 18)
    seed_output=$(printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$admin_password" "$member_password" | \
        docker compose --env-file /dev/null run --rm -T --build seed-fictional-account)
    print_seeded_credentials "$seed_output" "$admin_password" "$member_password"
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

    if [[ "$mode" == "reset" ]]; then
        docker compose down --volumes
    fi

    docker compose up --build --wait

    admin_password=$(openssl rand -hex 18)
    member_password=$(openssl rand -hex 18)
    if [[ "$mode" == "reset-passwords" ]]; then
        seed_output=$(printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$admin_password" "$member_password" | \
            docker compose run --rm -T --build seed-fictional-account node tests/fictional-account.ts --reset-passwords)
    else
        seed_output=$(printf '{"adminPassword":"%s","memberPassword":"%s"}\n' "$admin_password" "$member_password" | \
            docker compose run --rm -T --build seed-fictional-account)
    fi
    print_seeded_credentials "$seed_output" "$admin_password" "$member_password"

    rm -f "$cert_file"
    docker compose exec -T app cat /tmp/job-search-tls/cert.pem > "$cert_file"
    chmod 644 "$cert_file"

    printf 'Public certificate: %s\n' "$cert_file"
    printf 'Open in your browser after trusting the certificate: https://127.0.0.1:3000/\n'
    printf 'Stop later with: bash scripts/dev.sh --stop (or reset database with: bash scripts/dev.sh --reset)\n'
fi
