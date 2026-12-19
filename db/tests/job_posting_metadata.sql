-- Fictional fixtures verifying company_name and position_title columns and CHECK constraints.
CREATE TEMP TABLE posting_metadata_test_results (
    test_name text NOT NULL,
    passed boolean NOT NULL CHECK (passed)
);

INSERT INTO accounts DEFAULT VALUES
RETURNING id AS meta_account_id
\gset

-- Omitted columns default to NULL.
INSERT INTO job_postings (owner_id, original_text)
VALUES (:meta_account_id, 'Fictional posting without company or title')
RETURNING id AS omitted_id
\gset

INSERT INTO posting_metadata_test_results (test_name, passed)
VALUES (
    'Omitted company_name and position_title default to NULL',
    EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :omitted_id
          AND company_name IS NULL
          AND position_title IS NULL
    )
);

-- Valid Unicode / Finnish values and exact 200-char boundaries insert verbatim.
SELECT 'Åström & Co — Espoo' AS unicode_company,
       'Vanhempi kehittäjä (TypeScript)' AS unicode_title,
       repeat('c', 200) AS max_company,
       repeat('t', 200) AS max_title
\gset

INSERT INTO job_postings (owner_id, original_text, company_name, position_title)
VALUES (:meta_account_id, 'Fictional Unicode posting', :'unicode_company', :'unicode_title')
RETURNING id AS unicode_id
\gset

INSERT INTO job_postings (owner_id, original_text, company_name, position_title)
VALUES (:meta_account_id, 'Fictional boundary posting', :'max_company', :'max_title')
RETURNING id AS boundary_id
\gset

INSERT INTO posting_metadata_test_results (test_name, passed)
VALUES (
    'Valid Unicode values and 200-char boundaries persist verbatim',
    EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :unicode_id
          AND company_name = :'unicode_company'
          AND position_title = :'unicode_title'
    )
    AND EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :boundary_id
          AND company_name = :'max_company'
          AND position_title = :'max_title'
    )
);

-- UPDATE can set, edit, and clear both columns back to NULL.
UPDATE job_postings
SET company_name = 'Northwind Example Oy',
    position_title = 'Backend Developer'
WHERE id = :omitted_id;

INSERT INTO posting_metadata_test_results (test_name, passed)
VALUES (
    'UPDATE sets company_name and position_title',
    EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :omitted_id
          AND company_name = 'Northwind Example Oy'
          AND position_title = 'Backend Developer'
    )
);

UPDATE job_postings
SET company_name = 'Southwind Example Oy',
    position_title = 'Platform Engineer'
WHERE id = :omitted_id;

INSERT INTO posting_metadata_test_results (test_name, passed)
VALUES (
    'UPDATE edits company_name and position_title',
    EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :omitted_id
          AND company_name = 'Southwind Example Oy'
          AND position_title = 'Platform Engineer'
    )
);

UPDATE job_postings
SET company_name = NULL,
    position_title = NULL
WHERE id = :omitted_id;

INSERT INTO posting_metadata_test_results (test_name, passed)
VALUES (
    'UPDATE clears company_name and position_title back to NULL',
    EXISTS (
        SELECT 1 FROM job_postings
        WHERE id = :omitted_id
          AND company_name IS NULL
          AND position_title IS NULL
    )
);

-- Constraint rejections for company_name (SQLSTATE 23514).
\echo Expecting check-constraint violations for invalid company_name values.
\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', '');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject empty company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', '   ');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject whitespace-only company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', ' Acme');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject leading-space company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', 'Acme ');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject trailing-space company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', repeat('a', 201));
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject 201-char company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', E'Line1\nLine2');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject LF control char in company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', E'CR\rchar');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject CR control char in company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', E'Tab\there');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject TAB control char in company_name with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, company_name) VALUES (:meta_account_id, 'Invalid company', E'Del\x7fchar');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject DEL control char in company_name with 23514', :'SQLSTATE' = '23514');

-- Constraint rejections for position_title (SQLSTATE 23514).
\echo Expecting check-constraint violations for invalid position_title values.
\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', '');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject empty position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', '   ');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject whitespace-only position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', ' Engineer');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject leading-space position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', 'Engineer ');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject trailing-space position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', repeat('a', 201));
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject 201-char position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', E'Line1\nLine2');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject LF control char in position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', E'CR\rchar');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject CR control char in position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', E'Tab\there');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject TAB control char in position_title with 23514', :'SQLSTATE' = '23514');

\set ON_ERROR_STOP off
INSERT INTO job_postings (owner_id, original_text, position_title) VALUES (:meta_account_id, 'Invalid title', E'Del\x7fchar');
\set ON_ERROR_STOP on
INSERT INTO posting_metadata_test_results (test_name, passed) VALUES ('Reject DEL control char in position_title with 23514', :'SQLSTATE' = '23514');

TABLE posting_metadata_test_results;
