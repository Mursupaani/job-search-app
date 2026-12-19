ALTER TABLE accounts
    ADD COLUMN role text NOT NULL DEFAULT 'member'
        CHECK (role IN ('admin', 'member'));

CREATE TABLE app_ai_settings (
    id smallint PRIMARY KEY DEFAULT 1
        CHECK (id = 1),
    gemini_api_key_ciphertext bytea,
    gemini_api_key_iv bytea,
    gemini_api_key_tag bytea,
    gemini_api_key_updated_at timestamptz,
    monthly_spending_cap_amount numeric(12, 4)
        CHECK (monthly_spending_cap_amount IS NULL OR monthly_spending_cap_amount BETWEEN 0 AND 1000000),
    monthly_spending_cap_currency text
        CHECK (monthly_spending_cap_currency IS NULL OR monthly_spending_cap_currency IN ('USD', 'EUR')),
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT app_ai_settings_key_tuple_check
        CHECK (
            (
                gemini_api_key_ciphertext IS NULL
                AND gemini_api_key_iv IS NULL
                AND gemini_api_key_tag IS NULL
                AND gemini_api_key_updated_at IS NULL
            )
            OR (
                gemini_api_key_ciphertext IS NOT NULL
                AND octet_length(gemini_api_key_ciphertext) BETWEEN 1 AND 4096
                AND gemini_api_key_iv IS NOT NULL
                AND octet_length(gemini_api_key_iv) = 12
                AND gemini_api_key_tag IS NOT NULL
                AND octet_length(gemini_api_key_tag) = 16
                AND gemini_api_key_updated_at IS NOT NULL
            )
        ),
    CONSTRAINT app_ai_settings_cap_pair_check
        CHECK ((monthly_spending_cap_amount IS NULL) = (monthly_spending_cap_currency IS NULL))
);

