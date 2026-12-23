CREATE TABLE uploaded_files (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL REFERENCES accounts (id),
    purpose text NOT NULL
        CHECK (purpose IN ('cv_pdf')),
    original_filename text NOT NULL
        CHECK (
            char_length(btrim(original_filename)) BETWEEN 1 AND 255
            AND original_filename = btrim(original_filename)
            AND original_filename COLLATE "C" !~ '[[:cntrl:]]'
            AND original_filename !~ '[/\\]'
        ),
    byte_size integer NOT NULL
        CHECK (byte_size BETWEEN 1 AND 20971520),
    sha256 bytea NOT NULL
        CHECK (octet_length(sha256) = 32),
    ciphertext bytea NOT NULL
        CHECK (octet_length(ciphertext) BETWEEN 1 AND 20971520),
    iv bytea NOT NULL
        CHECK (octet_length(iv) = 12),
    tag bytea NOT NULL
        CHECK (octet_length(tag) = 16),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uploaded_files_ciphertext_size_check
        CHECK (octet_length(ciphertext) = byte_size),
    CONSTRAINT uploaded_files_owner_id_id_unique
        UNIQUE (owner_id, id)
);

CREATE INDEX uploaded_files_owner_created_idx
    ON uploaded_files (owner_id, created_at DESC, id DESC);
