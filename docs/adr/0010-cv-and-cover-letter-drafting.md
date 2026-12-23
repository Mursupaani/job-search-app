# ADR 0010: CV and Cover-Letter Drafting, Diff, Consistency Checks, and Export

- **Status:** Accepted
- **Date:** 2026-12-23
- **Issue:** [#135](https://github.com/Mursupaani/job-search-app/issues/135)
- **Review tier:** Tier 2 — live sign-off (combined DB + API + UI vertical slice)

## Context

Slice 3 (`ADR 0009`) established the isolated, networkless Typst `v0.15.1` PDF sandbox and app-controlled escaping boundary. Slice 4 adds versioned CV and cover-letter drafts, layout templates, writing styles, explicit AI drafting/diff/consistency-check workflows via the existing `background_jobs` + Gemini gateway, a structured CV editor with semantic diff, a TipTap rich-text cover-letter editor mapped to structured JSON (no raw HTML), plain-text copy, and on-demand PDF preview/download.

## Data Model (Migration `012`)

```mermaid
erDiagram
  accounts ||--o{ document_templates : owns
  job_postings ||--o{ documents : has
  documents ||--o{ document_versions : snapshots
  documents }o--o| document_versions : "current/baseline/last_reviewed"
  document_versions }o--o| document_versions : parent_version
  job_postings ||--o{ background_jobs : "at most 1 active per job_type"

  document_templates {
    int id PK
    int owner_id FK
    text doc_type "cv | cover_letter (UNIQUE per owner)"
    text font_family "allowlisted key"
    numeric font_size_pt "8..24"
    text accent_color_hex "#rrggbb"
    text writing_style "6 presets"
    jsonb layout_options
  }
  documents {
    int id PK
    int owner_id FK
    int posting_id FK "(posting_id, owner_id)"
    text doc_type "cv | cover_letter (UNIQUE per posting)"
    text language "en | fi"
    text writing_style
    int current_version_id FK "nullable SET NULL"
    int baseline_version_id FK "nullable SET NULL"
    int last_reviewed_version_id FK "nullable SET NULL"
    text consistency_status "unchecked|checking|clean|conflicts|failed"
    jsonb consistency_findings
  }
  document_versions {
    int id PK
    int document_id FK "(document_id, owner_id)"
    int version_number "UNIQUE per document"
    text source "base_profile|ai_draft|user_edit|starting_point_copy"
    jsonb content_json "CvDocumentData | CoverLetterDocumentData wording"
    jsonb layout_json
    jsonb contact_snapshot_json
    text typst_source "1..524288 chars"
    text change_summary
    int parent_version_id FK "nullable SET NULL"
  }
```

## Request & Drafting Flow

```mermaid
sequenceDiagram
  participant UI as Browser (#postings Drafts Panel)
  participant API as Node API (session + CSRF)
  participant DB as PostgreSQL
  participant Worker as BackgroundWorker
  participant GW as ai-gateway + Gemini
  participant Sbx as document-sandbox (/render/pdf)

  UI->>API: POST /api/postings/:id/documents/generate (cv|cover_letter|both)
  API->>DB: Verify ownership, needs_review opt-in, EN/FI language + queue job(s)
  Worker->>GW: Redacted confirmed facts + posting + optional starting draft (no contact PII)
  GW-->>Worker: Validated JSON draft -> new document_version + generated .typ
  Worker->>DB: Chain cover_letter_draft (if both) -> consistency_check
  UI->>API: POST /api/documents/:id/versions (structured CV or TipTap AST edit)
  API->>DB: Save version + .typ; queue consistency_check only if wording changed
  UI->>API: GET /api/documents/:id/versions/:versionId/pdf(?download=1)
  API->>Sbx: POST /render/pdf (saved .typ)
  Sbx-->>API: application/pdf (%PDF-)
  API-->>UI: inline preview / attachment download (Cache-Control: no-store)
```

## Key Decisions

1. **TipTap (ProseMirror) over structured AST:** Cover letters use TipTap (`@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-link`) mapped 1:1 to `CoverLetterBlock[]` JSON. Styling uses CSS classes (`style-src 'self'`, no `'unsafe-inline'`); raw HTML is never stored or injected.
2. **Reuse `background_jobs` + worker:** Extend `job_type` with `cv_draft`, `cover_letter_draft`, and `consistency_check`, inheriting PII redaction, **Preview → Send → Confirm**, budget queuing, and crash recovery. `cv_draft` chains `cover_letter_draft` (when generating both) and `consistency_check` on completion.
3. **Structured CV editor + semantic diff:** CV drafts remain structured `CvDocumentData` JSON edited through typed form controls with field/bullet semantic diff against `baseline_version_id` (or `last_reviewed_version_id` after approval). App-controlled Typst escaping remains intact.
4. **Templates, styles & reuse:** Include `document_templates` (font/size/accent/writing style), **Set as default template** (confirmed replacement), and **Use as starting point** (copying a saved document across the owner's postings). `webCsp` adds `frame-src 'self' blob:;` for in-app PDF preview iframes.
