ALTER TABLE job_postings
    ADD CONSTRAINT job_postings_id_owner_id_unique UNIQUE (id, owner_id),
    ADD COLUMN applied_at timestamptz,
    ADD COLUMN is_complete_override boolean NOT NULL DEFAULT false,
    ADD COLUMN summary text
        CHECK (
            summary IS NULL
            OR (
                char_length(btrim(summary)) BETWEEN 1 AND 2000
                AND summary = btrim(summary)
                AND summary COLLATE "C" !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
            )
        ),
    ADD COLUMN location text
        CHECK (
            location IS NULL
            OR (
                char_length(btrim(location)) BETWEEN 1 AND 200
                AND location = btrim(location)
                AND location COLLATE "C" !~ '[[:cntrl:]]'
            )
        ),
    ADD COLUMN work_arrangement text
        CHECK (
            work_arrangement IS NULL
            OR (
                char_length(btrim(work_arrangement)) BETWEEN 1 AND 120
                AND work_arrangement = btrim(work_arrangement)
                AND work_arrangement COLLATE "C" !~ '[[:cntrl:]]'
            )
        ),
    ADD COLUMN salary_range text
        CHECK (
            salary_range IS NULL
            OR (
                char_length(btrim(salary_range)) BETWEEN 1 AND 160
                AND salary_range = btrim(salary_range)
                AND salary_range COLLATE "C" !~ '[[:cntrl:]]'
            )
        ),
    ADD COLUMN contract_type text
        CHECK (
            contract_type IS NULL
            OR (
                char_length(btrim(contract_type)) BETWEEN 1 AND 120
                AND contract_type = btrim(contract_type)
                AND contract_type COLLATE "C" !~ '[[:cntrl:]]'
            )
        ),
    ADD COLUMN publication_date date,
    ADD COLUMN application_deadline_date date,
    ADD COLUMN extracted_benefits jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(extracted_benefits) = 'array' AND octet_length(extracted_benefits::text) <= 16384),
    ADD COLUMN hints_at_unstated_benefits boolean NOT NULL DEFAULT false,
    ADD COLUMN user_confirmed_details jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(user_confirmed_details) = 'object' AND octet_length(user_confirmed_details::text) <= 16384);

ALTER TABLE career_facts
    ADD COLUMN extraction_note text
        CHECK (
            extraction_note IS NULL
            OR (
                char_length(btrim(extraction_note)) BETWEEN 1 AND 1000
                AND extraction_note = btrim(extraction_note)
            )
        );

ALTER TABLE skills
    ADD COLUMN extraction_note text
        CHECK (
            extraction_note IS NULL
            OR (
                char_length(btrim(extraction_note)) BETWEEN 1 AND 1000
                AND extraction_note = btrim(extraction_note)
            )
        );

ALTER TABLE account_ai_settings
    ADD COLUMN auto_reassess_on_profile_change boolean NOT NULL DEFAULT false;

