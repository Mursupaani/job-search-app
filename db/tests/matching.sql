CREATE TEMP TABLE matching_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

INSERT INTO accounts DEFAULT VALUES RETURNING id AS account_a \gset
INSERT INTO accounts DEFAULT VALUES RETURNING id AS account_b \gset

INSERT INTO matching_settings (account_id)
VALUES (:account_a)
RETURNING
    skills_minimum,
    interests_minimum,
    practical_fit_minimum,
    essential_skill_weight,
    bonus_skill_weight,
    skill_full_credit,
    skill_partial_credit,
    skill_gap_credit,
    interest_day_to_day_weight,
    interest_role_weight,
    interest_company_and_team_weight,
    interest_industry_weight,
    interest_clear_fit_rating,
    interest_partial_fit_rating,
    interest_mismatch_rating,
    benefits_mode,
    benefits_max_bonus,
    practical_core_weight,
    practical_benefits_weight,
    unclear_hybrid_office_policy,
    (setup_completed_at IS NULL) AS setup_is_null
\gset defaults_

INSERT INTO matching_test_results (test_name, passed)
VALUES (
    'matching_settings defaults match ADR 0004',
    :'defaults_skills_minimum' = '0.7000'
    AND :'defaults_interests_minimum' = '0.7000'
    AND :'defaults_practical_fit_minimum' = '0.7000'
    AND :'defaults_essential_skill_weight' = '2.0000'
    AND :'defaults_bonus_skill_weight' = '1.0000'
    AND :'defaults_skill_full_credit' = '1.0000'
    AND :'defaults_skill_partial_credit' = '0.5000'
    AND :'defaults_skill_gap_credit' = '0.0000'
    AND :'defaults_interest_day_to_day_weight' = '1.0000'
    AND :'defaults_interest_role_weight' = '1.0000'
    AND :'defaults_interest_company_and_team_weight' = '1.0000'
    AND :'defaults_interest_industry_weight' = '1.0000'
    AND :'defaults_interest_clear_fit_rating' = '1.0000'
    AND :'defaults_interest_partial_fit_rating' = '0.5000'
    AND :'defaults_interest_mismatch_rating' = '0.0000'
    AND :'defaults_benefits_mode' = 'capped_bonus'
    AND :'defaults_benefits_max_bonus' = '0.1000'
    AND :'defaults_practical_core_weight' = '1.0000'
    AND :'defaults_practical_benefits_weight' = '0.2500'
    AND :'defaults_unclear_hybrid_office_policy' = 'needs_review'
    AND :'defaults_setup_is_null' = 't'
);

\echo Expecting check violation for NaN on matching_settings.skills_minimum.
\set ON_ERROR_STOP off
UPDATE matching_settings SET skills_minimum = 'NaN'::numeric WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject NaN on matching_settings.skills_minimum with 23514', :'SQLSTATE' = '23514');

\echo Expecting numeric overflow for Infinity on matching_settings.essential_skill_weight.
\set ON_ERROR_STOP off
UPDATE matching_settings SET essential_skill_weight = 'Infinity'::numeric WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject Infinity on matching_settings.essential_skill_weight with 22003', :'SQLSTATE' = '22003');

\echo Expecting check violation for benefits_max_bonus > 0.5.
\set ON_ERROR_STOP off
UPDATE matching_settings SET benefits_max_bonus = 0.6000 WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject benefits_max_bonus > 0.5 with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation when essential_skill_weight + bonus_skill_weight = 0.
\set ON_ERROR_STOP off
UPDATE matching_settings SET essential_skill_weight = 0, bonus_skill_weight = 0 WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject zero total skill weights with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation when skill_full_credit < skill_partial_credit.
\set ON_ERROR_STOP off
UPDATE matching_settings SET skill_full_credit = 0.4000, skill_partial_credit = 0.5000 WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject inverted skill credits with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation when interest_partial_fit_rating < interest_mismatch_rating.
\set ON_ERROR_STOP off
UPDATE matching_settings SET interest_partial_fit_rating = 0.1000, interest_mismatch_rating = 0.2000 WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject inverted interest ratings with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid benefits_mode.
\set ON_ERROR_STOP off
UPDATE matching_settings SET benefits_mode = 'invalid' WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject invalid benefits_mode with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid unclear_hybrid_office_policy.
\set ON_ERROR_STOP off
UPDATE matching_settings SET unclear_hybrid_office_policy = 'ignore' WHERE account_id = :account_a;
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject invalid unclear_hybrid_office_policy with 23514', :'SQLSTATE' = '23514');

