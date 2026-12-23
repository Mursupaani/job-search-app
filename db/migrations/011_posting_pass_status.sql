ALTER TABLE job_postings
    ADD COLUMN passed_at timestamptz,
    ADD CONSTRAINT job_postings_applied_or_passed_check
        CHECK (NOT (applied_at IS NOT NULL AND passed_at IS NOT NULL));