CREATE TABLE posting_assessments (
    posting_id integer PRIMARY KEY,
    owner_id integer NOT NULL,
    outcome text NOT NULL
        CHECK (outcome IN ('match', 'needs_review', 'below_minimums', 'incomplete')),
    skills_min numeric(5, 4)
        CHECK (skills_min IS NULL OR skills_min BETWEEN 0 AND 1),
    skills_max numeric(5, 4)
        CHECK (skills_max IS NULL OR skills_max BETWEEN 0 AND 1),
    skills_value numeric(5, 4)
        CHECK (skills_value IS NULL OR skills_value BETWEEN 0 AND 1),
    skills_status text NOT NULL
        CHECK (skills_status IN ('pass', 'fail', 'uncertain', 'not_applicable')),
    interests_min numeric(5, 4)
        CHECK (interests_min IS NULL OR interests_min BETWEEN 0 AND 1),
    interests_max numeric(5, 4)
        CHECK (interests_max IS NULL OR interests_max BETWEEN 0 AND 1),
    interests_value numeric(5, 4)
        CHECK (interests_value IS NULL OR interests_value BETWEEN 0 AND 1),
    interests_status text NOT NULL
        CHECK (interests_status IN ('pass', 'fail', 'uncertain', 'not_applicable')),
    practical_min numeric(5, 4)
        CHECK (practical_min IS NULL OR practical_min BETWEEN 0 AND 1),
    practical_max numeric(5, 4)
        CHECK (practical_max IS NULL OR practical_max BETWEEN 0 AND 1),
    practical_value numeric(5, 4)
        CHECK (practical_value IS NULL OR practical_value BETWEEN 0 AND 1),
    practical_status text NOT NULL
        CHECK (practical_status IN ('pass', 'fail', 'uncertain', 'not_applicable')),
    score_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(score_breakdown) = 'object' AND octet_length(score_breakdown::text) <= 65536),
    review_summary text
        CHECK (
            review_summary IS NULL
            OR (char_length(btrim(review_summary)) BETWEEN 1 AND 2000 AND review_summary = btrim(review_summary))
        ),
    evidence_fingerprint bytea NOT NULL
        CHECK (octet_length(evidence_fingerprint) = 32),
    is_stale boolean NOT NULL DEFAULT false,
    assessed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recalculated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT posting_assessments_posting_owner_unique
        UNIQUE (posting_id, owner_id),
    FOREIGN KEY (posting_id, owner_id) REFERENCES job_postings (id, owner_id) ON DELETE CASCADE,
    CONSTRAINT posting_assessments_skills_range_check
        CHECK (
            (skills_min IS NULL) = (skills_max IS NULL)
            AND (skills_min IS NULL OR skills_min <= skills_max)
            AND (skills_value IS NULL OR (skills_min IS NOT NULL AND skills_value = skills_min AND skills_value = skills_max))
        ),
    CONSTRAINT posting_assessments_interests_range_check
        CHECK (
            (interests_min IS NULL) = (interests_max IS NULL)
            AND (interests_min IS NULL OR interests_min <= interests_max)
            AND (interests_value IS NULL OR (interests_min IS NOT NULL AND interests_value = interests_min AND interests_value = interests_max))
        ),
    CONSTRAINT posting_assessments_practical_range_check
        CHECK (
            (practical_min IS NULL) = (practical_max IS NULL)
            AND (practical_min IS NULL OR practical_min <= practical_max)
            AND (practical_value IS NULL OR (practical_min IS NOT NULL AND practical_value = practical_min AND practical_value = practical_max))
        )
);

CREATE INDEX posting_assessments_owner_outcome_idx
    ON posting_assessments (owner_id, outcome, is_stale);

