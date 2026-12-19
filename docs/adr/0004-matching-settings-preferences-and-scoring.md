# ADR 0004: Matching Settings, Preferences, Interview Draft, and Deterministic Scoring Engine

- **Status:** Accepted
- **Date:** 2026-12-18
- **Issue:** [#97](https://github.com/Mursupaani/job-search-app/issues/97)
- **Review Tier:** Tier 1 — code review (database migration, account isolation, numeric invariants, authenticated API, deterministic scoring contract)

## Context

The prototype already supports account authentication, saved job postings (`job_postings`), and an editable verified career profile (`profiles`, `profile_links`, `skills`, `career_facts`, `career_fact_skills`; see [ADR 0003](0003-career-profile-schema-and-api.md)). Post-`#68` hardening already satisfied full codebase review Checkpoint #1 (`AGENTS.md`), so no separate Checkpoint #1 review is needed before this milestone slice.

To support the Guided Setup Interview, Matching Settings, and future job-posting assessments without letting AI calls invent or miscalculate scores, we split matching delivery into two cohesive slices:

- **Phase 1A (this ADR — Tier 1 PR):** PostgreSQL schema (`matching_settings`, `preferences`, `matching_interview_drafts`), authenticated `/api/matching*` endpoints, the pure deterministic scoring and qualification engine, SQL and TDD unit/HTTPS integration tests, and updates to `docs/matching.md` and `docs/database-schema.md`.
- **Phase 1B (follow-up — Tier 2 PR):** Guided Setup Interview & Matching Settings React UI wired to `/api/matching*`.

### Primary Standards & References

- **PostgreSQL `NUMERIC` Types, `CHECK` Constraints, `jsonb`, and Case Folding:** [Numeric Types](https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL), [Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-CHECK), [JSON Types](https://www.postgresql.org/docs/current/datatype-json.html), and [Collation (`casefold` / `pg_unicode_fast`)](https://www.postgresql.org/docs/current/collation.html) — Precision-constrained `NUMERIC(p, s)` automatically rejects `Infinity` and `-Infinity` but **still permits `NaN`**, and PostgreSQL sorts `-Infinity < finite < Infinity < NaN`. Because a lower-bound-only `CHECK (x >= 0)` silently admits `NaN`, every `NUMERIC(p, s)` column in this migration enforces an explicit finite upper bound (`BETWEEN min AND max`) or `IN (...)` allowlist, rejecting `NaN` and `±Infinity` inside PostgreSQL. Per-account, per-pool case-folded uniqueness uses `casefold(label)` with `pg_unicode_fast`.
- **OWASP Input Validation, REST Security, and IDOR/BOLA Prevention:** [Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html), [REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html), and [IDOR Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html) — Enforce server-side session authentication (`401`), same-origin CSRF checks (`403`), strict allowlist validation (finite decimal bounds and scale, enum allowlists, control-character/NUL rejection, bounded JSON depth and size on drafts and categorical ratings), semantic validation (mild-vs-strong per-pool rule, monotonic rating/credit ordering, distinct target vs. zero-score values), and owner-scoped queries returning uniform `404` on missing or cross-account preference IDs.
- **HTTP Semantics (RFC 9110):** [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html) — Safe/idempotent `GET` (returning default settings, empty preferences, and `interviewDraft: null` without writing to PostgreSQL), idempotent `PUT` and `DELETE`, `201 Created` + `Location` on `POST`, `204 No Content` on `DELETE`, `409 Conflict` (§15.5.10) with structured conflict details for duplicate preferences or mild-vs-strong pool weight conflicts against saved state, `415 Unsupported Media Type` on non-JSON payloads, and `413 Content Too Large` + `Connection: close` over 64 KiB.
- **NIST SP 800-218 (SSDF v1.1):** [NIST SP 800-218](https://csrc.nist.gov/pubs/sp/800/218/final) — Specifically PW.5/PW.6 (defensive input validation and deterministic arithmetic without floating-point boundary drift), PW.7 (Tier 1 human code review plus independent fresh-context `pr-review`), and PW.8 (executable SQL constraint tests, TDD scoring unit tests, and authenticated HTTPS integration tests).

## Decisions

### 1. Six Fixed Scoring Pools & Independent Per-Pool Weight Rule

Preferences are organized into **six fixed pools** with unlimited custom preferences inside each pool. Category membership (`interests` vs. `practical_fit`) is strictly derived from `pool` rather than stored redundantly:

- **Interests (4 dimensions, weighted average):**
  - `day_to_day` — day-to-day tasks, workflows, and preferred/avoided tech stack & tools
  - `role` — target role, responsibilities, autonomy, scope, and career growth
  - `company_and_team` — mentorship, onboarding, code reviews, team vs. sole dev, company size/stage, product vs. consultancy
  - `industry` — products, problems, sectors, and domains
- **Practical fit (2 sub-dimensions):**
  - `core_practical` — salary, location/commute, work arrangement, travel, working languages, contract type, seniority
  - `benefits` — perks (e.g., gym, lunch voucher, company car)

**Mild-vs-strong weight rule (per pool, per direction):**
- Each decided preference multiplies its signed scale value (`1.0`, `0.5`, `0.0`, `-0.5`, `-1.0`) by a nonnegative decimal `multiplier` (default `1.0`).
- **Active preferences** are those with `status = 'decided'`, `preference_value <> 0.0`, and `multiplier > 0`. Preferences marked **No preference** (`0.0`), **I'm not sure yet** (`unsure`), or weighted zero (`multiplier = 0`) do not participate in scoring and are excluded from the mild-vs-strong check.
- Independently within each of the 6 pools and each direction (`positive`: `0.5` vs `1.0`; `negative`: `-0.5` vs `-1.0`), every active mild preference must satisfy `|±0.5| × multiplier_mild <= |±1.0| × multiplier_strong`, equivalently `multiplier_mild <= 2 × min(multiplier_strong)` for active strong preferences in that pool and direction.
- Violations reject saving with `409 Conflict`, identifying each conflicting mild preference, the constraining strong preference, and the exact `maxAllowedMultiplier`.

### 2. Database Migration (`db/migrations/006_matching_settings_and_preferences.sql`)

#### `matching_settings` (1:1 with `accounts`)

- `account_id integer PRIMARY KEY REFERENCES accounts (id)`
- **Category minimums (`numeric(5, 4)`, `BETWEEN 0 AND 1`, default `0.7000`):**
  - `skills_minimum`, `interests_minimum`, `practical_fit_minimum`
- **Skills weights & credits:**
  - `essential_skill_weight numeric(8, 4) NOT NULL DEFAULT 2.0000 CHECK (essential_skill_weight BETWEEN 0 AND 1000)`
  - `bonus_skill_weight numeric(8, 4) NOT NULL DEFAULT 1.0000 CHECK (bonus_skill_weight BETWEEN 0 AND 1000)`
  - `CONSTRAINT matching_settings_skill_weights_positive CHECK (essential_skill_weight + bonus_skill_weight > 0)`
  - `skill_full_credit numeric(5, 4) NOT NULL DEFAULT 1.0000 CHECK (skill_full_credit BETWEEN 0 AND 1)`
  - `skill_partial_credit numeric(5, 4) NOT NULL DEFAULT 0.5000 CHECK (skill_partial_credit BETWEEN 0 AND 1)`
  - `skill_gap_credit numeric(5, 4) NOT NULL DEFAULT 0.0000 CHECK (skill_gap_credit BETWEEN 0 AND 1)`
  - `CONSTRAINT matching_settings_skill_credits_order CHECK (skill_full_credit >= skill_partial_credit AND skill_partial_credit >= skill_gap_credit)`
- **Interests dimension weights (`numeric(8, 4)`, `BETWEEN 0 AND 1000`, default `1.0000`):**
  - `interest_day_to_day_weight`, `interest_role_weight`, `interest_company_and_team_weight`, `interest_industry_weight`
- **Interests rating levels (`numeric(5, 4)`, `BETWEEN 0 AND 1`):**
  - `interest_clear_fit_rating` (default `1.0000`), `interest_partial_fit_rating` (default `0.5000`), `interest_mismatch_rating` (default `0.0000`)
  - `CONSTRAINT matching_settings_interest_ratings_order CHECK (interest_clear_fit_rating >= interest_partial_fit_rating AND interest_partial_fit_rating >= interest_mismatch_rating)`
- **Practical fit Benefits mode & sub-dimension weights:**
  - `benefits_mode text NOT NULL DEFAULT 'capped_bonus' CHECK (benefits_mode IN ('capped_bonus', 'weighted'))`
  - `benefits_max_bonus numeric(5, 4) NOT NULL DEFAULT 0.1000 CHECK (benefits_max_bonus BETWEEN 0 AND 0.5)`
  - `practical_core_weight numeric(8, 4) NOT NULL DEFAULT 1.0000 CHECK (practical_core_weight BETWEEN 0 AND 1000)`
  - `practical_benefits_weight numeric(8, 4) NOT NULL DEFAULT 0.2500 CHECK (practical_benefits_weight BETWEEN 0 AND 1000)`
- **Unclear hybrid office-access policy:**
  - `unclear_hybrid_office_policy text NOT NULL DEFAULT 'needs_review' CHECK (unclear_hybrid_office_policy IN ('pass', 'needs_review'))`
- **Lifecycle timestamps:**
  - `setup_completed_at timestamptz` (`NULL` until first confirmed setup interview), `created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`, `updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`.

#### `preferences` (unlimited custom criteria per account across the 6 pools)

- `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`
- `account_id integer NOT NULL REFERENCES accounts (id)`
- `pool text NOT NULL CHECK (pool IN ('day_to_day', 'role', 'company_and_team', 'industry', 'core_practical', 'benefits'))`
- `label text COLLATE pg_unicode_fast NOT NULL CHECK (char_length(label) BETWEEN 1 AND 160 AND label = btrim(label))`
- `criterion_key text CHECK (criterion_key IS NULL OR criterion_key COLLATE "C" ~ '^[a-z][a-z0-9_]{0,63}$')` (optional stable key for structured criteria such as `salary`, `work_arrangement`, `location_commute`, `travel`, `working_languages`, `contract_type`, `seniority`; `NULL` for custom preferences and saved benefits)
- `status text NOT NULL DEFAULT 'decided' CHECK (status IN ('decided', 'unsure'))`
- `preference_value numeric(3, 1)` with:
  - `CONSTRAINT preferences_status_value_check CHECK ((status = 'decided' AND preference_value IN (-1.0, -0.5, 0.0, 0.5, 1.0)) OR (status = 'unsure' AND preference_value IS NULL))`
- `multiplier numeric(8, 4) NOT NULL DEFAULT 1.0000 CHECK (multiplier BETWEEN 0 AND 1000)`
- `value_type text NOT NULL DEFAULT 'qualitative' CHECK (value_type IN ('qualitative', 'numeric_range', 'categorical'))`
  - `CONSTRAINT preferences_pool_value_type_check CHECK (pool IN ('core_practical', 'benefits') OR value_type = 'qualitative')`
- **Numeric range fields** (`value_type = 'numeric_range'`):
  - `target_value numeric(14, 4) CHECK (target_value IS NULL OR target_value BETWEEN 0 AND 1000000000)`
  - `zero_score_value numeric(14, 4) CHECK (zero_score_value IS NULL OR zero_score_value BETWEEN 0 AND 1000000000)`
  - `numeric_unit text CHECK (numeric_unit IS NULL OR char_length(btrim(numeric_unit)) BETWEEN 1 AND 40)`
  - `CONSTRAINT preferences_numeric_fields_check`: when `value_type = 'numeric_range'`, `(target_value IS NULL) = (zero_score_value IS NULL)`, `(target_value IS NULL OR target_value <> zero_score_value)`, and active decided preferences (`status = 'decided' AND preference_value <> 0.0`) must have `target_value IS NOT NULL`; when `value_type <> 'numeric_range'`, all three columns must be `NULL`.
- **Categorical ratings field** (`value_type = 'categorical'`):
  - `category_ratings jsonb`
  - `CONSTRAINT preferences_categorical_fields_check`: when `value_type = 'categorical'`, `category_ratings IS NOT NULL AND jsonb_typeof(category_ratings) = 'object' AND octet_length(category_ratings::text) <= 4096`; when `value_type <> 'categorical'`, `category_ratings IS NULL`. API additionally enforces max 32 entries, valid option key format, and finite decimal values in `[0, 1]` with ≤ 4 decimal places.
- **Metadata & indexes:**
  - `notes text CHECK (notes IS NULL OR char_length(btrim(notes)) BETWEEN 1 AND 500)`
  - `sort_order integer NOT NULL DEFAULT 0`
  - `source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'interview', 'posting_followup'))`
  - `created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`, `updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`
  - `UNIQUE (id, account_id)` (prepares for composite owner-scoped FKs from future `assessment_criteria`)
  - `UNIQUE INDEX preferences_account_pool_label_casefold_idx ON preferences (account_id, pool, casefold(label))`
  - `UNIQUE INDEX preferences_account_criterion_key_idx ON preferences (account_id, criterion_key) WHERE criterion_key IS NOT NULL`
  - `INDEX preferences_account_pool_order_idx ON preferences (account_id, pool, sort_order, id)`

#### `matching_interview_drafts` (0..1 per account — no historical transcripts)

- `account_id integer PRIMARY KEY REFERENCES accounts (id)`
- `interview_draft jsonb NOT NULL CHECK (jsonb_typeof(interview_draft) = 'object' AND octet_length(interview_draft::text) <= 65536)`
- `updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`
- **Persistence policy:** Unsaved in-progress interview answers stay strictly in browser memory. Only an explicit **Save & continue later** (`PUT /api/matching/interview-draft`) persists this single row per account. **Confirm & save** (`POST /api/matching/interview/confirm`) deletes it inside the same transaction as committing settings/preferences, and **Discard** (`DELETE /api/matching/interview-draft`) deletes it explicitly. Keeping drafts in a sibling 1:1 table ensures saving a draft never creates or mutates `matching_settings` before the user confirms changes.

### 3. Exact `NUMERIC` vs. JavaScript Arithmetic & Rounding Rules

To eliminate IEEE 754 floating-point boundary bugs (such as `0.1 + 0.2 !== 0.3` or `0.6999999999999999 < 0.7`) without adding runtime npm dependencies:

1. **Storage & API scale:** All stored decimal parameters, multipliers, ratings, and numeric targets/cutoffs use scale 4 (`10^-4`, four decimal places) in PostgreSQL `NUMERIC(p, s)`. The API rejects non-finite numbers (`NaN`, `±Infinity`) and inputs with more than 4 fractional digits with `400 Bad Request`, so stored values always round-trip losslessly without silent truncation.
2. **Reading from `pg`:** Because `node-postgres` returns `NUMERIC` columns as decimal strings, the server parses them with an exact decimal-to-scaled-`BigInt` parser (scale `10_000n`) for validation and scoring, and converts exact 4-decimal values cleanly to JSON numbers for HTTP responses.
3. **Exact `BigInt` rational arithmetic (`server/src/matching-scoring.ts`):**
   - Mild-vs-strong validation compares exact scaled integers (`5n * multMildScaled <= 10n * multStrongScaled`, equivalently `multMildScaled <= 2n * multStrongScaled`), with `maxAllowedMultiplier` computed exactly and clamped to `1000`.
   - Every intermediate score — skills weighted ratio, linear target/zero-score interpolation `clamp((x - z) / (t - z), 0, 1)`, per-pool weighted averages, 4-dimension interests average, and both Practical fit Benefits modes — is computed using exact reduced `BigInt` rationals (`{ num: bigint, den: bigint }`).
   - All qualification threshold checks (`score >= minimum`) use exact cross-multiplication (`score.num * min.den >= min.num * score.den`) on **unrounded** rationals, so display rounding can never flip a pass/fail boundary.
4. **Output rounding:** Final displayed/serialized score bounds (`min`, `max`, and scalar `value` when `min === max`) are rounded from the exact rational to **4 decimal places using half-away-from-zero** (`(num * 20000n + den) / (2n * den)` for scores in `[0, 1]`), e.g. `2/3 -> 0.6667`, `3/4 -> 0.75`, `7/10 -> 0.7`. Each category result also returns its exact boolean `status` (`pass` | `fail` | `uncertain` | `not_applicable`).

### 4. Deterministic Scoring & Qualification Engine Contract (`server/src/matching-scoring.ts`)

Pure, side-effect-free TypeScript functions taking `(settings, preferences, assessmentInput)` and returning structured category scores, ranges, strong-preference mismatch callouts, unseen benefits, review reasons, and final outcome (`'match' | 'needs_review' | 'below_minimums' | 'incomplete'`).

- **Skills scoring:**
  - Essential weight (default `2.0`), bonus weight (default `1.0`); credits for `full` (`1.0`), `partial` (`0.5`), `gap` (`0.0`).
  - Each distinct requirement counted once. An `'unknown'` requirement uses `skillGapCredit` (default `0.0`) at the lower bound and `skillFullCredit` (default `1.0`) at the upper bound.
  - If a complete posting lists no assessable skills (or total possible weight is `0`), skills is marked `unknown` (`[0, 1]`) and emits mandatory review reason `skills_unknown` (triggering **Needs review** even when other categories pass).
- **Interests scoring (4 dimensions):**
  - Each dimension (`day_to_day`, `role`, `company_and_team`, `industry`) with weight `> 0` and ≥1 active decided or unsure preference computes its weighted average using `|preferenceValue| × multiplier` and editable Clear/Partial/Mismatch ratings (default `1.0 / 0.5 / 0.0`; `'unknown'` uses `[mismatchRating, clearFitRating]`).
  - Unsure preferences widen the pool range across their possible weight `[0, 1.0 × multiplier]` and rating `[0, 1]` (yielding `[0, 1]` when a pool has only unsure preferences).
  - Overall Interests is the weighted average of applicable dimensions; if none remain, status is `not_applicable` and the Interests minimum is skipped.
- **Practical fit scoring (`core_practical` + `benefits`):**
  - **Numeric criteria & posted salary ranges:** Single value `x` maps via `clamp01((x - zeroScoreValue) / (targetValue - zeroScoreValue))`, handling both higher-is-better (salary) and lower-is-better (commute, travel). A posted numeric range `[low, high]` scores both ends to produce `[min(r(low), r(high)), max(r(low), r(high))]`, propagating into the practical-fit `[minScore, maxScore]` range so qualification passes if both ends meet the minimum, fails if both fall below, and marks **Needs review** if they straddle it.
  - **Categorical criteria & hybrid office access:** Uses editable `category_ratings`. When `criterionKey === 'work_arrangement'`, the user prefers on-site (`on_site === 1.0 > hybrid`), and a hybrid posting has `dailyOfficeAccess === 'confirmed'`, it earns `1.0`. If `dailyOfficeAccess === 'unclear'`, `'pass'` policy gives `1.0` with an assumption explanation; `'needs_review'` policy ranges `[hybridRating, 1.0]` and emits review reason `unclear_hybrid_office_access`.
  - **Only practical preference is "I'm not sure yet":** `core_practical` becomes `unknown` (`[0, 1]`), marking Practical fit `unknown` (`[0, 1]`) and emitting `practical_fit_unknown` so the posting enters **Needs review** whenever other categories would otherwise qualify.
  - **Benefits mode — `capped_bonus` (default):** If `core_practical` is `not_applicable`, Practical fit stays `not_applicable`. Otherwise `practical = min(1.0, core + benefitsScore × benefitsMaxBonus)` (`benefitsMaxBonus` default `0.10`, range `0.0–0.5`). Unmentioned perks contribute `0` bonus and never become `Unknown` / **Needs review**.
  - **Benefits mode — `weighted` (alternative):** Weighted average of applicable `core_practical` and `benefits` sub-dimensions using `practicalCoreWeight` and `practicalBenefitsWeight`. Unmentioned benefits rate `0.0` unless the posting sets `hintsAtUnstatedBenefits: true` (e.g., *"comprehensive benefits package"*), which marks unmentioned active benefits **Unknown** (`[0, 1]`).
  - **Unseen posted benefits:** Any posted benefit unmatched by saved `benefits` preferences is returned in `unseenBenefits` without inventing preferences. The interactive follow-up prompt (standard scale + **No preference** + **I'm not sure yet**, saving in `benefits` with `source = 'posting_followup'` so equivalent wording is reused on future postings, and re-scoring) is documented in `docs/matching.md` and aligns its rollout with the follow-up prompt flow in `HARNESS.md` §10 (*After the first milestone*).
- **Qualification & review decision tree:**
  1. `postingIsComplete === false` -> `'incomplete'`.
  2. No category has a usable (non-unknown, non-N/A) score -> `'needs_review'`.
  3. All applicable categories are `'pass'` and no mandatory review flag applies -> `'match'`.
  4. Zero definite `'fail'` categories and (≥1 `'uncertain'` category or ≥1 mandatory review flag) -> `'needs_review'` (uncertainty could change qualification).
  5. Exactly 1 `'fail'` category, ≥1 `'pass'` category, and 0 `'uncertain'` categories -> `'needs_review'` (single-category shortfall).
  6. `interests === 'pass'` and `skills === 'fail'` (regardless of `practicalFit`) -> `'needs_review'` (high-interest exception).
  7. Any `'uncertain'` category remains where resolving it to `'pass'` would trigger rule 5 (`failCount === 1 && passCount + uncertainCount >= 1`) or rule 6 (`interests === 'uncertain' && skills === 'fail'`) -> `'needs_review'` (uncertainty could change qualification).
  8. Otherwise -> `'below_minimums'`.
  - Mismatches on strong preferences (`|preferenceValue| === 1.0`) are always surfaced in `strongMismatches` explanations without independently blocking a match.

### 5. Authenticated `/api/matching*` API Contract (`server/src/matching.ts` & `server/src/app-server.ts`)

All routes reuse `http-response.ts`, `http-request.ts`, and `local-session.ts` with identical auth (`401`), CSRF (`403`), JSON (`415`), 64 KiB cap (`413`), and owner-scoped `404` guarantees as `/api/profile*`. Every preference write executes inside `withTransaction`, acquiring `SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE` before validating the per-pool mild-vs-strong rule so concurrent requests cannot race past the invariant.

- **`GET /api/matching`:** Read-only (`200`). Returns `{ settings, preferences, interviewDraft }` using default settings and `interviewDraft: null` for fresh accounts without writing to PostgreSQL.
- **`PUT /api/matching/settings`:** Upserts `matching_settings` (`200` `{ settings }`). Validates all ranges, scale (≤ 4 decimals), and cross-field ordering constraints (`400` on invalid input).
- **`GET /api/matching/preferences`** (`?pool=<pool>` optional; invalid pool -> `400`): Read-only (`200` `{ preferences }`).
- **`POST /api/matching/preferences`:** Creates one preference (`201` + `Location: /api/matching/preferences/:id` + `{ preference }`). Returns `409` with `code: "DUPLICATE_PREFERENCE"` or `code: "WEIGHT_RULE_CONFLICT"` (+ `conflicts[]` with `maxAllowedMultiplier`).
- **`PUT /api/matching/preferences/:id`:** Updates an owner-scoped preference (`200` `{ preference }`, `404` on missing/foreign ID, `409` on duplicate or weight-rule conflict).
- **`DELETE /api/matching/preferences/:id`:** Deletes an owner-scoped preference (`204 No Content`, `404` on missing/foreign ID).
- **`GET /api/matching/interview-draft`:** Read-only (`200` `{ interviewDraft }`).
- **`PUT /api/matching/interview-draft`:** **Save & continue later** — upserts the single account draft (`200` `{ interviewDraft }`) after validating strict draft structure (`version: 1`, `scope`, `currentStep`, bounded depth ≤ 6, no control characters). Leaves `matching_settings` and `preferences` untouched.
- **`DELETE /api/matching/interview-draft`:** **Discard** — idempotent delete (`204 No Content`).
- **`POST /api/matching/interview/confirm`:** **Confirm & save** — atomically merges selected `settings` fields (setting `setup_completed_at` if unset), applies optional preference deletions and upserts, validates the mild-vs-strong rule on the final post-update state of every affected pool (allowing simultaneous strong + mild adjustments), deletes `matching_interview_drafts` for the account, and returns `200` `{ settings, preferences, interviewDraft: null }`.

### 6. Documentation Updates & Out-of-Scope Boundaries

- **Included in the Phase 1A Tier 1 PR:** Update `docs/matching.md` (6 pools, Practical fit Benefits modes, unseen posted benefits rule aligned with `HARNESS.md` §10, and resolved open items for salary ranges and unsure-only practical fit) and `docs/database-schema.md` (migration `006` summary and `matching_interview_drafts` table). Keep `server/Dockerfile` `app` target free of tests/fixtures/fictional data.
- **Out of scope for Phase 1A:** Phase 1B React UI (Guided Setup Interview & Matching Settings), `posting_assessments` / `assessment_criteria` tables, Gemini AI calls, background re-scoring jobs, and interactive unseen-benefit follow-up UI (`HARNESS.md` §10 *After the first milestone*).

## Trade-offs & Failure Modes

- **Separate `matching_interview_drafts` table vs. columns on `matching_settings`:** A sibling 1:1 table preserves `matching_settings` purity and `updated_at` accuracy so saving an interview draft never writes premature active scoring settings before confirmation.
- **Excluding zero-weighted preferences (`multiplier = 0`) from the mild-vs-strong rule:** Matches `docs/matching.md` ("Exclude preferences marked **No preference** or weighted zero") so temporarily muting a strong preference (`multiplier = 0`) does not force every mild preference in that pool to zero.
- **Exact `BigInt` rationals vs. JS floats or an external decimal library:** Zero new runtime dependencies while eliminating floating-point drift on weight-rule checks and minimum-threshold boundaries.
- **Failure modes verified in tests:** PostgreSQL rejection of `NaN`, `±Infinity`, out-of-range values, invalid rating/credit ordering, invalid `status`/`preference_value` pairs, and duplicate case-folded labels per pool (`db/tests/matching.sql`); concurrent mild-vs-strong race protection; exact rational edge cases (`2/3 -> 0.6667`, `3/4 -> 0.75`, `0.7` boundary, salary range straddling, unsure-only practical fit, both Benefits modes, hybrid office-access policies, single-shortfall vs. single-category fail); CSRF (`403`), revoked session (`401`), and cross-account IDOR (`404`).

## Acceptance Criteria

1. `db/migrations/006_matching_settings_and_preferences.sql` applies idempotently and passes `db/tests/matching.sql` in `db/test-postgresql.sh` (verifying all `CHECK` constraints including `NaN`/`±Infinity` rejection, per-pool case-folded uniqueness, and single-draft enforcement).
2. Pure scoring & qualification engine (`server/src/matching-scoring.ts`) passes TDD unit tests covering all 6 pools, mild-vs-strong validation per pool/direction, both recalculation examples, both Benefits modes, posted salary ranges, unsure-only practical fit, hybrid office-access policies, unseen benefits passthrough, and every qualification branch.
3. Authenticated `/api/matching*` routes pass TDD unit and HTTPS integration tests covering default reads, CRUD, `409` duplicate and weight-rule conflicts, single-draft save/discard/confirm lifecycle, atomic interview confirmation, CSRF, session revocation, and cross-account `404` isolation.
4. `docs/matching.md` and `docs/database-schema.md` are updated in the same PR; `server/Dockerfile` `app` target excludes tests and fixtures; `server-typecheck`, `db/test-postgresql.sh` (all modes), and `db/test-compose.sh` pass.
