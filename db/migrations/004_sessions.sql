BEGIN;

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    account_id integer NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);

COMMIT;
