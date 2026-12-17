CREATE TEMP TABLE profile_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

INSERT INTO profile_test_results (test_name, passed)
VALUES (
    'Missing indexes exist on job_postings and sessions',
    EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'job_postings'
          AND indexname = 'job_postings_owner_created_id_idx'
    )
    AND EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'sessions'
          AND indexname = 'sessions_account_id_idx'
    )
);

INSERT INTO accounts DEFAULT VALUES RETURNING id AS account_a \gset
INSERT INTO accounts DEFAULT VALUES RETURNING id AS account_b \gset

INSERT INTO profiles (account_id, display_name, contact_email, city, country, street_address)
VALUES (:account_a, 'Aino Example', 'aino@example.test', 'Helsinki', 'Finland', '10 Example Street')
RETURNING
    include_email_on_cv,
    include_email_on_cover_letter,
    include_phone_on_cv,
    include_phone_on_cover_letter,
    include_city_on_cv,
    include_city_on_cover_letter,
    include_country_on_cv,
    include_country_on_cover_letter,
    include_street_address_on_cv,
    include_street_address_on_cover_letter
\gset profile_a_

INSERT INTO profiles (account_id, display_name)
VALUES (:account_b, 'Beto Example');

INSERT INTO profile_test_results (test_name, passed)
VALUES (
    'Profile contact-detail defaults keep city/country/email/phone on and street address off',
    :'profile_a_include_email_on_cv' = 't'
    AND :'profile_a_include_email_on_cover_letter' = 't'
    AND :'profile_a_include_phone_on_cv' = 't'
    AND :'profile_a_include_phone_on_cover_letter' = 't'
    AND :'profile_a_include_city_on_cv' = 't'
    AND :'profile_a_include_city_on_cover_letter' = 't'
    AND :'profile_a_include_country_on_cv' = 't'
    AND :'profile_a_include_country_on_cover_letter' = 't'
    AND :'profile_a_include_street_address_on_cv' = 'f'
    AND :'profile_a_include_street_address_on_cover_letter' = 'f'
);

INSERT INTO profile_links (account_id, label, url, sort_order)
VALUES (:account_a, 'Portfolio', 'https://aino.example.test', 1),
       (:account_a, 'GitHub', 'https://github.example.test/aino', 0);

INSERT INTO profile_test_results (test_name, passed)
VALUES (
    'Profile links sort by sort_order ASC, id ASC',
    (
        SELECT string_agg(label, ',' ORDER BY sort_order ASC, id ASC)
        FROM profile_links
        WHERE account_id = :account_a
    ) = 'GitHub,Portfolio'
);

INSERT INTO skills (account_id, name, category, proficiency, notes, source, confirmed, confirmed_at)
VALUES (:account_a, 'TypeScript', 'technical', 'Advanced', 'Strict backend and React apps', 'manual', true, CURRENT_TIMESTAMP)
RETURNING id AS skill_a_ts \gset

INSERT INTO skills (account_id, name, category, source, confirmed, confirmed_at)
VALUES (:account_b, 'typescript', 'technical', 'manual', true, CURRENT_TIMESTAMP)
RETURNING id AS skill_b_ts \gset

INSERT INTO profile_test_results (test_name, passed)
VALUES (
    'Different accounts can each create the same skill name',
    :skill_a_ts <> :skill_b_ts
);

\echo Expecting unique violation for duplicate case-folded skill name on same account.
\set ON_ERROR_STOP off
INSERT INTO skills (account_id, name, category)
VALUES (:account_a, 'typescript', 'technical');
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Duplicate case-folded skill name on same account fails with 23505', :'SQLSTATE' = '23505');

INSERT INTO career_facts (
    account_id, category, title, organization, organization_description,
    summary, outcomes, context, start_month, end_month, duration, recency,
    source, confirmed, confirmed_at
)
VALUES (
    :account_a, 'experience', 'Software Developer', 'Northwind Example Oy',
    'Mid-sized Nordic logistics software company',
    'Built TypeScript APIs and PostgreSQL migrations.',
    'Reduced query latency by 40%.',
    'Logistics platform serving 120 B2B customers',
    '2023-01', '2025-06', '2.5 years', 'Recent',
    'manual', true, CURRENT_TIMESTAMP
)
RETURNING id AS fact_a_exp \gset

INSERT INTO career_facts (
    account_id, category, title, summary, proficiency, proficiency_level
)
VALUES (
    :account_a, 'language', 'English', 'Working language across engineering teams.',
    'fluent', 'C1'
)
RETURNING id AS fact_a_lang \gset

INSERT INTO career_facts (
    account_id, category, title, summary
)
VALUES (
    :account_b, 'hobby', 'Botany', 'Maintain community seed library.'
)
RETURNING id AS fact_b_hobby \gset

INSERT INTO career_fact_skills (account_id, fact_id, skill_id)
VALUES (:account_a, :fact_a_exp, :skill_a_ts);

\echo Expecting check violation for end_month before start_month.
\set ON_ERROR_STOP off
INSERT INTO career_facts (account_id, category, title, summary, start_month, end_month)
VALUES (:account_a, 'project', 'Invalid Dates', 'Summary', '2025-06', '2025-01');
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Reject end_month < start_month with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for confirmed=true with NULL confirmed_at.
\set ON_ERROR_STOP off
INSERT INTO career_facts (account_id, category, title, summary, confirmed, confirmed_at)
VALUES (:account_a, 'certification', 'Cert', 'Summary', true, NULL);
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Reject confirmed=true without confirmed_at with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid language proficiency.
\set ON_ERROR_STOP off
INSERT INTO career_facts (account_id, category, title, summary, proficiency)
VALUES (:account_a, 'language', 'Swedish', 'Summary', 'expert');
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Reject invalid language proficiency with 23514', :'SQLSTATE' = '23514');

\echo Expecting check violation for invalid fact category.
\set ON_ERROR_STOP off
INSERT INTO career_facts (account_id, category, title, summary)
VALUES (:account_a, 'invalid_cat', 'Title', 'Summary');
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Reject invalid fact category with 23514', :'SQLSTATE' = '23514');

\echo Expecting foreign-key violation for cross-account career_fact_skills link.
\set ON_ERROR_STOP off
INSERT INTO career_fact_skills (account_id, fact_id, skill_id)
VALUES (:account_a, :fact_a_exp, :skill_b_ts);
\set ON_ERROR_STOP on

INSERT INTO profile_test_results (test_name, passed)
VALUES ('Reject cross-account career_fact_skills link with 23503', :'SQLSTATE' = '23503');

DELETE FROM skills WHERE id = :skill_a_ts AND account_id = :account_a;

INSERT INTO profile_test_results (test_name, passed)
VALUES (
    'Deleting a skill cascades career_fact_skills while keeping career_facts intact',
    NOT EXISTS (SELECT 1 FROM career_fact_skills WHERE skill_id = :skill_a_ts)
    AND EXISTS (SELECT 1 FROM career_facts WHERE id = :fact_a_exp AND account_id = :account_a)
);

TABLE profile_test_results;