CREATE TABLE assessment_criteria (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    posting_id integer NOT NULL,
    owner_id integer NOT NULL,
    criterion_type text NOT NULL
        CHECK (criterion_type IN ('skill', 'preference')),
    name text NOT NULL
        CHECK (char_length(btrim(name)) BETWEEN 1 AND 200 AND name = btrim(name)),
    skill_importance text
        CHECK (skill_importance IS NULL OR skill_importance IN ('essential', 'bonus')),
    skill_match text
        CHECK (skill_match IS NULL OR skill_match IN ('full', 'partial', 'gap', 'unknown')),
    preference_id integer,
    preference_pool text
        CHECK (
            preference_pool IS NULL
            OR preference_pool IN ('day_to_day', 'role', 'company_and_team', 'industry', 'core_practical', 'benefits')
        ),
    criterion_key text
        CHECK (criterion_key IS NULL OR criterion_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'),
    qualitative_fit text
        CHECK (qualitative_fit IS NULL OR qualitative_fit IN ('clear_fit', 'partial_fit', 'mismatch', 'unknown')),
    rating numeric(5, 4)
        CHECK (rating IS NULL OR rating BETWEEN 0 AND 1),
    numeric_value numeric(14, 4)
        CHECK (numeric_value IS NULL OR numeric_value BETWEEN -1000000000 AND 1000000000),
    numeric_low numeric(14, 4)
        CHECK (numeric_low IS NULL OR numeric_low BETWEEN -1000000000 AND 1000000000),
    numeric_high numeric(14, 4)
        CHECK (numeric_high IS NULL OR numeric_high BETWEEN -1000000000 AND 1000000000),
    numeric_unit text
        CHECK (numeric_unit IS NULL OR (char_length(btrim(numeric_unit)) BETWEEN 1 AND 40 AND numeric_unit = btrim(numeric_unit))),
    selected_option text
        CHECK (selected_option IS NULL OR (char_length(btrim(selected_option)) BETWEEN 1 AND 80 AND selected_option = btrim(selected_option))),
    daily_office_access text
        CHECK (daily_office_access IS NULL OR daily_office_access IN ('confirmed', 'unclear', 'not_applicable')),
    posting_evidence text
        CHECK (posting_evidence IS NULL OR char_length(posting_evidence) <= 2000),
    profile_evidence text
        CHECK (profile_evidence IS NULL OR char_length(profile_evidence) <= 2000),
    FOREIGN KEY (posting_id, owner_id) REFERENCES posting_assessments (posting_id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (preference_id, owner_id) REFERENCES preferences (id, account_id) ON DELETE SET NULL (preference_id),
    CONSTRAINT assessment_criteria_numeric_range_check
        CHECK ((numeric_low IS NULL) = (numeric_high IS NULL) AND (numeric_low IS NULL OR numeric_low <= numeric_high)),
    CONSTRAINT assessment_criteria_type_fields_check
        CHECK (
            (criterion_type = 'skill' AND skill_importance IS NOT NULL AND skill_match IS NOT NULL AND preference_id IS NULL)
            OR (criterion_type = 'preference' AND skill_importance IS NULL AND skill_match IS NULL)
        )
);

CREATE INDEX assessment_criteria_posting_owner_idx
    ON assessment_criteria (posting_id, owner_id, id);

CREATE TABLE background_jobs (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    job_type text NOT NULL
        CHECK (job_type IN ('posting_assessment', 'cv_extract')),
    posting_id integer,
    uploaded_file_id integer,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN (
            'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
            'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching',
            'succeeded', 'failed_retryable', 'failed_terminal',
            'unconfirmed', 'cancelled'
        )),
    ai_request_attempt_id uuid REFERENCES ai_requests (attempt_id) ON DELETE SET NULL,
    evidence_fingerprint bytea
        CHECK (evidence_fingerprint IS NULL OR octet_length(evidence_fingerprint) = 32),
    input_payload jsonb
        CHECK (input_payload IS NULL OR (jsonb_typeof(input_payload) = 'object' AND octet_length(input_payload::text) <= 262144)),
    result_summary jsonb
        CHECK (result_summary IS NULL OR (jsonb_typeof(result_summary) = 'object' AND octet_length(result_summary::text) <= 16384)),
    error_message text
        CHECK (error_message IS NULL OR char_length(error_message) <= 1000),
    run_after timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    worker_claim_id uuid,
    claimed_at timestamptz,
    lease_expires_at timestamptz,
    attempts integer NOT NULL DEFAULT 0
        CHECK (attempts >= 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamptz,
    FOREIGN KEY (posting_id, owner_id) REFERENCES job_postings (id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_id, uploaded_file_id) REFERENCES uploaded_files (owner_id, id) ON DELETE SET NULL (uploaded_file_id),
    CONSTRAINT background_jobs_type_posting_check
        CHECK (
            (job_type = 'posting_assessment' AND posting_id IS NOT NULL)
            OR (job_type = 'cv_extract' AND posting_id IS NULL)
        )
);

CREATE UNIQUE INDEX background_jobs_active_posting_assessment_idx
    ON background_jobs (posting_id)
    WHERE job_type = 'posting_assessment'
        AND status IN (
            'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
            'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
        );

CREATE INDEX background_jobs_due_idx
    ON background_jobs (run_after, created_at, id)
    WHERE status IN ('queued', 'ready_to_dispatch', 'queued_budget', 'queued_pricing', 'queued_fx');

CREATE INDEX background_jobs_owner_created_idx
    ON background_jobs (owner_id, created_at DESC, id DESC);
