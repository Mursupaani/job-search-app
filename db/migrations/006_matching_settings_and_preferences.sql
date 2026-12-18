CREATE TABLE matching_settings (
    account_id integer PRIMARY KEY REFERENCES accounts (id),
    skills_minimum numeric(5, 4) NOT NULL DEFAULT 0.7000
        CHECK (skills_minimum BETWEEN 0 AND 1),
    interests_minimum numeric(5, 4) NOT NULL DEFAULT 0.7000
        CHECK (interests_minimum BETWEEN 0 AND 1),
    practical_fit_minimum numeric(5, 4) NOT NULL DEFAULT 0.7000
        CHECK (practical_fit_minimum BETWEEN 0 AND 1),
    essential_skill_weight numeric(8, 4) NOT NULL DEFAULT 2.0000
        CHECK (essential_skill_weight BETWEEN 0 AND 1000),
    bonus_skill_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (bonus_skill_weight BETWEEN 0 AND 1000),
    skill_full_credit numeric(5, 4) NOT NULL DEFAULT 1.0000
        CHECK (skill_full_credit BETWEEN 0 AND 1),
    skill_partial_credit numeric(5, 4) NOT NULL DEFAULT 0.5000
        CHECK (skill_partial_credit BETWEEN 0 AND 1),
    skill_gap_credit numeric(5, 4) NOT NULL DEFAULT 0.0000
        CHECK (skill_gap_credit BETWEEN 0 AND 1),
    interest_day_to_day_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (interest_day_to_day_weight BETWEEN 0 AND 1000),
    interest_role_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (interest_role_weight BETWEEN 0 AND 1000),
    interest_company_and_team_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (interest_company_and_team_weight BETWEEN 0 AND 1000),
    interest_industry_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (interest_industry_weight BETWEEN 0 AND 1000),
    interest_clear_fit_rating numeric(5, 4) NOT NULL DEFAULT 1.0000
        CHECK (interest_clear_fit_rating BETWEEN 0 AND 1),
    interest_partial_fit_rating numeric(5, 4) NOT NULL DEFAULT 0.5000
        CHECK (interest_partial_fit_rating BETWEEN 0 AND 1),
    interest_mismatch_rating numeric(5, 4) NOT NULL DEFAULT 0.0000
        CHECK (interest_mismatch_rating BETWEEN 0 AND 1),
    benefits_mode text NOT NULL DEFAULT 'capped_bonus'
        CHECK (benefits_mode IN ('capped_bonus', 'weighted')),
    benefits_max_bonus numeric(5, 4) NOT NULL DEFAULT 0.1000
        CHECK (benefits_max_bonus BETWEEN 0 AND 0.5),
    practical_core_weight numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (practical_core_weight BETWEEN 0 AND 1000),
    practical_benefits_weight numeric(8, 4) NOT NULL DEFAULT 0.2500
        CHECK (practical_benefits_weight BETWEEN 0 AND 1000),
    unclear_hybrid_office_policy text NOT NULL DEFAULT 'needs_review'
        CHECK (unclear_hybrid_office_policy IN ('pass', 'needs_review')),
    setup_completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT matching_settings_skill_weights_positive
        CHECK (essential_skill_weight + bonus_skill_weight > 0),
    CONSTRAINT matching_settings_skill_credits_order
        CHECK (skill_full_credit >= skill_partial_credit AND skill_partial_credit >= skill_gap_credit),
    CONSTRAINT matching_settings_interest_ratings_order
        CHECK (interest_clear_fit_rating >= interest_partial_fit_rating AND interest_partial_fit_rating >= interest_mismatch_rating)
);

CREATE TABLE preferences (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id integer NOT NULL REFERENCES accounts (id),
    pool text NOT NULL
        CHECK (pool IN ('day_to_day', 'role', 'company_and_team', 'industry', 'core_practical', 'benefits')),
    label text COLLATE pg_unicode_fast NOT NULL
        CHECK (char_length(label) BETWEEN 1 AND 160 AND label = btrim(label)),
    criterion_key text
        CHECK (criterion_key IS NULL OR criterion_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$'),
    status text NOT NULL DEFAULT 'decided'
        CHECK (status IN ('decided', 'unsure')),
    preference_value numeric(3, 1),
    multiplier numeric(8, 4) NOT NULL DEFAULT 1.0000
        CHECK (multiplier BETWEEN 0 AND 1000),
    value_type text NOT NULL DEFAULT 'qualitative'
        CHECK (value_type IN ('qualitative', 'numeric_range', 'categorical')),
    target_value numeric(14, 4)
        CHECK (target_value IS NULL OR target_value BETWEEN 0 AND 1000000000),
    zero_score_value numeric(14, 4)
        CHECK (zero_score_value IS NULL OR zero_score_value BETWEEN 0 AND 1000000000),
    numeric_unit text
        CHECK (numeric_unit IS NULL OR char_length(btrim(numeric_unit)) BETWEEN 1 AND 40),
    category_ratings jsonb,
    notes text
        CHECK (notes IS NULL OR char_length(btrim(notes)) BETWEEN 1 AND 500),
    sort_order integer NOT NULL DEFAULT 0,
    source text NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'interview', 'posting_followup')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, account_id),
    CONSTRAINT preferences_status_value_check
        CHECK (
            (status = 'decided' AND preference_value IN (-1.0, -0.5, 0.0, 0.5, 1.0))
            OR (status = 'unsure' AND preference_value IS NULL)
        ),
    CONSTRAINT preferences_pool_value_type_check
        CHECK (pool IN ('core_practical', 'benefits') OR value_type = 'qualitative'),
    CONSTRAINT preferences_numeric_fields_check
        CHECK (
            (
                value_type = 'numeric_range'
                AND (target_value IS NULL) = (zero_score_value IS NULL)
                AND (target_value IS NULL OR target_value <> zero_score_value)
                AND (NOT (status = 'decided' AND preference_value <> 0.0) OR target_value IS NOT NULL)
            )
            OR (
                value_type <> 'numeric_range'
                AND target_value IS NULL
                AND zero_score_value IS NULL
                AND numeric_unit IS NULL
            )
        ),
    CONSTRAINT preferences_categorical_fields_check
        CHECK (
            (
                value_type = 'categorical'
                AND category_ratings IS NOT NULL
                AND jsonb_typeof(category_ratings) = 'object'
                AND octet_length(category_ratings::text) <= 4096
            )
            OR (
                value_type <> 'categorical'
                AND category_ratings IS NULL
            )
        )
);

CREATE UNIQUE INDEX preferences_account_pool_label_casefold_idx
    ON preferences (account_id, pool, casefold(label));

CREATE UNIQUE INDEX preferences_account_criterion_key_idx
    ON preferences (account_id, criterion_key)
    WHERE criterion_key IS NOT NULL;

CREATE INDEX preferences_account_pool_order_idx
    ON preferences (account_id, pool, sort_order, id);

CREATE TABLE matching_interview_drafts (
    account_id integer PRIMARY KEY REFERENCES accounts (id),
    interview_draft jsonb NOT NULL
        CHECK (jsonb_typeof(interview_draft) = 'object' AND octet_length(interview_draft::text) <= 65536),
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