INSERT INTO preferences (account_id, pool, label, status, preference_value, multiplier)
VALUES
    (:account_a, 'day_to_day', 'Building backend APIs', 'decided', 1.0, 1.5000),
    (:account_a, 'role', 'Mentorship available', 'decided', 0.5, 1.0000),
    (:account_a, 'company_and_team', 'Structured code reviews', 'decided', 1.0, 1.0000),
    (:account_a, 'industry', 'Developer tooling', 'decided', 0.5, 1.0000),
    (:account_a, 'benefits', 'Gym benefit', 'decided', 0.5, 1.0000),
    (:account_a, 'benefits', 'Company phone', 'unsure', NULL, 1.0000);

INSERT INTO preferences (
    account_id, pool, label, criterion_key, status, preference_value, multiplier,
    value_type, target_value, zero_score_value, numeric_unit
)
VALUES (
    :account_a, 'core_practical', 'Monthly salary', 'salary', 'decided', 1.0, 2.0000,
    'numeric_range', 4500.0000, 3200.0000, 'EUR/month'
);

INSERT INTO preferences (
    account_id, pool, label, criterion_key, status, preference_value, multiplier,
    value_type, category_ratings
)
VALUES (
    :account_a, 'core_practical', 'Work arrangement', 'work_arrangement', 'decided', 0.5, 1.0000,
    'categorical', '{"on_site": 1.0, "hybrid": 0.5, "remote": 0.0}'::jsonb
);

INSERT INTO preferences (account_id, pool, label, status, preference_value, multiplier)
VALUES (:account_a, 'role', 'Building backend APIs', 'decided', 0.5, 1.0000);

INSERT INTO preferences (
    account_id, pool, label, criterion_key, status, preference_value, multiplier,
    value_type, target_value, zero_score_value, numeric_unit
)
VALUES (
    :account_b, 'core_practical', 'Monthly salary', 'salary', 'decided', 1.0, 1.0000,
    'numeric_range', 4000.0000, 3000.0000, 'EUR/month'
);

INSERT INTO matching_test_results (test_name, passed)
VALUES (
    'Preferences support all 6 pools, same label across pools, and same label/key across accounts',
    (SELECT count(*) FROM preferences WHERE account_id = :account_a) = 9
    AND (SELECT count(*) FROM preferences WHERE account_id = :account_b) = 1
);

\echo Expecting unique violation for duplicate case-folded label in same account and pool.
\set ON_ERROR_STOP off
INSERT INTO preferences (account_id, pool, label, status, preference_value)
VALUES (:account_a, 'day_to_day', 'building backend apis', 'decided', 1.0);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject duplicate case-folded label in same pool with 23505', :'SQLSTATE' = '23505');

