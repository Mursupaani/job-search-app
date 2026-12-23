\set ON_ERROR_STOP on

CREATE TEMP TABLE documents_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

DO $$
DECLARE
    owner_a integer;
    owner_b integer;
    posting_a integer;
    posting_b integer;
    doc_a integer;
    doc_b integer;
    ver_a1 integer;
    ver_a2 integer;
    ver_b1 integer;
    v_baseline integer;
    v_parent integer;
    v_docs integer;
    v_vers integer;
BEGIN
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_a;
    INSERT INTO accounts DEFAULT VALUES RETURNING id INTO owner_b;

    INSERT INTO job_postings (owner_id, original_text)
    VALUES (owner_a, 'Fictional posting A for documents test.')
    RETURNING id INTO posting_a;

    INSERT INTO job_postings (owner_id, original_text)
    VALUES (owner_b, 'Fictional posting B for documents test.')
    RETURNING id INTO posting_b;

    -- Valid document_templates insert
    INSERT INTO document_templates (owner_id, doc_type, font_family, font_size_pt, accent_color_hex, writing_style)
    VALUES (owner_a, 'cv', 'sans', 10.00, '#1f4e79', 'direct_and_concise');

    -- Reject duplicate (owner_id, doc_type)
    BEGIN
        INSERT INTO document_templates (owner_id, doc_type)
        VALUES (owner_a, 'cv');
        RAISE EXCEPTION 'Expected unique violation for duplicate document_templates row';
    EXCEPTION
        WHEN unique_violation THEN
            INSERT INTO documents_test_results VALUES ('reject duplicate document_templates', true);
    END;

    -- Reject invalid font_family
    BEGIN
        INSERT INTO document_templates (owner_id, doc_type, font_family)
        VALUES (owner_a, 'cover_letter', 'comic-sans');
        RAISE EXCEPTION 'Expected check violation for invalid font_family';
    EXCEPTION
        WHEN check_violation THEN
            INSERT INTO documents_test_results VALUES ('reject invalid font_family', true);
    END;

    -- Reject uppercase accent_color_hex
    BEGIN
        INSERT INTO document_templates (owner_id, doc_type, accent_color_hex)
        VALUES (owner_a, 'cover_letter', '#ABCDEF');
        RAISE EXCEPTION 'Expected check violation for uppercase accent_color_hex';
    EXCEPTION
        WHEN check_violation THEN
            INSERT INTO documents_test_results VALUES ('reject uppercase accent_color_hex', true);
    END;

    -- Reject cross-owner posting link on documents
    BEGIN
        INSERT INTO documents (owner_id, posting_id, doc_type, language)
        VALUES (owner_b, posting_a, 'cv', 'en');
        RAISE EXCEPTION 'Expected FK violation for cross-owner posting_id';
    EXCEPTION
        WHEN foreign_key_violation THEN
            INSERT INTO documents_test_results VALUES ('reject cross-owner posting_id', true);
    END;

    -- Valid documents + versions for owner A and B
    INSERT INTO documents (owner_id, posting_id, doc_type, language, writing_style)
    VALUES (owner_a, posting_a, 'cv', 'en', 'direct_and_concise')
    RETURNING id INTO doc_a;

    INSERT INTO documents (owner_id, posting_id, doc_type, language, writing_style)
    VALUES (owner_b, posting_b, 'cv', 'fi', 'formal')
    RETURNING id INTO doc_b;

    INSERT INTO document_versions (document_id, owner_id, version_number, source, language, writing_style, content_json, typst_source)
    VALUES (doc_a, owner_a, 1, 'base_profile', 'en', 'direct_and_concise', '{"experience":[],"skills":[],"education":[],"languages":[]}'::jsonb, '#par[#"Base CV"]')
    RETURNING id INTO ver_a1;

    INSERT INTO document_versions (document_id, owner_id, version_number, source, language, writing_style, content_json, typst_source, parent_version_id)
    VALUES (doc_a, owner_a, 2, 'ai_draft', 'en', 'direct_and_concise', '{"experience":[],"skills":[],"education":[],"languages":[]}'::jsonb, '#par[#"Draft CV"]', ver_a1)
    RETURNING id INTO ver_a2;

    INSERT INTO document_versions (document_id, owner_id, version_number, source, language, writing_style, content_json, typst_source)
    VALUES (doc_b, owner_b, 1, 'base_profile', 'fi', 'formal', '{"experience":[],"skills":[],"education":[],"languages":[]}'::jsonb, '#par[#"Perus-CV"]')
    RETURNING id INTO ver_b1;

    -- Reject duplicate (document_id, version_number)
    BEGIN
        INSERT INTO document_versions (document_id, owner_id, version_number, source, language, writing_style, content_json, typst_source)
        VALUES (doc_a, owner_a, 1, 'user_edit', 'en', 'direct_and_concise', '{}'::jsonb, '#par[#"Dup"]');
        RAISE EXCEPTION 'Expected unique violation for duplicate version_number';
    EXCEPTION
        WHEN unique_violation THEN
            INSERT INTO documents_test_results VALUES ('reject duplicate version_number', true);
    END;

    -- Reject cross-owner version link on documents
    BEGIN
        UPDATE documents SET current_version_id = ver_b1 WHERE id = doc_a;
        SET CONSTRAINTS documents_current_version_owner_fk IMMEDIATE;
        RAISE EXCEPTION 'Expected FK violation for cross-owner current_version_id';
    EXCEPTION
        WHEN foreign_key_violation THEN
            INSERT INTO documents_test_results VALUES ('reject cross-owner current_version_id', true);
    END;

    -- Reject cross-owner parent_version_id
    BEGIN
        INSERT INTO document_versions (document_id, owner_id, version_number, source, language, writing_style, content_json, typst_source, parent_version_id)
        VALUES (doc_a, owner_a, 3, 'user_edit', 'en', 'direct_and_concise', '{}'::jsonb, '#par[#"Bad parent"]', ver_b1);
        RAISE EXCEPTION 'Expected FK violation for cross-owner parent_version_id';
    EXCEPTION
        WHEN foreign_key_violation THEN
            INSERT INTO documents_test_results VALUES ('reject cross-owner parent_version_id', true);
    END;

    -- Valid version pointers
    UPDATE documents
    SET current_version_id = ver_a2,
        baseline_version_id = ver_a1,
        last_reviewed_version_id = ver_a2
    WHERE id = doc_a;

    -- Deleting baseline version sets baseline_version_id and child parent_version_id to NULL
    DELETE FROM document_versions WHERE id = ver_a1;

    SELECT baseline_version_id INTO v_baseline FROM documents WHERE id = doc_a;
    SELECT parent_version_id INTO v_parent FROM document_versions WHERE id = ver_a2;
    INSERT INTO documents_test_results
    VALUES ('ON DELETE SET NULL for baseline and parent pointers', v_baseline IS NULL AND v_parent IS NULL);

    -- background_jobs supports cv_draft, cover_letter_draft, consistency_check and enforces 1 active per (posting_id, job_type)
    INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
    VALUES (owner_a, 'cv_draft', posting_a, 'queued');

    INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
    VALUES (owner_a, 'cover_letter_draft', posting_a, 'queued');

    BEGIN
        INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
        VALUES (owner_a, 'cv_draft', posting_a, 'queued');
        RAISE EXCEPTION 'Expected unique violation for duplicate active cv_draft job';
    EXCEPTION
        WHEN unique_violation THEN
            INSERT INTO documents_test_results VALUES ('reject duplicate active cv_draft job', true);
    END;

    -- Reject cv_draft without posting_id
    BEGIN
        INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
        VALUES (owner_a, 'cv_draft', NULL, 'queued');
        RAISE EXCEPTION 'Expected check violation for cv_draft missing posting_id';
    EXCEPTION
        WHEN check_violation THEN
            INSERT INTO documents_test_results VALUES ('reject cv_draft missing posting_id', true);
    END;

    -- Cascade delete posting removes documents and versions
    DELETE FROM job_postings WHERE id = posting_a;

    SELECT count(*) INTO v_docs FROM documents WHERE owner_id = owner_a;
    SELECT count(*) INTO v_vers FROM document_versions WHERE owner_id = owner_a;
    INSERT INTO documents_test_results
    VALUES ('cascade delete removes documents and versions', v_docs = 0 AND v_vers = 0);
END $$;

SELECT test_name, passed FROM documents_test_results;
