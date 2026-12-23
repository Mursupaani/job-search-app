CREATE TABLE companies (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    name text NOT NULL
        CHECK (
            char_length(btrim(name)) BETWEEN 1 AND 200
            AND name = btrim(name)
            AND name COLLATE "C" !~ '[[:cntrl:]]'
        ),
    summary text
        CHECK (
            summary IS NULL
            OR (char_length(btrim(summary)) BETWEEN 1 AND 4000 AND summary = btrim(summary))
        ),
    summary_sources jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(summary_sources) = 'array' AND octet_length(summary_sources::text) <= 16384),
    summary_generated_at timestamptz,
    summary_status text NOT NULL DEFAULT 'none'
        CHECK (summary_status IN ('none', 'ready', 'needs_more_info')),
    extra_notes text
        CHECK (
            extra_notes IS NULL
            OR (
                char_length(btrim(extra_notes)) BETWEEN 1 AND 16000
                AND extra_notes = btrim(extra_notes)
            )
        ),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT companies_id_owner_id_unique
        UNIQUE (id, owner_id)
);

CREATE UNIQUE INDEX companies_owner_name_casefold_idx
    ON companies (owner_id, casefold(name COLLATE "pg_unicode_fast"));

CREATE INDEX companies_owner_updated_idx
    ON companies (owner_id, updated_at DESC, id DESC);

ALTER TABLE job_postings
    ADD COLUMN company_id integer,
    ADD CONSTRAINT job_postings_company_owner_fk
        FOREIGN KEY (company_id, owner_id)
        REFERENCES companies (id, owner_id)
        ON DELETE SET NULL (company_id);

CREATE INDEX job_postings_owner_company_idx
    ON job_postings (owner_id, company_id)
    WHERE company_id IS NOT NULL;

CREATE TABLE applications (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL,
    posting_id integer NOT NULL,
    company_id integer,
    applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    company_name text NOT NULL
        CHECK (
            char_length(btrim(company_name)) BETWEEN 1 AND 200
            AND company_name = btrim(company_name)
            AND company_name COLLATE "C" !~ '[[:cntrl:]]'
        ),
    position_title text NOT NULL
        CHECK (
            char_length(btrim(position_title)) BETWEEN 1 AND 200
            AND position_title = btrim(position_title)
            AND position_title COLLATE "C" !~ '[[:cntrl:]]'
        ),
    posting_summary text
        CHECK (
            posting_summary IS NULL
            OR (char_length(btrim(posting_summary)) BETWEEN 1 AND 4000 AND posting_summary = btrim(posting_summary))
        ),
    submitted_cv_version_id integer,
    submitted_cover_letter_version_id integer,
    cv_deleted_at timestamptz,
    cover_letter_deleted_at timestamptz,
    cv_photo_updated_after_submission boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT applications_id_owner_id_unique
        UNIQUE (id, owner_id),
    CONSTRAINT applications_posting_owner_unique
        UNIQUE (posting_id, owner_id),
    CONSTRAINT applications_cv_version_not_deleted_check
        CHECK (NOT (submitted_cv_version_id IS NOT NULL AND cv_deleted_at IS NOT NULL)),
    CONSTRAINT applications_cover_letter_version_not_deleted_check
        CHECK (NOT (submitted_cover_letter_version_id IS NOT NULL AND cover_letter_deleted_at IS NOT NULL)),
    FOREIGN KEY (posting_id, owner_id) REFERENCES job_postings (id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (company_id, owner_id) REFERENCES companies (id, owner_id) ON DELETE SET NULL (company_id),
    FOREIGN KEY (submitted_cv_version_id, owner_id) REFERENCES document_versions (id, owner_id) ON DELETE RESTRICT,
    FOREIGN KEY (submitted_cover_letter_version_id, owner_id) REFERENCES document_versions (id, owner_id) ON DELETE RESTRICT
);

CREATE INDEX applications_owner_applied_idx
    ON applications (owner_id, applied_at DESC, id DESC);

CREATE INDEX applications_owner_company_idx
    ON applications (owner_id, company_id)
    WHERE company_id IS NOT NULL;

CREATE INDEX applications_submitted_cv_version_idx
    ON applications (submitted_cv_version_id)
    WHERE submitted_cv_version_id IS NOT NULL;

CREATE INDEX applications_submitted_cover_letter_version_idx
    ON applications (submitted_cover_letter_version_id)
    WHERE submitted_cover_letter_version_id IS NOT NULL;

CREATE TABLE application_replies (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id integer NOT NULL,
    owner_id integer NOT NULL,
    received_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    content text NOT NULL
        CHECK (
            char_length(btrim(content)) BETWEEN 1 AND 16000
            AND content = btrim(content)
        ),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (application_id, owner_id) REFERENCES applications (id, owner_id) ON DELETE CASCADE
);

CREATE INDEX application_replies_app_received_idx
    ON application_replies (application_id, received_at ASC, id ASC);

ALTER TABLE background_jobs
    ADD COLUMN company_id integer,
    ADD CONSTRAINT background_jobs_company_owner_fk
        FOREIGN KEY (company_id, owner_id)
        REFERENCES companies (id, owner_id)
        ON DELETE CASCADE,
    DROP CONSTRAINT background_jobs_job_type_check,
    DROP CONSTRAINT background_jobs_type_posting_check,
    ADD CONSTRAINT background_jobs_job_type_check
        CHECK (job_type IN (
            'posting_assessment',
            'cv_extract',
            'cv_draft',
            'cover_letter_draft',
            'consistency_check',
            'company_summary'
        )),
    ADD CONSTRAINT background_jobs_type_posting_check
        CHECK (
            (job_type IN ('posting_assessment', 'cv_draft', 'cover_letter_draft', 'consistency_check') AND posting_id IS NOT NULL AND company_id IS NULL)
            OR (job_type = 'cv_extract' AND posting_id IS NULL AND company_id IS NULL)
            OR (job_type = 'company_summary' AND company_id IS NOT NULL AND posting_id IS NULL)
        );

CREATE UNIQUE INDEX background_jobs_active_company_summary_idx
    ON background_jobs (company_id)
    WHERE job_type = 'company_summary'
        AND status IN (
            'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
            'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
        );
