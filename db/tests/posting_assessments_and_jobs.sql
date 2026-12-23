\set ON_ERROR_STOP on

CREATE TEMP TABLE posting_assessments_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

DO $$
DECLARE
    owner_a integer;
    owner_b integer;
    posting_a integer;
    posting_b integer;
    pref_a integer;
    pref_b integer;
    file_a integer;
    file_b integer;
    crit_id integer;
    crit_pref_after integer;
    crit_owner_after integer;
    job_a integer;
    auto_reassess_default boolean;
    fp bytea := decode(repeat('ab', 32), 'hex');
    attempt_a uuid := '00000000-0000-4000-8000-0000000000a1';
BEGIN
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_a;
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_b;
    INSERT INTO profiles (account_id, display_name) VALUES (owner_a, 'Aino Example');
    INSERT INTO profiles (account_id, display_name) VALUES (owner_b, 'Mika Example');

    INSERT INTO account_ai_settings (account_id)
    VALUES (owner_a)
    RETURNING auto_reassess_on_profile_change INTO auto_reassess_default;
    INSERT INTO posting_assessments_test_results
    VALUES ('auto_reassess_on_profile_change defaults to false', auto_reassess_default = false);

    INSERT INTO job_postings (owner_id, original_text, company_name, position_title)
    VALUES (
        owner_a,
        'Fictional TypeScript and PostgreSQL developer role in Helsinki.',
        'Northwind Example Oy',
        'Backend Developer'
    )
    RETURNING id INTO posting_a;

    INSERT INTO job_postings (owner_id, original_text)
    VALUES (owner_b, 'Another fictional role.')
    RETURNING id INTO posting_b;

    -- Metadata, dates, benefits, user_confirmed_details accepted.
    UPDATE job_postings
    SET summary = 'TypeScript API role with PostgreSQL.',
        location = 'Helsinki',
        work_arrangement = 'hybrid',
        salary_range = '4000-4800 EUR/month',
        contract_type = 'permanent',
        publication_date = DATE '2026-12-01',
        application_deadline_date = DATE '2027-01-15',
        extracted_benefits = '[{"name":"Lunch voucher","condition":"After probation"}]'::jsonb,
        hints_at_unstated_benefits = true,
        user_confirmed_details = '{"daily_office_access":"confirmed"}'::jsonb,
        is_complete_override = true
    WHERE id = posting_a;
    INSERT INTO posting_assessments_test_results
    VALUES ('job_postings accepts metadata, dates, benefits, confirmed details', true);

    -- Reject non-array extracted_benefits.
    BEGIN
        UPDATE job_postings SET extracted_benefits = '{}'::jsonb WHERE id = posting_a;
        RAISE EXCEPTION 'Expected check violation for non-array extracted_benefits';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects non-array extracted_benefits', true);
    END;

    -- Reject non-object user_confirmed_details.
    BEGIN
        UPDATE job_postings SET user_confirmed_details = '[]'::jsonb WHERE id = posting_a;
        RAISE EXCEPTION 'Expected check violation for non-object user_confirmed_details';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects non-object user_confirmed_details', true);
    END;

    -- Reject control chars in summary.
    BEGIN
        UPDATE job_postings SET location = E'Helsinki\nBad' WHERE id = posting_a;
        RAISE EXCEPTION 'Expected check violation for control char in location';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects control char in location', true);
    END;

    -- career_facts.extraction_note and skills.extraction_note validation.
    INSERT INTO career_facts (account_id, category, title, summary, source, confirmed, extraction_note)
    VALUES (owner_a, 'experience', 'Junior Dev', 'Worked on APIs.', 'cv_extract', false, 'Date range unclear.');
    INSERT INTO skills (account_id, name, category, source, confirmed, extraction_note)
    VALUES (owner_a, 'TypeScript', 'technical', 'cv_extract', false, 'Shown as 4/5 visual bar.');
    INSERT INTO posting_assessments_test_results VALUES ('accepts valid extraction_note on facts and skills', true);

    BEGIN
        INSERT INTO skills (account_id, name, category, source, confirmed, extraction_note)
        VALUES (owner_a, 'Rust', 'technical', 'cv_extract', false, '   ');
        RAISE EXCEPTION 'Expected check violation for blank extraction_note';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects blank extraction_note on skills', true);
    END;

    -- Cross-account posting_assessments insert must fail composite FK.
    BEGIN
        INSERT INTO posting_assessments (
            posting_id, owner_id, outcome,
            skills_min, skills_max, skills_value, skills_status,
            interests_min, interests_max, interests_value, interests_status,
            practical_min, practical_max, practical_value, practical_status,
            evidence_fingerprint
        )
        VALUES (
            posting_a, owner_b, 'match',
            0.8, 0.8, 0.8, 'pass',
            0.75, 0.75, 0.75, 'pass',
            0.9, 0.9, 0.9, 'pass',
            fp
        );
        RAISE EXCEPTION 'Expected FK violation for cross-account posting_assessment';
    EXCEPTION WHEN foreign_key_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects cross-account posting_assessment', true);
    END;

    -- NaN / Infinity / out-of-range / min > max rejected.
    BEGIN
        INSERT INTO posting_assessments (
            posting_id, owner_id, outcome,
            skills_min, skills_max, skills_value, skills_status,
            interests_status, practical_status,
            evidence_fingerprint
        )
        VALUES (
            posting_a, owner_a, 'needs_review',
            'NaN'::numeric, 'NaN'::numeric, NULL, 'uncertain',
            'not_applicable', 'not_applicable',
            fp
        );
        RAISE EXCEPTION 'Expected check violation for NaN skills_min';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects NaN score in posting_assessments', true);
    END;

    BEGIN
        INSERT INTO posting_assessments (
            posting_id, owner_id, outcome,
            skills_min, skills_max, skills_value, skills_status,
            interests_status, practical_status,
            evidence_fingerprint
        )
        VALUES (
            posting_a, owner_a, 'needs_review',
            0.9, 0.5, NULL, 'uncertain',
            'not_applicable', 'not_applicable',
            fp
        );
        RAISE EXCEPTION 'Expected check violation for min > max';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects min > max score range', true);
    END;

    -- Valid posting_assessment insert.
    INSERT INTO posting_assessments (
        posting_id, owner_id, outcome,
        skills_min, skills_max, skills_value, skills_status,
        interests_min, interests_max, interests_value, interests_status,
        practical_min, practical_max, practical_value, practical_status,
        score_breakdown, review_summary, evidence_fingerprint, is_stale
    )
    VALUES (
        posting_a, owner_a, 'match',
        1.0, 1.0, 1.0, 'pass',
        0.8, 0.8, 0.8, 'pass',
        0.7, 0.9, NULL, 'pass',
        '{"reviewReasons":[],"strongMismatches":[],"unseenBenefits":["Gym"]}'::jsonb,
        NULL,
        fp,
        false
    );
    INSERT INTO posting_assessments_test_results VALUES ('accepts valid posting_assessment', true);

    -- Preferences for owner_a and owner_b.
    INSERT INTO preferences (account_id, pool, label, status, preference_value)
    VALUES (owner_a, 'core_practical', 'Salary', 'decided', 1.0)
    RETURNING id INTO pref_a;
    INSERT INTO preferences (account_id, pool, label, status, preference_value)
    VALUES (owner_b, 'core_practical', 'Salary', 'decided', 1.0)
    RETURNING id INTO pref_b;

    -- Cross-account preference_id rejected by composite FK.
    BEGIN
        INSERT INTO assessment_criteria (
            posting_id, owner_id, criterion_type, name, preference_id, preference_pool
        )
        VALUES (posting_a, owner_a, 'preference', 'Salary', pref_b, 'core_practical');
        RAISE EXCEPTION 'Expected FK violation for cross-account preference_id';
    EXCEPTION WHEN foreign_key_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects cross-account preference_id in criteria', true);
    END;

    -- Invalid numeric range rejected.
    BEGIN
        INSERT INTO assessment_criteria (
            posting_id, owner_id, criterion_type, name, preference_id, preference_pool,
            numeric_low, numeric_high, numeric_unit
        )
        VALUES (posting_a, owner_a, 'preference', 'Salary', pref_a, 'core_practical', 5000, 4000, 'EUR/month');
        RAISE EXCEPTION 'Expected check violation for numeric_low > numeric_high';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects inverted numeric range in criteria', true);
    END;

    -- Valid preference criterion + ON DELETE SET NULL (preference_id) preserves owner_id.
    INSERT INTO assessment_criteria (
        posting_id, owner_id, criterion_type, name, preference_id, preference_pool,
        numeric_low, numeric_high, numeric_unit, posting_evidence
    )
    VALUES (
        posting_a, owner_a, 'preference', 'Salary', pref_a, 'core_practical',
        4000, 4800, 'EUR/month', 'Salary 4000-4800 EUR/month.'
    )
    RETURNING id INTO crit_id;

    DELETE FROM preferences WHERE id = pref_a;
    SELECT preference_id, owner_id INTO crit_pref_after, crit_owner_after
    FROM assessment_criteria WHERE id = crit_id;
    INSERT INTO posting_assessments_test_results
    VALUES (
        'deleting preference sets only preference_id NULL and keeps owner_id',
        crit_pref_after IS NULL AND crit_owner_after = owner_a
    );

    -- Uploaded files for owner_a and owner_b.
    INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
    VALUES (owner_a, 'cv_pdf', 'aino.pdf', 4, fp, '\x01020304'::bytea, decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex'))
    RETURNING id INTO file_a;
    INSERT INTO uploaded_files (owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag)
    VALUES (owner_b, 'cv_pdf', 'mika.pdf', 4, fp, '\x01020304'::bytea, decode(repeat('01', 12), 'hex'), decode(repeat('02', 16), 'hex'))
    RETURNING id INTO file_b;

    -- Cross-account uploaded_file_id rejected on background_jobs.
    BEGIN
        INSERT INTO background_jobs (owner_id, job_type, uploaded_file_id)
        VALUES (owner_a, 'cv_extract', file_b);
        RAISE EXCEPTION 'Expected FK violation for cross-account uploaded_file_id';
    EXCEPTION WHEN foreign_key_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('rejects cross-account uploaded_file_id on background_jobs', true);
    END;

    -- AI request link + partial unique index for active posting_assessment job.
    INSERT INTO ai_requests (
        attempt_id, account_id, task_type, model_id, billing_month, status,
        max_output_tokens, estimated_input_tokens
    )
    VALUES (attempt_a, owner_a, 'posting_assessment', 'gemini-2.5-flash', '2026-12', 'unconfirmed', 2048, 500);

    INSERT INTO background_jobs (owner_id, job_type, posting_id, status, ai_request_attempt_id, evidence_fingerprint)
    VALUES (owner_a, 'posting_assessment', posting_a, 'queued', attempt_a, fp)
    RETURNING id INTO job_a;

    BEGIN
        INSERT INTO background_jobs (owner_id, job_type, posting_id, status, evidence_fingerprint)
        VALUES (owner_a, 'posting_assessment', posting_a, 'preparing', fp);
        RAISE EXCEPTION 'Expected unique violation for second active posting_assessment job';
    EXCEPTION WHEN unique_violation THEN
        INSERT INTO posting_assessments_test_results VALUES ('partial unique index blocks second active assessment job', true);
    END;

    UPDATE background_jobs SET status = 'unconfirmed', completed_at = CURRENT_TIMESTAMP WHERE id = job_a;

    INSERT INTO background_jobs (owner_id, job_type, posting_id, status, evidence_fingerprint)
    VALUES (owner_a, 'posting_assessment', posting_a, 'queued', fp);
    INSERT INTO posting_assessments_test_results VALUES ('allows new assessment job after previous finishes', true);

    -- Delete file_a should null out uploaded_file_id on cv_extract job without failing.
    INSERT INTO background_jobs (owner_id, job_type, uploaded_file_id, status)
    VALUES (owner_a, 'cv_extract', file_a, 'queued')
    RETURNING id INTO job_a;
    DELETE FROM uploaded_files WHERE id = file_a;
    INSERT INTO posting_assessments_test_results
    VALUES (
        'deleting uploaded_file sets only uploaded_file_id NULL on cv_extract job',
        EXISTS (SELECT 1 FROM background_jobs WHERE id = job_a AND uploaded_file_id IS NULL AND owner_id = owner_a)
    );

    -- passed_at and applied_at are mutually exclusive.
    UPDATE job_postings SET passed_at = CURRENT_TIMESTAMP WHERE id = posting_b;
    INSERT INTO posting_assessments_test_results
    VALUES ('job_postings accepts passed_at when not applied', true);

    BEGIN
        UPDATE job_postings SET applied_at = CURRENT_TIMESTAMP WHERE id = posting_b;
        RAISE EXCEPTION 'Expected check violation when both applied_at and passed_at are set';
    EXCEPTION WHEN check_violation THEN
        INSERT INTO posting_assessments_test_results
        VALUES ('rejects setting both applied_at and passed_at', true);
    END;
END $$;

SELECT test_name, passed FROM posting_assessments_test_results ORDER BY test_name;
