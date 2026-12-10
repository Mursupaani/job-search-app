BEGIN;

ALTER TABLE accounts
    ADD COLUMN sign_in_email text COLLATE pg_unicode_fast;

CREATE UNIQUE INDEX accounts_sign_in_email_casefold_idx
    ON accounts (casefold(sign_in_email));

COMMIT;
