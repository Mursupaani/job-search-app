CREATE TEMP TABLE ai_gateway_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

-- accounts.role defaults to 'member' and accepts 'admin'
INSERT INTO accounts DEFAULT VALUES RETURNING id AS member_id, role AS member_role \gset
INSERT INTO accounts (role) VALUES ('admin') RETURNING id AS admin_id, role AS admin_role \gset

INSERT INTO ai_gateway_test_results (test_name, passed)
VALUES ('accounts.role defaults to member and accepts admin', :'member_role' = 'member' AND :'admin_role' = 'admin');

DO $$
BEGIN
    BEGIN
        INSERT INTO accounts (role) VALUES ('superuser');
        RAISE EXCEPTION 'Expected invalid role to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('accounts rejects invalid role', true);
    END;

    -- app_ai_settings singleton row exists and rejects id = 2
    IF NOT EXISTS (SELECT 1 FROM app_ai_settings WHERE id = 1) THEN
        RAISE EXCEPTION 'Expected singleton app_ai_settings row id = 1';
    END IF;
    BEGIN
        INSERT INTO app_ai_settings (id) VALUES (2);
        RAISE EXCEPTION 'Expected id = 2 to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings enforces singleton id = 1', true);
    END;

    -- app_ai_settings rejects partial key tuple and bad IV/tag lengths
    BEGIN
        UPDATE app_ai_settings SET gemini_api_key_ciphertext = decode('0102', 'hex') WHERE id = 1;
        RAISE EXCEPTION 'Expected partial key tuple to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings rejects partial key tuple', true);
    END;

    BEGIN
        UPDATE app_ai_settings
        SET gemini_api_key_ciphertext = decode('010203', 'hex'),
            gemini_api_key_iv = decode(repeat('00', 8), 'hex'),
            gemini_api_key_tag = decode(repeat('01', 16), 'hex'),
            gemini_api_key_updated_at = CURRENT_TIMESTAMP
        WHERE id = 1;
        RAISE EXCEPTION 'Expected wrong IV length to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings rejects wrong IV length', true);
    END;

    -- Valid encrypted key tuple succeeds
    UPDATE app_ai_settings
    SET gemini_api_key_ciphertext = decode('01020304', 'hex'),
        gemini_api_key_iv = decode('000102030405060708090a0b', 'hex'),
        gemini_api_key_tag = decode('000102030405060708090a0b0c0d0e0f', 'hex'),
        gemini_api_key_updated_at = CURRENT_TIMESTAMP
    WHERE id = 1;
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings accepts valid key tuple', true);

    -- app_ai_settings rejects NaN / negative / unpaired cap
    BEGIN
        UPDATE app_ai_settings SET monthly_spending_cap_amount = 'NaN'::numeric, monthly_spending_cap_currency = 'EUR' WHERE id = 1;
        RAISE EXCEPTION 'Expected NaN cap to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings rejects NaN cap', true);
    END;

    BEGIN
        UPDATE app_ai_settings SET monthly_spending_cap_amount = 10.00, monthly_spending_cap_currency = NULL WHERE id = 1;
        RAISE EXCEPTION 'Expected unpaired cap to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('app_ai_settings rejects unpaired cap', true);
    END;

    -- model_prices rejects NaN and invalid model_id
    BEGIN
        INSERT INTO model_prices (model_id, display_name, input_usd_per_million, cached_input_usd_per_million, output_usd_per_million)
        VALUES ('BAD/MODEL', 'Bad', 1, 0.5, 2);
        RAISE EXCEPTION 'Expected invalid model_id to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('model_prices rejects invalid model_id', true);
    END;

    BEGIN
        INSERT INTO model_prices (model_id, display_name, input_usd_per_million, cached_input_usd_per_million, output_usd_per_million)
        VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', 'NaN'::numeric, 0.1, 0.4);
        RAISE EXCEPTION 'Expected NaN price to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('model_prices rejects NaN price', true);
    END;

    INSERT INTO model_prices (model_id, display_name, input_usd_per_million, cached_input_usd_per_million, output_usd_per_million)
    VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', 0.30, 0.03, 2.50);
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('model_prices accepts valid rates', true);

    -- exchange_rates rejects zero and NaN
    BEGIN
        INSERT INTO exchange_rates (rate_date, usd_per_eur) VALUES (DATE '2026-12-18', 0);
        RAISE EXCEPTION 'Expected zero FX rate to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('exchange_rates rejects zero rate', true);
    END;

    BEGIN
        INSERT INTO exchange_rates (rate_date, usd_per_eur) VALUES (DATE '2026-12-18', 'NaN'::numeric);
        RAISE EXCEPTION 'Expected NaN FX rate to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('exchange_rates rejects NaN rate', true);
    END;

    INSERT INTO exchange_rates (rate_date, usd_per_eur) VALUES (DATE '2026-12-18', 1.152300);
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('exchange_rates accepts valid rate', true);
END $$;

-- account_ai_settings checks
DO $$
DECLARE
    v_member_id integer;
BEGIN
    SELECT id INTO v_member_id FROM accounts WHERE role = 'member' LIMIT 1;

    BEGIN
        INSERT INTO account_ai_settings (account_id, monthly_token_limit) VALUES (v_member_id, 0);
        RAISE EXCEPTION 'Expected zero token limit to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('account_ai_settings rejects zero token limit', true);
    END;

    INSERT INTO account_ai_settings (account_id, assessment_model, drafting_model, preview_before_send, monthly_token_limit, monthly_spending_cap_amount, monthly_spending_cap_currency)
    VALUES (v_member_id, 'gemini-2.5-flash', 'gemini-2.5-flash', true, 100000, 5.00, 'EUR');
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('account_ai_settings accepts valid config', true);
END $$;

