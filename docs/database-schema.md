# Prototype database schema

This is the design to review before writing PostgreSQL migrations. The
[development harness](../HARNESS.md) defines app behavior and the approval
process. [Job matching](matching.md) defines the scoring rules.

## First migration

The [first application issue](../HARNESS.md#first-development-issues) creates
two tables. The initial `accounts` table has a PostgreSQL-generated integer
primary key, `id`. The database test uses it to create a fictional owner.
The password verification exercise adds a username and password hash.

| `job_postings` field | What it stores |
| --- | --- |
| `id` | A PostgreSQL-generated integer primary key. |
| `owner_id` | A required foreign key to `accounts.id`. |
| `original_text` | The required posting text as pasted. |
| `source_url` | The source URL as text. Use `NULL` when no URL is supplied. |
| `created_at` | The creation timestamp, set by PostgreSQL when it inserts the row. |

Later posting features add the remaining fields and relationships described
below.

### Run the first migration exercise

Local runs and the **Repository smoke check** both use the
[PostgreSQL test script](../db/test-postgresql.sh). It pins the official
image by tag and digest. The digest identifies a specific image build.
To upgrade PostgreSQL, update the tag and digest together in the script and
rerun the exercise.

With Docker running, run this command from the repository root.

```sh
bash db/test-postgresql.sh
```

The command starts an isolated container with a fresh `job_search_test`
database, applies all `db/migrations/*.sql` files in lexical order via
[the migration runner](../db/apply-migrations.sh) (tracking applied versions and
SHA-256 checksums in `schema_migrations`), verifies idempotency, checksum
validation, and atomic rollback on failure, runs the
[SQL test](../db/tests/save_job_postings.sql), and removes the container on
exit. See [ADR 0001](adr/0001-db-pooling-argon2-concurrency-and-migrations.md)
for the pooling, concurrency, and migration design. `psql` is PostgreSQL's
command-line client. Its `\gset` command saves a query's result for reuse,
including the IDs returned by `INSERT`.

Expect one foreign-key error for the fictional owner ID `0` followed by three
passing rows. The test checks that the error code is `23503` and exits
unsuccessfully if an assertion fails. In GitHub, open **Repository smoke
check** and expand **Test saving job postings in PostgreSQL** for the same output.

## Password verification exercise

The [second migration](../db/migrations/002_account_passwords.sql) adds a unique
username and a password hash to an account. Choose a username of 3–32
characters using lowercase ASCII letters, digits, and single hyphens between
letters or digits. For example, `fictional-greenhouse-2` is valid. The
`@` character is reserved for email sign-in. PostgreSQL enforces the
username format. Existing accounts keep their IDs and can have both fields
empty until they receive credentials.

The [third migration](../db/migrations/003_account_sign_in_email.sql) adds
`sign_in_email` as nullable text. Existing accounts can still use their
usernames. PostgreSQL keeps the original address spelling and indexes its
`casefold` value for uniqueness and lookup. Case folding gives different
capitalizations the same comparison value. Both operations use PostgreSQL's
`pg_unicode_fast` collation for Unicode case folding in UTF-8. An identifier
containing `@` uses the email lookup. Provisioning will collect and validate
the address.

Run this from the repository root with Docker running.

```sh
bash db/test-postgresql.sh --verify-password
```

The test uses a fresh PostgreSQL 19.0 database, the pinned Node.js 26.13.1
runtime, and the `pg` driver. It generates a disposable fictional password and
stores its Argon2id hash. The verifier looks up the username or email with a
parameterized SQL query and returns the same account ID for either identifier
with the correct password. A wrong password and an unknown identifier both
return `null`. The test also checks that PostgreSQL rejects a second email
that differs only in capitalization.

In GitHub, open **Repository smoke check** and expand **Test verifying an
account password in PostgreSQL**. See the [Node.js Argon2 API](https://nodejs.org/api/crypto.html#cryptoargon2algorithm-parameters-callback)
and [OWASP guidance on Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id).

## Local session exercise

The [fourth migration](../db/migrations/004_sessions.sql) creates `sessions`.
Each row links an account to a SHA-256 hash of a randomly generated sign-in
token. The row also stores a time-zone-aware expiry and an optional revocation
timestamp. A regular session in the local exercise expires 30 minutes after
sign-in. Signing out sets the revocation timestamp so replaying the old cookie
is rejected. The server checks the expiry and revocation timestamp each time the
browser opens the protected page. See the [local HTTPS guide](local-https.md#seed-fictional-accounts-and-open-in-a-browser).

## Career profile migration

The [fifth migration](../db/migrations/005_career_profiles_and_indexes.sql)
adds missing indexes on `job_postings (owner_id, created_at DESC, id DESC)` and
`sessions (account_id)` and creates the five career-profile tables (`profiles`,
`profile_links`, `skills`, `career_facts`, and `career_fact_skills`).
`career_fact_skills` uses composite owner-scoped foreign keys so PostgreSQL
rejects cross-account links, `skills` enforces per-account case-folded name
uniqueness with `pg_unicode_fast`, and confirmation timestamps stay synchronized
with `confirmed`. See [ADR 0003](adr/0003-career-profile-schema-and-api.md) for
the full schema and API contract. `bash db/test-postgresql.sh` runs both
[save_job_postings.sql](../db/tests/save_job_postings.sql) and
[career_profile.sql](../db/tests/career_profile.sql) against the migrated
database.

## Matching settings and preferences migration

The [sixth migration](../db/migrations/006_matching_settings_and_preferences.sql)
creates `matching_settings`, `preferences`, and `matching_interview_drafts`.
All `NUMERIC` columns enforce finite range bounds so PostgreSQL rejects `NaN`
and `±Infinity`, `preferences` enforces per-account case-folded label
uniqueness per scoring pool with `pg_unicode_fast`, and
`matching_interview_drafts` stores at most one server-side draft per account
without touching `matching_settings` until confirmation. See
[ADR 0004](adr/0004-matching-settings-preferences-and-scoring.md) for the full
schema, exact `BigInt` scoring rules, and `/api/matching*` API contract.
`bash db/test-postgresql.sh` runs [matching.sql](../db/tests/matching.sql)
alongside the earlier SQL suites.

## Job posting metadata migration

The [seventh migration](../db/migrations/007_job_posting_company_and_title.sql)
adds nullable `company_name` and `position_title` columns to `job_postings`
with `CHECK` constraints enforcing trimmed values of 1–200 characters and no
ASCII control characters (`COLLATE "C" !~ '[[:cntrl:]]'`), leaving omitted
values as `NULL`. `bash db/test-postgresql.sh` runs
[job_posting_metadata.sql](../db/tests/job_posting_metadata.sql) alongside the
earlier SQL suites.

## AI gateway and spending caps migration

The [eighth migration](../db/migrations/008_ai_gateway_and_limits.sql) adds
`accounts.role` (`'admin' | 'member'`) and creates `app_ai_settings`,
`account_ai_settings`, `model_prices`, `exchange_rates`, `ai_requests`,
`deleted_account_spending`, and `deleted_account_reservations`. All `NUMERIC`
columns enforce explicit finite bounds (rejecting `NaN` and `±Infinity`),
encrypted Gemini key and staged preview columns require full AES-256-GCM tuples,
`ai_requests` rejects mismatched `confirmed_hash` when `requires_preview` is
true and forbids staged ciphertext on finished/unconfirmed/cancelled rows, and
the `deleted_account_*` tables carry no `account_id` or prompt content. See
[ADR 0006](adr/0006-gemini-ai-gateway-and-caps.md). `bash db/test-postgresql.sh`
runs [ai_gateway.sql](../db/tests/ai_gateway.sql) alongside the earlier SQL
suites.

## Uploaded files migration

The [ninth migration](../db/migrations/009_uploaded_files.sql) creates
`uploaded_files` to store private owner-scoped uploads encrypted at rest as
AES-256-GCM `bytea` envelopes (`ciphertext`, 12-byte `iv`, 16-byte `tag`)
using an HKDF-SHA256 subkey derived from `AI_KEY_ENCRYPTION_KEY` with AAD bound
to `(file_id, owner_id, purpose)`. Rows enforce `purpose = 'cv_pdf'`, sanitized
`original_filename`, `byte_size` between `1` and `20971520` (20 MB) matching
`octet_length(ciphertext)`, and a 32-byte `sha256` digest, and are retained
until explicitly deleted by the owner. See
[ADR 0007](adr/0007-posting-assessments-and-cv-extract.md).
`bash db/test-postgresql.sh` runs [uploaded_files.sql](../db/tests/uploaded_files.sql)
alongside the earlier SQL suites.

## Posting assessments and background jobs migration

The [tenth migration](../db/migrations/010_posting_assessments_and_jobs.sql)
extends `job_postings` with `applied_at`, `is_complete_override`, extracted
`summary`, metadata (`location`, `work_arrangement`, `salary_range`,
`contract_type`), dates (`publication_date`, `application_deadline_date`),
`extracted_benefits`, `hints_at_unstated_benefits`, and
`user_confirmed_details`. It adds `extraction_note` to `career_facts` and
`skills`, adds `account_ai_settings.auto_reassess_on_profile_change` (default
`false`), and creates `posting_assessments`, `assessment_criteria`, and
`background_jobs` with composite owner-scoped foreign keys (using column-scoped
`ON DELETE SET NULL (column)` for nullable links), finite numeric score bounds,
and a partial unique index permitting at most one active `posting_assessment`
job per posting. See
[ADR 0007](adr/0007-posting-assessments-and-cv-extract.md).
`bash db/test-postgresql.sh` runs
[posting_assessments_and_jobs.sql](../db/tests/posting_assessments_and_jobs.sql)
alongside the earlier SQL suites.

The [eleventh migration](../db/migrations/011_posting_pass_status.sql) adds
nullable `job_postings.passed_at` with a check constraint enforcing mutual
exclusivity with `applied_at`.

## Documents, versions, and templates migration

The [twelfth migration](../db/migrations/012_documents_and_templates.sql) creates
`document_templates`, `documents`, and `document_versions` with composite
owner-scoped foreign keys (using column-scoped `ON DELETE SET NULL (column)`
for nullable version pointers), allowlisted font/size/color/writing-style checks,
and extends `background_jobs` with `cv_draft`, `cover_letter_draft`, and
`consistency_check` job types plus a partial unique index allowing at most one
active drafting/consistency job per `(posting_id, job_type)`. See
[ADR 0010](adr/0010-cv-and-cover-letter-drafting.md). `bash db/test-postgresql.sh`
runs [documents_and_templates.sql](../db/tests/documents_and_templates.sql)
alongside the earlier SQL suites.

## Applications, companies, and replies migration

The [thirteenth migration](../db/migrations/013_applications_companies_and_replies.sql)
creates `companies`, `applications`, and `application_replies`, adds nullable
`job_postings.company_id` (`ON DELETE SET NULL (company_id)`), protects
submitted document versions with `ON DELETE RESTRICT`, enforces mutual exclusion
between `submitted_*_version_id` and `*_deleted_at`, and extends
`background_jobs` with `company_id` and the `company_summary` job type (at most
one active summary job per company). See
[ADR 0011](adr/0011-application-tracking-companies-and-replies.md).
`bash db/test-postgresql.sh` runs
[applications_companies_and_replies.sql](../db/tests/applications_companies_and_replies.sql)
alongside the earlier SQL suites.

## Ownership of linked records

Relationships between account-owned records must stay within one account. For
example, a posting and its company must share an owner. Use owner-aware
foreign keys in PostgreSQL where practical, alongside the
[server ownership checks](../HARNESS.md#account-isolation).

## Accounts and profiles

| Table | One row represents | Fields and relationships |
| --- | --- | --- |
| `accounts` | An app account | Unique username and sign-in email, password hash, and role. |
| `sessions` | A sign-in session | Account, token hash, expiry, and revocation state. |
| `account_tokens` | A setup, invitation, or password reset link | Purpose, secret hash, expiry, and whether it has been used. A password reset links to an existing account. |
| `profiles` | An account's application profile | One per account. Holds the name and contact details used in applications, optional headline and introduction, and a reference to the current photo. |
| `profile_links` | A user-defined link | Profile, label, URL, and inclusion choices for the CV and cover letter. |
| `career_facts` | A fact about the user's experience | Profile, details such as duration, recency, responsibilities, or outcomes, and confirmation status. Use confirmed facts for assessment and drafting. |
| `skills` | A skill listed on a profile | Profile, skill name, and category of technical or professional. |
| `career_fact_skills` | A link between one fact and one skill | One fact can support several skills, and a skill can draw on several facts. |

When registration succeeds, create the account and consume the setup or
invitation link in one transaction. Signing out revokes the current session.
Resetting a password revokes all sessions for that account.

## Postings and assessments

| Table | One row represents | Fields and relationships |
| --- | --- | --- |
| `companies` | A company saved by one account | Account, name, and optional generated summary, sources, and summary date. Several postings can link to one company. |
| `job_postings` | A posting saved by an account | Owner, original pasted text and optional link, company link if known, posting details, summary, benefits, and relevant dates. |
| `posting_assessments` | A posting's current assessment | Posting, scores, outcome, review explanation, and time assessed. Allow one assessment row per posting. |
| `assessment_criteria` | One criterion evaluated in an assessment | Assessment, requirement or preference, essential or bonus classification when applicable, match rating, supporting evidence, and any extracted numeric value and unit. |
| `preferences` | One of the account's interests or practical preferences | Account, fixed scoring pool (`day_to_day`, `role`, `company_and_team`, `industry`, `core_practical`, or `benefits`), criterion, preference value or `unsure` status, multiplier, and any applicable targets or categorical ratings. |
| `matching_settings` | An account's general scoring settings | One per account. Holds category minimums, skills weights and credit values, four interest dimension weights and rating levels, Benefits mode and weights, hybrid office-access policy, and setup completion time. |
| `matching_interview_drafts` | A saved in-progress setup interview draft | At most one per account. Holds the JSON draft saved via **Save & continue later** and is removed on **Confirm & save** or **Discard**. |

A posting can exist while waiting for its first assessment. Re-scoring updates
the current result and its criteria. Preserve the assessment and its evidence
when the posting is marked **Applied**.

## Applications and documents

| Table | One row represents | Fields and relationships |
| --- | --- | --- |
| `applications` | A recorded submission | Posting, submission date and time, and the company name, role, and summary as recorded when applying. Optional links point to the exact CV and cover-letter versions used. |
| `application_replies` | A reply from an employer | Application, date and time received, and message or summary entered by the user. |
| `documents` | A CV or cover letter for a posting | Posting and document type. A document can have several saved versions. |
| `document_versions` | A saved version of a CV or cover letter | Document, editable content and formatting, generated Typst, saved contact details and links, versioned assets, and save time. |
| `document_templates` | An account's default layout for one document type | Account, document type, and reusable Typst layout. Keep one current default per type. |
| `uploaded_files` | A private upload | Owner, `purpose` (`cv_pdf`), sanitized `original_filename`, `byte_size` (1..20971520 bytes), `sha256`, and AES-256-GCM encrypted `bytea` envelope (`ciphertext`, `iv`, `tag`). Retained until explicitly deleted by the owner. |

Editing a draft saves a new version. The application keeps pointing to the
version selected when the user marked the posting **Applied**. The
[photo replacement rule](../HARNESS.md#profile-page-and-application-details)
allows an explicit change to the photo used by older versions. The
[application record](../HARNESS.md#application-record) displays the update
label in the app.

## Background jobs and AI usage

| Table | One row represents | Fields and relationships |
| --- | --- | --- |
| `background_jobs` | A queued task | Owner, task type, related posting when applicable, input evidence used to check freshness, queue time, and status. |
| `ai_requests` | An attempt to call the Gemini API | Random attempt ID, account, originating job when applicable, model, reservation and reported usage, prices and exchange rate at request start when applicable, and estimated cost. A job can make multiple requests. |
| `model_prices` | A supported model's pricing | Input, cached input, and output rates, with the date and time they were last verified. Updates apply to future requests. |
| `exchange_rates` | A published ECB rate | Publication date and US dollars per euro. Save the rate used for a converted estimate so the calculation can be reproduced. |
| `account_ai_settings` | An account's AI settings | Model choices, monthly token limit, and optional monthly spending cap and currency. |
| `app_ai_settings` | Shared AI settings | Optional app-wide monthly spending cap and currency. |
| `deleted_account_spending` | Confirmed spending carried over to the shared cap | Billing month and confirmed spending. |
| `deleted_account_reservations` | An already-sent request awaiting reconciliation after account deletion | Random attempt ID, billing month, reserved amount, prices and exchange rate used when applicable, and reconciliation state. Store only what is needed to settle the reservation. |

Once the application schedules assessments, save a new posting and queue its
assessment in one transaction. A worker can read the queued task from
PostgreSQL after a restart. Before making an AI request, check the active limits
and reserve usage in one transaction. When reported usage arrives, record it
and release any unused reservation. Follow
the [AI usage and pricing rules](../HARNESS.md#8-ai-usage-spending-and-data-protection)
for caps, retries, missing prices, and account deletion.

## Walk through a submission

Record an application with CV version 3 and then save another edit as
version 4. Opening the current draft should show version 4. Opening the CV from the
application record should still show version 3. The React page calls the
Node.js API. The server checks the session and posting ownership, then uses a
SQL join to follow the application to the selected document version.
