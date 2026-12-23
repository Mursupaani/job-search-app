# ADR 0011: Application Tracking, Companies, and Replies

- **Status:** Accepted
- **Date:** 2026-12-23
- **Issue:** [#137](https://github.com/Mursupaani/job-search-app/issues/137)
- **Review tier:** Tier 2 — live sign-off (combined DB + API + UI vertical slice)

## Context

Slice 4 (`ADR 0010`) added versioned CV and cover-letter drafts, templates, diffing, consistency checks, and Typst PDF export. Slice 5 completes Milestone 1 by recording submitted applications with immutable references to the exact CV and cover-letter versions used, tracking employer replies in a timeline, and organizing postings and applications under per-account company pages with on-demand AI summaries.

## Data Model (Migration `013`)

```mermaid
erDiagram
  accounts ||--o{ companies : owns
  companies ||--o{ job_postings : "optional company_id (SET NULL)"
  companies ||--o{ applications : "optional company_id (SET NULL)"
  job_postings ||--o| applications : "1 application per posting"
  applications ||--o{ application_replies : timeline
  applications }o--o| document_versions : "submitted_cv_version_id (RESTRICT)"
  applications }o--o| document_versions : "submitted_cover_letter_version_id (RESTRICT)"
  companies ||--o{ background_jobs : "at most 1 active company_summary"

  companies {
    int id PK
    int owner_id FK
    text name "UNIQUE casefold per owner"
    text summary
    jsonb summary_sources
    timestamptz summary_generated_at
    text summary_status "none|ready|needs_more_info"
    text extra_notes
  }
  applications {
    int id PK
    int owner_id FK
    int posting_id FK "(posting_id, owner_id)"
    int company_id FK "nullable SET NULL"
    timestamptz applied_at
    text company_name "snapshot"
    text position_title "snapshot"
    text posting_summary "snapshot"
    int submitted_cv_version_id FK "nullable RESTRICT"
    int submitted_cover_letter_version_id FK "nullable RESTRICT"
    timestamptz cv_deleted_at "exclusive with submitted_cv_version_id"
    timestamptz cover_letter_deleted_at "exclusive with submitted_cover_letter_version_id"
    bool cv_photo_updated_after_submission
  }
  application_replies {
    int id PK
    int application_id FK "(application_id, owner_id)"
    timestamptz received_at
    text content
  }
```

## Request & Flow

```mermaid
sequenceDiagram
  participant UI as Browser (#postings / #applications / #companies)
  participant API as Node API (session + CSRF)
  participant DB as PostgreSQL
  participant Worker as BackgroundWorker
  participant GW as ai-gateway + Gemini

  UI->>API: POST /api/postings/:id/mark-applied (versions + snapshot)
  API->>DB: Verify owner/posting/docType, upsert applications, freeze scores, cancel jobs
  UI->>API: DELETE /api/documents/:id (working draft)
  API->>DB: If submitted version exists: keep row + submitted version, delete only unreferenced drafts
  UI->>API: DELETE /api/applications/:id/submitted-documents/:docType { confirm: true }
  API->>DB: Clear FK, set *_deleted_at, delete orphan version/document
  UI->>API: POST /api/companies/:sourceId/merge { targetCompanyId }
  API->>DB: Lock both (id ASC), relink postings/applications, cancel source jobs, delete source
  UI->>API: POST /api/companies/:id/generate-summary { extraNotes? }
  API->>DB: Enqueue company_summary job
  Worker->>GW: Redacted posting excerpts + extraNotes (no user PII)
  GW-->>Worker: { status: ready|needs_more_info, summary, reason }
```

## Key Decisions

1. **Safe working-draft deletion & `ON DELETE RESTRICT`:** Submitted document version FKs on `applications` use `ON DELETE RESTRICT`. `DELETE /api/documents/:id` preserves submitted versions and keeps the parent `documents` row when referenced by an application (clearing working-draft pointers and deleting only unreferenced versions). Explicit submitted-version deletion requires `{ confirm: true }`, sets `cv_deleted_at` / `cover_letter_deleted_at`, and keeps the application record.
2. **Company auto-link, close-match prompt, and transactional merge:** Postings auto-link to exact case-folded (`pg_unicode_fast`) company matches on save and assessment, and surface close-match suggestions so the user can merge/link with an existing company or keep the new name. Manual relinking and transactional merge (`ORDER BY id ASC` locking) keep postings and applications consistent.
3. **Async `company_summary` via `background_jobs` + `ai-gateway`:** Reuses PII redaction, **Preview → Send → Confirm**, and budget queuing. Uses only linked posting texts and user-provided `extra_notes`; returns `needs_more_info` when sources cannot support a summary.
4. **Top-level `#applications` and `#companies` workspaces:** Both appear in the main navigation with master-detail views (`#applications/:id`, `#companies/:id`), a **Log reply** chronological timeline, and a **Mark as applied** form on `#postings`.