-- ai_requests security invariants
DO $$
DECLARE
    v_member_id integer;
    v_hash_a bytea := decode(repeat('aa', 32), 'hex');
    v_hash_b bytea := decode(repeat('bb', 32), 'hex');
    v_iv bytea := decode('000102030405060708090a0b', 'hex');
    v_tag bytea := decode('000102030405060708090a0b0c0d0e0f', 'hex');
BEGIN
    SELECT id INTO v_member_id FROM accounts WHERE role = 'member' LIMIT 1;

    -- Reject confirmed when requires_preview=true and confirmed_hash mismatches payload_hash
    BEGIN
        INSERT INTO ai_requests (
            attempt_id, account_id, task_type, model_id, billing_month, status,
            requires_preview, payload_hash, confirmed_hash, max_output_tokens, estimated_input_tokens
        ) VALUES (
            '00000000-0000-4000-8000-000000000001', v_member_id, 'gateway_test', 'gemini-2.5-flash',
            '2026-12', 'confirmed', true, v_hash_a, v_hash_b, 64, 10
        );
        RAISE EXCEPTION 'Expected mismatched confirmed_hash to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('ai_requests rejects confirmed_hash mismatch', true);
    END;

    -- Reject terminal row with staged payload ciphertext still present
    BEGIN
        INSERT INTO ai_requests (
            attempt_id, account_id, task_type, model_id, billing_month, status,
            requires_preview, payload_hash, confirmed_hash,
            staged_payload_ciphertext, staged_payload_iv, staged_payload_tag,
            max_output_tokens, estimated_input_tokens
        ) VALUES (
            '00000000-0000-4000-8000-000000000002', v_member_id, 'gateway_test', 'gemini-2.5-flash',
            '2026-12', 'succeeded', true, v_hash_a, v_hash_a,
            decode('deadbeef', 'hex'), v_iv, v_tag, 64, 10
        );
        RAISE EXCEPTION 'Expected succeeded row with staged payload to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('ai_requests rejects staged payload after finish', true);
    END;

    -- Reject invalid billing_month and error_code
    BEGIN
        INSERT INTO ai_requests (
            attempt_id, account_id, task_type, model_id, billing_month, status,
            max_output_tokens, estimated_input_tokens
        ) VALUES (
            '00000000-0000-4000-8000-000000000003', v_member_id, 'gateway_test', 'gemini-2.5-flash',
            '2026-13', 'cancelled', 64, 10
        );
        RAISE EXCEPTION 'Expected invalid billing_month to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('ai_requests rejects invalid billing_month', true);
    END;

    BEGIN
        INSERT INTO ai_requests (
            attempt_id, account_id, task_type, model_id, billing_month, status,
            error_code, max_output_tokens, estimated_input_tokens
        ) VALUES (
            '00000000-0000-4000-8000-000000000004', v_member_id, 'gateway_test', 'gemini-2.5-flash',
            '2026-12', 'failed_terminal', 'contains secret text', 64, 10
        );
        RAISE EXCEPTION 'Expected free-text error_code to fail';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('ai_requests rejects free-text error_code', true);
    END;

    -- Accept valid awaiting_preview row with encrypted stage and valid confirmed row
    INSERT INTO ai_requests (
        attempt_id, account_id, task_type, model_id, billing_month, status,
        requires_preview, payload_hash, staged_payload_ciphertext, staged_payload_iv, staged_payload_tag,
        max_output_tokens, estimated_input_tokens
    ) VALUES (
        '00000000-0000-4000-8000-000000000005', v_member_id, 'gateway_test', 'gemini-2.5-flash',
        '2026-12', 'awaiting_preview', true, v_hash_a, decode('010203', 'hex'), v_iv, v_tag, 64, 25
    );

    INSERT INTO ai_requests (
        attempt_id, account_id, task_type, model_id, billing_month, status,
        requires_preview, payload_hash, confirmed_hash, max_output_tokens, estimated_input_tokens
    ) VALUES (
        '00000000-0000-4000-8000-000000000006', v_member_id, 'gateway_test', 'gemini-2.5-flash',
        '2026-12', 'confirmed', true, v_hash_a, v_hash_a, 64, 25
    );
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('ai_requests accepts valid preview and confirmed rows', true);

    -- Verify deleted_account tables exist without account_id columns
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('deleted_account_spending', 'deleted_account_reservations')
          AND column_name = 'account_id'
    ) THEN
        RAISE EXCEPTION 'deleted_account tables must not contain account_id';
    END IF;
    INSERT INTO deleted_account_spending (billing_month, confirmed_usd, confirmed_eur, has_unpriced_requests)
    VALUES ('2026-12', 1.250000, 1.084787, false);
    INSERT INTO deleted_account_reservations (attempt_id, billing_month, reserved_usd, reserved_eur, reconciled)
    VALUES ('00000000-0000-4000-8000-000000000007', '2026-12', 0.100000, 0.086783, false);
    INSERT INTO ai_gateway_test_results (test_name, passed) VALUES ('deleted_account tables omit account_id and accept valid rows', true);
END $$;

SELECT test_name, passed FROM ai_gateway_test_results ORDER BY test_name;