INSERT INTO app_ai_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE account_ai_settings (
    account_id integer PRIMARY KEY REFERENCES accounts (id),
    assessment_model text
        CHECK (assessment_model IS NULL OR assessment_model COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
    drafting_model text
        CHECK (drafting_model IS NULL OR drafting_model COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
    preview_before_send boolean NOT NULL DEFAULT false,
    monthly_token_limit bigint
        CHECK (monthly_token_limit IS NULL OR monthly_token_limit BETWEEN 1 AND 1000000000000),
    monthly_spending_cap_amount numeric(12, 4)
        CHECK (monthly_spending_cap_amount IS NULL OR monthly_spending_cap_amount BETWEEN 0 AND 1000000),
    monthly_spending_cap_currency text
        CHECK (monthly_spending_cap_currency IS NULL OR monthly_spending_cap_currency IN ('USD', 'EUR')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT account_ai_settings_cap_pair_check
        CHECK ((monthly_spending_cap_amount IS NULL) = (monthly_spending_cap_currency IS NULL))
);

CREATE TABLE model_prices (
    model_id text PRIMARY KEY
        CHECK (model_id COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
    display_name text NOT NULL
        CHECK (
            char_length(btrim(display_name)) BETWEEN 1 AND 120
            AND display_name = btrim(display_name)
            AND display_name COLLATE "C" !~ '[[:cntrl:]]'
        ),
    supports_assessment boolean NOT NULL DEFAULT true,
    supports_drafting boolean NOT NULL DEFAULT true,
    input_usd_per_million numeric(12, 6) NOT NULL
        CHECK (input_usd_per_million BETWEEN 0 AND 100000),
    cached_input_usd_per_million numeric(12, 6) NOT NULL
        CHECK (cached_input_usd_per_million BETWEEN 0 AND 100000),
    output_usd_per_million numeric(12, 6) NOT NULL
        CHECK (output_usd_per_million BETWEEN 0 AND 100000),
    verified_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE exchange_rates (
    rate_date date PRIMARY KEY,
    usd_per_eur numeric(12, 6) NOT NULL
        CHECK (usd_per_eur > 0 AND usd_per_eur <= 1000),
    fetched_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ai_requests (
    attempt_id uuid PRIMARY KEY,
    account_id integer NOT NULL REFERENCES accounts (id),
    task_type text NOT NULL
        CHECK (task_type IN (
            'gateway_test', 'posting_assessment', 'cv_extract',
            'cv_draft', 'cover_letter_draft', 'consistency_check', 'company_summary'
        )),
    model_id text NOT NULL
        CHECK (model_id COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
    billing_month text NOT NULL
        CHECK (billing_month COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    status text NOT NULL
        CHECK (status IN (
            'needs_clean_excerpt', 'awaiting_preview', 'awaiting_confirm',
            'confirmed', 'queued_budget', 'queued_pricing', 'queued_fx',
            'dispatching', 'succeeded', 'failed_retryable', 'failed_terminal',
            'unconfirmed', 'cancelled'
        )),
    requires_preview boolean NOT NULL DEFAULT false,
    payload_hash bytea
        CHECK (payload_hash IS NULL OR octet_length(payload_hash) = 32),
    confirmed_hash bytea
        CHECK (confirmed_hash IS NULL OR octet_length(confirmed_hash) = 32),
    confirm_nonce_hash bytea
        CHECK (confirm_nonce_hash IS NULL OR octet_length(confirm_nonce_hash) = 32),
    confirm_nonce_expires_at timestamptz,
    staged_payload_ciphertext bytea,
    staged_payload_iv bytea,
    staged_payload_tag bytea,
    worker_claim_id uuid,
    claimed_at timestamptz,
    lease_expires_at timestamptz,
    max_output_tokens integer NOT NULL
        CHECK (max_output_tokens BETWEEN 1 AND 65536),
    estimated_input_tokens integer NOT NULL
        CHECK (estimated_input_tokens BETWEEN 0 AND 10000000),
    reserved_tokens bigint NOT NULL DEFAULT 0
        CHECK (reserved_tokens BETWEEN 0 AND 1000000000),
    reserved_usd numeric(14, 6)
        CHECK (reserved_usd IS NULL OR reserved_usd BETWEEN 0 AND 1000000),
    reserved_eur numeric(14, 6)
        CHECK (reserved_eur IS NULL OR reserved_eur BETWEEN 0 AND 1000000),
    prompt_tokens integer
        CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
    cached_input_tokens integer
        CHECK (cached_input_tokens IS NULL OR cached_input_tokens >= 0),
    output_tokens integer
        CHECK (output_tokens IS NULL OR output_tokens >= 0),
    thinking_tokens integer
        CHECK (thinking_tokens IS NULL OR thinking_tokens >= 0),
    total_tokens integer
        CHECK (total_tokens IS NULL OR total_tokens >= 0),
    pricing_snapshot jsonb
        CHECK (
            pricing_snapshot IS NULL
            OR (jsonb_typeof(pricing_snapshot) = 'object' AND octet_length(pricing_snapshot::text) <= 2048)
        ),
    fx_rate_date date,
    fx_usd_per_eur numeric(12, 6)
        CHECK (fx_usd_per_eur IS NULL OR (fx_usd_per_eur > 0 AND fx_usd_per_eur <= 1000)),
    estimated_cost_usd numeric(14, 6)
        CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd BETWEEN 0 AND 1000000),
    estimated_cost_eur numeric(14, 6)
        CHECK (estimated_cost_eur IS NULL OR estimated_cost_eur BETWEEN 0 AND 1000000),
    pricing_missing boolean NOT NULL DEFAULT false,
    block_reason text
        CHECK (block_reason IS NULL OR block_reason IN (
            'account_token_limit', 'account_spending_cap', 'app_spending_cap',
            'missing_pricing', 'missing_exchange_rate', 'missing_api_key'
        )),
    error_code text
        CHECK (error_code IS NULL OR error_code COLLATE "C" ~ '^[A-Z0-9_]{1,64}$'),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    dispatched_at timestamptz,
    completed_at timestamptz,
    expires_at timestamptz NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '30 days'),
    CONSTRAINT ai_requests_stage_tuple_check
        CHECK (
            (staged_payload_ciphertext IS NULL AND staged_payload_iv IS NULL AND staged_payload_tag IS NULL)
            OR (
                staged_payload_ciphertext IS NOT NULL
                AND octet_length(staged_payload_ciphertext) BETWEEN 1 AND 524288
                AND staged_payload_iv IS NOT NULL
                AND octet_length(staged_payload_iv) = 12
                AND staged_payload_tag IS NOT NULL
                AND octet_length(staged_payload_tag) = 16
            )
        ),
    CONSTRAINT ai_requests_no_stage_after_finish
        CHECK (
            status NOT IN ('succeeded', 'failed_retryable', 'failed_terminal', 'unconfirmed', 'cancelled')
            OR staged_payload_ciphertext IS NULL
        ),
    CONSTRAINT ai_requests_confirmed_hash_match
        CHECK (
            status NOT IN ('confirmed', 'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching')
            OR (
                requires_preview = false
                OR (
                    confirmed_hash IS NOT NULL
                    AND payload_hash IS NOT NULL
                    AND confirmed_hash = payload_hash
                )
            )
        ),
    CONSTRAINT ai_requests_confirm_nonce_pair_check
        CHECK ((confirm_nonce_hash IS NULL) = (confirm_nonce_expires_at IS NULL))
);

CREATE INDEX ai_requests_account_month_status_idx
    ON ai_requests (account_id, billing_month, status);

CREATE INDEX ai_requests_month_status_idx
    ON ai_requests (billing_month, status);

CREATE INDEX ai_requests_dispatch_queue_idx
    ON ai_requests (status, created_at)
    WHERE status IN ('confirmed', 'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching');

CREATE INDEX ai_requests_expires_at_idx
    ON ai_requests (expires_at);

CREATE TABLE deleted_account_spending (
    billing_month text PRIMARY KEY
        CHECK (billing_month COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    confirmed_usd numeric(14, 6) NOT NULL DEFAULT 0
        CHECK (confirmed_usd BETWEEN 0 AND 10000000),
    confirmed_eur numeric(14, 6) NOT NULL DEFAULT 0
        CHECK (confirmed_eur BETWEEN 0 AND 10000000),
    has_unpriced_requests boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE deleted_account_reservations (
    attempt_id uuid PRIMARY KEY,
    billing_month text NOT NULL
        CHECK (billing_month COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    reserved_usd numeric(14, 6)
        CHECK (reserved_usd IS NULL OR reserved_usd BETWEEN 0 AND 1000000),
    reserved_eur numeric(14, 6)
        CHECK (reserved_eur IS NULL OR reserved_eur BETWEEN 0 AND 1000000),
    pricing_snapshot jsonb
        CHECK (
            pricing_snapshot IS NULL
            OR (jsonb_typeof(pricing_snapshot) = 'object' AND octet_length(pricing_snapshot::text) <= 2048)
        ),
    fx_rate_date date,
    fx_usd_per_eur numeric(12, 6)
        CHECK (fx_usd_per_eur IS NULL OR (fx_usd_per_eur > 0 AND fx_usd_per_eur <= 1000)),
    reconciled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reconciled_at timestamptz
);

CREATE INDEX deleted_account_reservations_open_month_idx
    ON deleted_account_reservations (billing_month)
    WHERE reconciled = false;
