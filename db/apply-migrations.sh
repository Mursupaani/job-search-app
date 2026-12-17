#!/usr/bin/env bash
set -euo pipefail

migrations_dir=${1:-db/migrations}
if [[ ! -d "$migrations_dir" || ! -r "$migrations_dir" ]]; then
    printf 'Migrations directory not readable: %s\n' "$migrations_dir" >&2
    exit 1
fi

sha256_file() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{ print $1 }'
    else
        shasum -a 256 "$1" | awk '{ print $1 }'
    fi
}

cd "$migrations_dir"
shopt -s nullglob
export LC_ALL=C
migration_files=(*.sql)
if (( ${#migration_files[@]} == 0 )); then
    printf 'No migration files found in %s\n' "$migrations_dir" >&2
    exit 1
fi

for file in "${migration_files[@]}"; do
    if [[ ! "$file" =~ ^[0-9]+_[a-z0-9_]+\.sql$ ]]; then
        printf 'Invalid migration filename: %s\n' "$file" >&2
        exit 1
    fi
done

{
    cat <<'SQL'
SET lock_timeout = '5s';
SET statement_timeout = '60s';
SELECT pg_advisory_lock(hashtextextended('job_search_schema_migrations', 0));
CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
SQL

    for file in "${migration_files[@]}"; do
        checksum=$(sha256_file "$file")
        cat <<SQL
\set migration_version '$file'
\set migration_checksum '$checksum'
SELECT EXISTS (
    SELECT 1 FROM schema_migrations WHERE version = :'migration_version'
) AS already_applied,
EXISTS (
    SELECT 1 FROM schema_migrations
    WHERE version = :'migration_version' AND checksum = :'migration_checksum'
) AS checksum_matches
\gset
\if :already_applied
  \if :checksum_matches
    \echo Skipping already applied migration :migration_version
  \else
    \warn Checksum mismatch for already applied migration :migration_version
    DO \$\$ BEGIN RAISE EXCEPTION 'Migration checksum mismatch'; END \$\$;
  \endif
\else
  \echo Applying migration :migration_version
  BEGIN;
  \i $file
  INSERT INTO schema_migrations (version, checksum)
  VALUES (:'migration_version', :'migration_checksum');
  COMMIT;
\endif
SQL
    done

    cat <<'SQL'
SELECT pg_advisory_unlock(hashtextextended('job_search_schema_migrations', 0));
SQL
} | psql -X -v ON_ERROR_STOP=1 --file=-
