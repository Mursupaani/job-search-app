# ADR 0007: Posting Assessments, Auto-Rescoring, Results Views, and CV Import (Paste + PDF)

- **Status:** Accepted
- **Date:** 2026-12-23
- **PR A Issue:** [#123](https://github.com/Mursupaani/job-search-app/issues/123)
- **Delivery Split:** PR A (**Tier 1** — Gemini `responseJsonSchema`) -> PR B (**Tier 1** — PDF upload & networkless sandbox) -> PR C (**Tier 2** — Slice 2 vertical slice)

## Context

Slice 1 (`ADR 0006`) established the encrypted Gemini Paid Tier gateway, PII redaction, restart-safe **Preview -> Send -> Confirm**, and atomic monthly caps. Slice 2 adds job-posting assessments, deterministic scoring (`matching-scoring.ts`), results views, automatic local recalculation, opt-in background reassessment, and CV import from pasted text or uploaded PDF files (up to 20 MB, extracted via a two-layer layout-aware pipeline in a networkless sandbox reusable for Slice 3 Typst rendering).

## Data Model (Migrations `009` + `010`)

```mermaid
erDiagram
  accounts ||--o{ uploaded_files : owns
  accounts ||--o{ job_postings : owns
  accounts ||--o{ background_jobs : owns
  job_postings ||--o| posting_assessments : has
  posting_assessments ||--o{ assessment_criteria : contains
  preferences ||--o{ assessment_criteria : "optional owner-scoped FK"
  job_postings ||--o{ background_jobs : "at most 1 active"
  ai_requests ||--o{ background_jobs : "current attempt (SET NULL)"

  uploaded_files {
    int id PK
    int owner_id FK
    text purpose "cv_pdf"
    text original_filename
    int byte_size "1..20971520 (20 MB)"
    bytea sha256
    bytea ciphertext "AES-256-GCM + iv + tag"
  }
  job_postings {
    int id PK
    int owner_id FK
    timestamptz applied_at "nullable; freezes score"
    boolean is_complete_override "full-posting flag"
    text summary "extracted metadata + dates + benefits jsonb"
    date application_deadline_date "date-only preserved"
    jsonb user_confirmed_details "manual unknown overrides"
  }
  posting_assessments {
    int posting_id PK,FK "(posting_id, owner_id)"
    int owner_id
    text outcome "match|needs_review|below_minimums|incomplete"
    numeric scores "skills/interests/practical min/max/val + status"
    jsonb score_breakdown "dims, mismatches, unseen benefits"
    text review_summary
    bytea evidence_fingerprint "SHA-256 of inputs"
    boolean is_stale
    timestamptz assessed_at
    timestamptz recalculated_at
  }
  assessment_criteria {
    int id PK
    int posting_id FK "(posting_id, owner_id)"
    text criterion_type "skill | preference"
    int preference_id FK "nullable, SET NULL"
    text rating_fields "match/fit/numeric_low_high/unit/option"
    text posting_evidence
    text profile_evidence
  }
  background_jobs {
    int id PK
    int owner_id FK
    text job_type "posting_assessment | cv_extract"
    int posting_id FK "nullable composite FK"
    text status "queued..succeeded|unconfirmed|cancelled"
    uuid ai_request_attempt_id FK "nullable, SET NULL"
    bytea evidence_fingerprint
    timestamptz run_after "debounce timestamp"
    timestamptz lease_expires_at
  }
```

## Request, Sandbox, Worker & Auto-Rescoring Flow

```mermaid
sequenceDiagram
  participant UI as Browser (#postings / #profile)
  participant API as Node API (session + CSRF)
  participant SBX as document-sandbox (internal-only)
  participant DB as PostgreSQL
  participant Worker as In-Process DB Worker
  participant GW as ai-gateway + Gemini (responseJsonSchema)
  participant Score as matching-scoring.ts

  opt PDF CV Import (<= 20 MB, Layer 1 on server)
    UI->>API: POST /api/profile/cv-files (application/pdf)
    API->>DB: Verify %PDF- header + store AES-256-GCM bytea in uploaded_files
    API->>SBX: Layout-aware extract (pdfjs-dist/unpdf, enableScripting:false, x-column split, y-lines, NFC + ligatures)
    SBX-->>API: Reading-order text (or scanned/near-empty rejection -> Paste CV text fallback)
  end
  UI->>API: POST /api/postings (or repair / mark-complete / cv-extract)
  API->>DB: TX: save record + queued background_jobs
  Worker->>DB: Claim due job (FOR UPDATE SKIP LOCKED, run_after <= now)
  Worker->>GW: createAiRequest (redaction + responseJsonSchema)
  alt needs_clean_excerpt or awaiting_preview
    UI->>API: POST /api/jobs/:id/{resolve-spans,send,confirm,cancel}
    API->>GW: Verify spans / hash+nonce -> status=confirmed
  end
  Worker->>GW: claimAndDispatchById (caps, store:false, 0 retries)
  GW-->>Worker: Validated JSON response + usage reconciled
  Worker->>Score: scorePosting(settings, preferences, criteria)
  Worker->>DB: Re-check owner + applied_at IS NULL + fingerprint -> UPSERT assessment (or unconfirmed CV rows)
  Note over API,Score: Settings/weights/targets/detail edits -> instant local re-score (0 AI calls)
  Note over API,Worker: Profile/new-pref edits -> mark stale (default) OR 15s debounced queue if AI toggle ON
```

## Key Decisions

1. **Three-PR Delivery (Strict Tier 1 Gate Isolation):**
   - **PR A (Tier 1 — Gemini structured JSON):** Add optional `responseMimeType: "application/json"` + `responseJsonSchema` to `server/src/gemini-client.ts` (`generationConfig`, keeping `store: false`, `x-goog-api-key` header, 0 retries) and thread through `server/src/ai-gateway.ts` (bound into encrypted staged envelopes and `payload_hash`). Guard `server/src/ai-routes.ts` so `resolve-spans`/`confirm` auto-dispatch only `gateway_test`.
   - **PR B (Tier 1 — Two-Layer PDF Upload & Networkless Sandbox):** Add `uploaded_files` (AES-256-GCM encrypted `bytea` with HKDF subkey and `(file_id, owner_id, purpose)` AAD, **20 MB** cap, retained until user deletes it; update `HARNESS.md` §6 from 10 MB to 20 MB). Run **Layer 1** in a dedicated `internal: true`-only `document-sandbox` Compose service (zero internet, zero DB/API secrets, `read_only: true`, `cap_drop: [ALL]`, reusable for Slice 3 Typst): `pdfjs-dist`/`unpdf` with `enableScripting: false`, `useSystemFonts: false`, strict page/text/memory/timeout limits, `y`-line grouping and `x`-gap column splitting to keep multi-column CVs top-to-bottom without interleaving, Unicode `NFC` + ligature (`fi`/`fl`, Finnish `ä`/`ö`/`å`) normalization, and near-empty scanned-PDF detection rejecting cleanly with **Paste CV text** fallback guidance. Original PDF bytes and PII never leave the server.
   - **PR C (Tier 2 — Slice 2 Vertical Slice):** Migration for `posting_assessments`, `assessment_criteria`, `background_jobs`, `job_postings` metadata/`applied_at`, and `account_ai_settings.auto_reassess_on_profile_change`; in-process worker; auto-rescoring; **Layer 2** paste + PDF `cv_extract`; results views; fixed CI fixtures; plus the minor `server/tests/fictional-account.ts` `casefold()`/rollback-test polish from PR #120.
2. **In-Process PostgreSQL Worker & Crash Recovery:** Polling/wakeable worker in `server/src/app-server.ts` (`FOR UPDATE SKIP LOCKED` + leases, graceful shutdown). Startup recovers stale `dispatching` `ai_requests` -> `unconfirmed` and reconciles interrupted `background_jobs` without auto-retrying ambiguous calls. Partial unique index allows at most 1 active `posting_assessment` job per posting.
3. **Instant Local Recalculation vs. Opt-In Auto-Reassessment:** `account_ai_settings.auto_reassess_on_profile_change` defaults to `false` (configurable in `#ai`). Settings/weights/targets/ratings/deletions/confirmed-detail edits always recalculate unapplied postings locally via `matching-scoring.ts` (zero AI calls). Confirmed profile fact/skill edits or new/renamed preferences mark unapplied assessments stale (`is_stale = true` + **"Reassess stale (N)"** button) when OFF, or coalesce 1 queued job per unapplied posting with a 15-second `run_after` debounce when ON.
4. **Applied Score Freeze (Pre-Slice 5):** Nullable `job_postings.applied_at` + `POST /api/postings/:id/mark-applied` freezes `posting_assessments`, cancels pending jobs/requests, and blocks in-flight updates. Slice 5 expands into the full `applications` table.
5. **Layer 2 CV Extraction & Results Views:** Both pasted CV text and Layer 1 layout-preserved PDF text flow through `ai-gateway.ts` PII redaction + span stepper + **Preview -> Send -> Confirm** + `responseJsonSchema`, reconnecting displaced dates/titles/bullets/skills into `career_facts`/`skills` persisted directly with `source = 'cv_extract'`, `confirmed = false`, and `extraction_note` flagging unclear or styling-lost details (e.g., visual skill bars, ambiguous dates), with case-folded skill dedup and `career_fact_skills` links so nothing enters matching until confirmed. `#postings` adds **Matches / Needs review / Incomplete / Below minimums / All** views, separate score cards + criterion evidence, extracted metadata & benefits, incomplete-posting repair, missing-detail confirmation, **Mark as applied**, and inline **Preview -> Send -> Confirm / Retry** controls via `/api/jobs/:id/*`.
6. **PDF & Extraction Verification Fixtures:** Automated tests include fictional PDF fixtures verifying (a) a two-column CV with right-aligned dates and Finnish `ä`/`ö`/`å` extracted without column interleaving, (b) a scanned/empty-text PDF cleanly rejected with **Paste CV text** fallback guidance, and (c) end-to-end `cv_extract` verifying PII redaction, `confirmed = false`, and `extraction_note`.