\echo Expecting unique violation for duplicate criterion_key on same account.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, criterion_key, status, preference_value,
    value_type, target_value, zero_score_value, numeric_unit
)
VALUES (
    :account_a, 'core_practical', 'Another salary', 'salary', 'decided', 1.0,
    'numeric_range', 5000, 3000, 'EUR/month'
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject duplicate criterion_key per account with 23505', :'SQLSTATE' = '23505');

\echo Expecting check violation for NaN on preferences.multiplier.
\set ON_ERROR_STOP off
INSERT INTO preferences (account_id, pool, label, status, preference_value, multiplier)
VALUES (:account_a, 'industry', 'Climate tech', 'decided', 1.0, 'NaN'::numeric);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject NaN on preferences.multiplier with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for NaN on preferences.target_value.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type, target_value, zero_score_value
)
VALUES (
    :account_a, 'core_practical', 'Commute time', 'decided', 0.5, 'numeric_range', 'NaN'::numeric, 60
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject NaN on preferences.target_value with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid pool.
\set ON_ERROR_STOP off
INSERT INTO preferences (account_id, pool, label, status, preference_value)
VALUES (:account_a, 'skills', 'TypeScript', 'decided', 1.0);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject invalid pool with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid decided preference_value.
\set ON_ERROR_STOP off
INSERT INTO preferences (account_id, pool, label, status, preference_value)
VALUES (:account_a, 'industry', 'FinTech', 'decided', 0.3);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject preference_value not on scale with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for unsure preference with non-NULL preference_value.
\set ON_ERROR_STOP off
INSERT INTO preferences (account_id, pool, label, status, preference_value)
VALUES (:account_a, 'industry', 'MedTech', 'unsure', 0.5);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject unsure preference with non-NULL preference_value with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for numeric_range on interests pool.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type, target_value, zero_score_value
)
VALUES (
    :account_a, 'day_to_day', 'Daily coding hours', 'decided', 1.0, 'numeric_range', 6, 1
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject numeric_range on interests pool with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for equal target_value and zero_score_value.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type, target_value, zero_score_value
)
VALUES (
    :account_a, 'core_practical', 'Travel percentage', 'decided', 1.0, 'numeric_range', 10, 10
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject target_value = zero_score_value with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for active numeric_range without targets.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type
)
VALUES (
    :account_a, 'core_practical', 'Travel percentage', 'decided', 1.0, 'numeric_range'
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject active numeric_range with NULL targets with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for categorical with non-object jsonb.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type, category_ratings
)
VALUES (
    :account_a, 'core_practical', 'Contract type', 'decided', 1.0, 'categorical', '["permanent"]'::jsonb
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject categorical non-object jsonb with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for qualitative preference with non-NULL category_ratings.
\set ON_ERROR_STOP off
INSERT INTO preferences (
    account_id, pool, label, status, preference_value, value_type, category_ratings
)
VALUES (
    :account_a, 'core_practical', 'Visa sponsorship', 'decided', 1.0, 'qualitative', '{"yes": 1.0}'::jsonb
);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject qualitative preference with category_ratings with 23514', :'SQLSTATE' = '23514');

INSERT INTO matching_interview_drafts (account_id, interview_draft)
VALUES (:account_b, '{"version": 1, "scope": "full", "currentStep": 2, "answers": {"role": "backend"}}'::jsonb);

\echo Expecting unique violation for duplicate draft row on same account.
\set ON_ERROR_STOP off
INSERT INTO matching_interview_drafts (account_id, interview_draft)
VALUES (:account_b, '{"version": 1, "scope": "full", "currentStep": 3, "answers": {}}'::jsonb);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject second interview draft row for same account with 23505', :'SQLSTATE' = '23505');

\echo Expecting check violation for non-object interview_draft jsonb.
\set ON_ERROR_STOP off
INSERT INTO matching_interview_drafts (account_id, interview_draft)
VALUES (:account_a, '[]'::jsonb);
\set ON_ERROR_STOP on
INSERT INTO matching_test_results (test_name, passed)
VALUES ('Reject non-object interview_draft jsonb with 23514', :'SQLSTATE' = '23514');

INSERT INTO matching_interview_drafts (account_id, interview_draft)
VALUES (:account_b, '{"version": 1, "scope": "full", "currentStep": 4, "answers": {"role": "fullstack"}}'::jsonb)
ON CONFLICT (account_id) DO UPDATE
SET interview_draft = EXCLUDED.interview_draft,
    updated_at = CURRENT_TIMESTAMP;

DELETE FROM matching_interview_drafts WHERE account_id = :account_b;

INSERT INTO matching_test_results (test_name, passed)
VALUES (
    'Upserting and deleting interview draft leaves matching_settings untouched',
    NOT EXISTS (SELECT 1 FROM matching_interview_drafts WHERE account_id = :account_b)
    AND NOT EXISTS (SELECT 1 FROM matching_settings WHERE account_id = :account_b)
);

TABLE matching_test_results;
