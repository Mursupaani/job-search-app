CREATE TABLE document_templates (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    doc_type text NOT NULL
        CHECK (doc_type IN ('cv', 'cover_letter')),
    font_family text NOT NULL DEFAULT 'sans'
        CHECK (font_family IN ('sans', 'serif', 'mono', 'dejavu-sans', 'dejavu-serif')),
    font_size_pt numeric(4, 2) NOT NULL DEFAULT 10.00
        CHECK (font_size_pt BETWEEN 8 AND 24),
    accent_color_hex text NOT NULL DEFAULT '#1f4e79'
        CHECK (accent_color_hex COLLATE "C" ~ '^#[0-9a-f]{6}$'),
    writing_style text NOT NULL DEFAULT 'direct_and_concise'
        CHECK (writing_style IN (
            'formal',
            'relaxed',
            'playful',
            'direct_and_concise',
            'warm_and_personable',
            'confident_and_results_focused'
        )),
    layout_options jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(layout_options) = 'object' AND octet_length(layout_options::text) <= 8192),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT document_templates_owner_doc_type_unique
        UNIQUE (owner_id, doc_type)
);

CREATE TABLE documents (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL,
    posting_id integer NOT NULL,
    doc_type text NOT NULL
        CHECK (doc_type IN ('cv', 'cover_letter')),
    language text NOT NULL
        CHECK (language IN ('en', 'fi')),
    writing_style text NOT NULL DEFAULT 'direct_and_concise'
        CHECK (writing_style IN (
            'formal',
            'relaxed',
            'playful',
            'direct_and_concise',
            'warm_and_personable',
            'confident_and_results_focused'
        )),
    current_version_id integer,
    baseline_version_id integer,
    last_reviewed_version_id integer,
    consistency_status text NOT NULL DEFAULT 'unchecked'
        CHECK (consistency_status IN ('unchecked', 'checking', 'clean', 'conflicts', 'failed')),
    consistency_findings jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(consistency_findings) = 'array' AND octet_length(consistency_findings::text) <= 65536),
    consistency_checked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT documents_id_owner_id_unique
        UNIQUE (id, owner_id),
    CONSTRAINT documents_posting_owner_doc_type_unique
        UNIQUE (posting_id, owner_id, doc_type),
    FOREIGN KEY (posting_id, owner_id) REFERENCES job_postings (id, owner_id) ON DELETE CASCADE
);

CREATE INDEX documents_owner_updated_idx
    ON documents (owner_id, updated_at DESC, id DESC);

CREATE TABLE document_versions (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id integer NOT NULL,
    owner_id integer NOT NULL,
    version_number integer NOT NULL
        CHECK (version_number >= 1),
    source text NOT NULL
        CHECK (source IN ('base_profile', 'ai_draft', 'user_edit', 'starting_point_copy')),
    language text NOT NULL
        CHECK (language IN ('en', 'fi')),
    writing_style text NOT NULL
        CHECK (writing_style IN (
            'formal',
            'relaxed',
            'playful',
            'direct_and_concise',
            'warm_and_personable',
            'confident_and_results_focused'
        )),
    content_json jsonb NOT NULL
        CHECK (jsonb_typeof(content_json) = 'object' AND octet_length(content_json::text) <= 262144),
    layout_json jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(layout_json) = 'object' AND octet_length(layout_json::text) <= 8192),
    contact_snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(contact_snapshot_json) = 'object' AND octet_length(contact_snapshot_json::text) <= 16384),
    typst_source text NOT NULL
        CHECK (char_length(typst_source) BETWEEN 1 AND 524288),
    change_summary text
        CHECK (
            change_summary IS NULL
            OR (char_length(btrim(change_summary)) BETWEEN 1 AND 4000 AND change_summary = btrim(change_summary))
        ),
    parent_version_id integer,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT document_versions_id_owner_id_unique
        UNIQUE (id, owner_id),
    CONSTRAINT document_versions_document_version_unique
        UNIQUE (document_id, version_number),
    FOREIGN KEY (document_id, owner_id) REFERENCES documents (id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (parent_version_id, owner_id) REFERENCES document_versions (id, owner_id) ON DELETE SET NULL (parent_version_id)
);

CREATE INDEX document_versions_document_created_idx
    ON document_versions (document_id, version_number DESC, id DESC);

ALTER TABLE documents
    ADD CONSTRAINT documents_current_version_owner_fk
        FOREIGN KEY (current_version_id, owner_id)
        REFERENCES document_versions (id, owner_id)
        ON DELETE SET NULL (current_version_id)
        DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT documents_baseline_version_owner_fk
        FOREIGN KEY (baseline_version_id, owner_id)
        REFERENCES document_versions (id, owner_id)
        ON DELETE SET NULL (baseline_version_id)
        DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT documents_last_reviewed_version_owner_fk
        FOREIGN KEY (last_reviewed_version_id, owner_id)
        REFERENCES document_versions (id, owner_id)
        ON DELETE SET NULL (last_reviewed_version_id)
        DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE background_jobs
    DROP CONSTRAINT background_jobs_job_type_check,
    DROP CONSTRAINT background_jobs_type_posting_check,
    ADD CONSTRAINT background_jobs_job_type_check
        CHECK (job_type IN (
            'posting_assessment',
            'cv_extract',
            'cv_draft',
            'cover_letter_draft',
            'consistency_check'
        )),
    ADD CONSTRAINT background_jobs_type_posting_check
        CHECK (
            (job_type IN ('posting_assessment', 'cv_draft', 'cover_letter_draft', 'consistency_check') AND posting_id IS NOT NULL)
            OR (job_type = 'cv_extract' AND posting_id IS NULL)
        );

CREATE UNIQUE INDEX background_jobs_active_posting_draft_idx
    ON background_jobs (posting_id, job_type)
    WHERE job_type IN ('cv_draft', 'cover_letter_draft', 'consistency_check')
        AND status IN (
            'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
            'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
        );
