\echo '=== Testing companies, applications, and application_replies constraints ==='

BEGIN;

INSERT INTO accounts (username, password_hash)
VALUES ('fictional-apps-a', 'argon2id-placeholder-a')
RETURNING id AS owner_a \gset

INSERT INTO accounts (username, password_hash)
VALUES ('fictional-apps-b', 'argon2id-placeholder-b')
RETURNING id AS owner_b \gset

INSERT INTO companies (owner_id, name)
VALUES (:owner_a, 'Nordic Pine Oy')
RETURNING id AS company_a \gset

INSERT INTO companies (owner_id, name)
VALUES (:owner_b, 'Harbor Cloud Ltd')
RETURNING id AS company_b \gset

-- Case-folded uniqueness per owner (pg_unicode_fast)
SAVEPOINT sp_dup_company;
DO $$
BEGIN
    INSERT INTO companies (owner_id, name) VALUES ((SELECT id FROM accounts WHERE username = 'fictional-apps-a'), 'NORDIC PINE OY');
    RAISE EXCEPTION 'Expected unique violation for case-folded company name';
EXCEPTION WHEN unique_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_dup_company;

-- Same company name is allowed across different owners
INSERT INTO companies (owner_id, name)
VALUES (:owner_b, 'Nordic Pine Oy');

INSERT INTO job_postings (owner_id, original_text, company_id, company_name, position_title)
VALUES (:owner_a, 'Fictional posting for backend engineer role.', :company_a, 'Nordic Pine Oy', 'Backend Engineer')
RETURNING id AS posting_a \gset

-- Cross-account company_id on job_postings must fail
SAVEPOINT sp_cross_posting_company;
DO $$
DECLARE
    v_owner_a integer := (SELECT id FROM accounts WHERE username = 'fictional-apps-a');
    v_company_b integer := (SELECT id FROM companies WHERE name = 'Harbor Cloud Ltd');
BEGIN
    INSERT INTO job_postings (owner_id, original_text, company_id)
    VALUES (v_owner_a, 'Cross-account company test', v_company_b);
    RAISE EXCEPTION 'Expected foreign_key_violation for cross-account company_id';
EXCEPTION WHEN foreign_key_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_cross_posting_company;

-- Create a CV document + version for posting_a
INSERT INTO documents (owner_id, posting_id, doc_type, language, writing_style)
VALUES (:owner_a, :posting_a, 'cv', 'en', 'direct_and_concise')
RETURNING id AS doc_cv_a \gset

INSERT INTO document_versions (
    document_id, owner_id, version_number, source, language, writing_style,
    content_json, layout_json, contact_snapshot_json, typst_source
)
VALUES (
    :doc_cv_a, :owner_a, 1, 'ai_draft', 'en', 'direct_and_concise',
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '= Fictional CV'
)
RETURNING id AS ver_cv_a \gset

-- Create application referencing ver_cv_a
INSERT INTO applications (
    owner_id, posting_id, company_id, company_name, position_title, posting_summary, submitted_cv_version_id
)
VALUES (
    :owner_a, :posting_a, :company_a, 'Nordic Pine Oy', 'Backend Engineer', 'Build reliable APIs.', :ver_cv_a
)
RETURNING id AS app_a \gset

-- Cross-account application reply must fail
SAVEPOINT sp_cross_reply;
DO $$
DECLARE
    v_app_a integer := (SELECT id FROM applications LIMIT 1);
    v_owner_b integer := (SELECT id FROM accounts WHERE username = 'fictional-apps-b');
BEGIN
    INSERT INTO application_replies (application_id, owner_id, content)
    VALUES (v_app_a, v_owner_b, 'Sneaky cross-account reply');
    RAISE EXCEPTION 'Expected foreign_key_violation for cross-account reply';
EXCEPTION WHEN foreign_key_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_cross_reply;

-- Valid reply succeeds
INSERT INTO application_replies (application_id, owner_id, content)
VALUES (:app_a, :owner_a, 'Received invitation for technical interview.');

-- Mutual exclusion: submitted_cv_version_id and cv_deleted_at cannot both be set
SAVEPOINT sp_deleted_mutex;
DO $$
BEGIN
    UPDATE applications SET cv_deleted_at = CURRENT_TIMESTAMP;
    RAISE EXCEPTION 'Expected check_violation when both submitted_cv_version_id and cv_deleted_at are set';
EXCEPTION WHEN check_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_deleted_mutex;

-- ON DELETE RESTRICT blocks direct deletion of a submitted document_version
SAVEPOINT sp_restrict_version;
DO $$
DECLARE
    v_ver integer := (SELECT submitted_cv_version_id FROM applications LIMIT 1);
BEGIN
    DELETE FROM document_versions WHERE id = v_ver;
    RAISE EXCEPTION 'Expected foreign_key_violation (RESTRICT) when deleting submitted version';
EXCEPTION WHEN restrict_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_restrict_version;

-- background_jobs company_summary constraints and partial unique index
INSERT INTO background_jobs (owner_id, job_type, company_id, status)
VALUES (:owner_a, 'company_summary', :company_a, 'queued');

SAVEPOINT sp_dup_summary_job;
DO $$
DECLARE
    v_owner_a integer := (SELECT id FROM accounts WHERE username = 'fictional-apps-a');
    v_company_a integer := (SELECT id FROM companies WHERE owner_id = v_owner_a AND name = 'Nordic Pine Oy');
BEGIN
    INSERT INTO background_jobs (owner_id, job_type, company_id, status)
    VALUES (v_owner_a, 'company_summary', v_company_a, 'queued');
    RAISE EXCEPTION 'Expected unique_violation for second active company_summary job';
EXCEPTION WHEN unique_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_dup_summary_job;

-- company_summary must not have posting_id set
SAVEPOINT sp_summary_posting_check;
DO $$
DECLARE
    v_owner_a integer := (SELECT id FROM accounts WHERE username = 'fictional-apps-a');
    v_company_a integer := (SELECT id FROM companies WHERE owner_id = v_owner_a AND name = 'Nordic Pine Oy');
    v_posting_a integer := (SELECT id FROM job_postings WHERE owner_id = v_owner_a LIMIT 1);
BEGIN
    INSERT INTO background_jobs (owner_id, job_type, company_id, posting_id, status)
    VALUES (v_owner_a, 'company_summary', v_company_a, v_posting_a, 'queued');
    RAISE EXCEPTION 'Expected check_violation when company_summary has posting_id';
EXCEPTION WHEN check_violation THEN
    NULL;
END $$;
RELEASE SAVEPOINT sp_summary_posting_check;

-- ON DELETE SET NULL (company_id) clears company_id without deleting posting or application
DELETE FROM companies WHERE id = :company_a;

DO $$
DECLARE
    v_posting_company integer;
    v_app_company integer;
BEGIN
    SELECT company_id INTO v_posting_company FROM job_postings LIMIT 1;
    SELECT company_id INTO v_app_company FROM applications LIMIT 1;
    IF v_posting_company IS NOT NULL OR v_app_company IS NOT NULL THEN
        RAISE EXCEPTION 'Expected company_id to be SET NULL on company delete';
    END IF;
END $$;

ROLLBACK;

\echo 'OK: companies, applications, and application_replies constraints passed.'
