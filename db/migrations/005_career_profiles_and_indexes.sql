CREATE INDEX job_postings_owner_created_id_idx
    ON job_postings (owner_id, created_at DESC, id DESC);

CREATE INDEX sessions_account_id_idx
    ON sessions (account_id);

CREATE TABLE profiles (
    account_id integer PRIMARY KEY REFERENCES accounts (id),
    display_name text NOT NULL DEFAULT ''
        CHECK (char_length(display_name) <= 120),
    headline text
        CHECK (headline IS NULL OR char_length(headline) <= 200),
    introduction text
        CHECK (introduction IS NULL OR char_length(introduction) <= 2000),
    contact_email text
        CHECK (contact_email IS NULL OR char_length(contact_email) <= 254),
    phone text
        CHECK (phone IS NULL OR char_length(phone) <= 50),
    city text
        CHECK (city IS NULL OR char_length(city) <= 120),
    country text
        CHECK (country IS NULL OR char_length(country) <= 120),
    street_address text
        CHECK (street_address IS NULL OR char_length(street_address) <= 200),
    include_email_on_cv boolean NOT NULL DEFAULT true,
    include_email_on_cover_letter boolean NOT NULL DEFAULT true,
    include_phone_on_cv boolean NOT NULL DEFAULT true,
    include_phone_on_cover_letter boolean NOT NULL DEFAULT true,
    include_city_on_cv boolean NOT NULL DEFAULT true,
    include_city_on_cover_letter boolean NOT NULL DEFAULT true,
    include_country_on_cv boolean NOT NULL DEFAULT true,
    include_country_on_cover_letter boolean NOT NULL DEFAULT true,
    include_street_address_on_cv boolean NOT NULL DEFAULT false,
    include_street_address_on_cover_letter boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE profile_links (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id integer NOT NULL REFERENCES profiles (account_id),
    label text NOT NULL
        CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
    url text NOT NULL
        CHECK (char_length(url) BETWEEN 1 AND 2048),
    include_on_cv boolean NOT NULL DEFAULT true,
    include_on_cover_letter boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX profile_links_account_order_idx
    ON profile_links (account_id, sort_order, id);

CREATE TABLE skills (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id integer NOT NULL REFERENCES profiles (account_id),
    name text COLLATE pg_unicode_fast NOT NULL
        CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
    category text NOT NULL
        CHECK (category IN ('technical', 'professional')),
    proficiency text
        CHECK (proficiency IS NULL OR char_length(btrim(proficiency)) BETWEEN 1 AND 80),
    notes text
        CHECK (notes IS NULL OR char_length(btrim(notes)) BETWEEN 1 AND 500),
    source text NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'cv_extract', 'interview')),
    confirmed boolean NOT NULL DEFAULT false,
    confirmed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, account_id),
    CONSTRAINT skills_confirmed_at_check
        CHECK ((confirmed = true) = (confirmed_at IS NOT NULL))
);

CREATE UNIQUE INDEX skills_account_name_casefold_idx
    ON skills (account_id, casefold(name));

CREATE TABLE career_facts (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id integer NOT NULL REFERENCES profiles (account_id),
    category text NOT NULL
        CHECK (category IN (
            'experience', 'education', 'language', 'project',
            'certification', 'volunteering', 'hobby', 'other'
        )),
    title text NOT NULL
        CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    organization text
        CHECK (organization IS NULL OR char_length(btrim(organization)) BETWEEN 1 AND 200),
    organization_description text
        CHECK (organization_description IS NULL OR char_length(btrim(organization_description)) BETWEEN 1 AND 500),
    summary text NOT NULL
        CHECK (char_length(btrim(summary)) BETWEEN 1 AND 4000),
    outcomes text
        CHECK (outcomes IS NULL OR char_length(btrim(outcomes)) BETWEEN 1 AND 2000),
    context text
        CHECK (context IS NULL OR char_length(btrim(context)) BETWEEN 1 AND 1000),
    start_month text
        CHECK (start_month IS NULL OR start_month COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    end_month text
        CHECK (end_month IS NULL OR end_month COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    duration text
        CHECK (duration IS NULL OR char_length(btrim(duration)) BETWEEN 1 AND 120),
    recency text
        CHECK (recency IS NULL OR char_length(btrim(recency)) BETWEEN 1 AND 120),
    proficiency text
        CHECK (proficiency IS NULL OR proficiency IN (
            'native', 'fluent', 'professional', 'intermediate', 'basic'
        )),
    proficiency_level text
        CHECK (proficiency_level IS NULL OR char_length(btrim(proficiency_level)) BETWEEN 1 AND 40),
    source text NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'cv_extract', 'interview')),
    confirmed boolean NOT NULL DEFAULT false,
    confirmed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, account_id),
    CONSTRAINT career_facts_month_range_check
        CHECK (start_month IS NULL OR end_month IS NULL OR end_month >= start_month),
    CONSTRAINT career_facts_confirmed_at_check
        CHECK ((confirmed = true) = (confirmed_at IS NOT NULL))
);

CREATE INDEX career_facts_account_confirmed_idx
    ON career_facts (account_id, confirmed, id);

CREATE TABLE career_fact_skills (
    account_id integer NOT NULL,
    fact_id integer NOT NULL,
    skill_id integer NOT NULL,
    PRIMARY KEY (fact_id, skill_id),
    FOREIGN KEY (fact_id, account_id) REFERENCES career_facts (id, account_id) ON DELETE CASCADE,
    FOREIGN KEY (skill_id, account_id) REFERENCES skills (id, account_id) ON DELETE CASCADE
);

CREATE INDEX career_fact_skills_skill_account_idx
    ON career_fact_skills (skill_id, account_id);

CREATE INDEX career_fact_skills_account_fact_idx
    ON career_fact_skills (account_id, fact_id);
