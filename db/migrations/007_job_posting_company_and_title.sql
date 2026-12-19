ALTER TABLE job_postings
    ADD COLUMN company_name text
        CONSTRAINT job_postings_company_name_check CHECK (
            company_name IS NULL
            OR (
                char_length(company_name) BETWEEN 1 AND 200
                AND company_name = btrim(company_name)
                AND company_name COLLATE "C" !~ '[[:cntrl:]]'
            )
        ),
    ADD COLUMN position_title text
        CONSTRAINT job_postings_position_title_check CHECK (
            position_title IS NULL
            OR (
                char_length(position_title) BETWEEN 1 AND 200
                AND position_title = btrim(position_title)
                AND position_title COLLATE "C" !~ '[[:cntrl:]]'
            )
        );
