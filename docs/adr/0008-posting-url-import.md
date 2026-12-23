# ADR 0008: Job Posting URL Import and SSRF-Safe Outbound Fetching

- **Status:** Accepted
- **Date:** 2026-12-23
- **PR A Issue:** [#129](https://github.com/Mursupaani/job-search-app/issues/129)
- **Delivery Split:** PR A (**Tier 1** — SSRF-safe HTTPS fetcher gate) -> PR B (**Tier 2** — `node-html-parser` JSON-LD/HTML extraction, API route, and UI prefill)

## Context

`HARNESS.md` previously restricted the prototype to pasted posting text. Adding an optional user-initiated "paste a job posting link" prefill improves convenience for Finnish boards (e.g., Duunitori, Jobly) and direct employer career pages while keeping manual paste as a first-class fallback. Outbound URL fetching introduces a **Tier 1** Server-Side Request Forgery (SSRF) boundary and is isolated into its own gate PR before any parser, route, or UI changes.

## Database Schema

No migration is required. Imported values reuse the existing `job_postings` columns (`source_url`, `original_text`, `company_name`, `position_title`) when the user reviews the prefilled form and submits via `POST /api/postings`.

## Request & SSRF-Boundary Flow

```mermaid
sequenceDiagram
  participant UI as Browser (#postings New Posting form)
  participant API as POST /api/postings/import-url (session + CSRF)
  participant Fetch as safe-url-fetch.ts (Tier 1 SSRF gate)
  participant Parse as posting-url-import.ts (node-html-parser, PR B)
  participant Host as Remote Employer / Job Board (HTTPS:443)

  UI->>API: { url }
  API->>Fetch: Validate URL (HTTPS, port 443, no creds, not on denylist)
  alt Denylisted (e.g. linkedin.com) or invalid URL
    Fetch-->>UI: 422 { code: "unsupported_host" | "invalid_url", fallbackHint }
  else Allowed public host
    loop Up to 3 redirects (full revalidation per hop)
      Fetch->>Host: node:https with connect-time DNS lookup & IP pinning
    end
    Host-->>Fetch: HTML stream (<= 5 MB, <= 10s total, text/html|xhtml only)
    Fetch-->>Parse: Raw HTML (never logged)
    Parse->>Parse: 1) Schema.org JobPosting JSON-LD -> 2) Readable HTML fallback
    Parse-->>UI: 200 { sourceUrl, companyName, positionTitle, originalText, method, partialWarning }
    Note over UI: Prefills New Posting form; user reviews/edits or pastes text before Save & assess
  end
```

## Key Decisions

1. **SSRF & DNS-Rebinding Defense (PR A, Tier 1, zero extra npm deps):** Built on Node core `node:https`, `node:dns`, `node:net`, and `node:zlib`. Enforces `https:` only, default port `443`, no URL credentials, and an explicit login-wall/ToS denylist (`linkedin.com`, `*.linkedin.com`, `lnkd.in`) checked before any DNS lookup. A custom connect-time `lookup` callback resolves all addresses, rejects any response containing a restricted IPv4 or IPv6 range (loopback, RFC 1918 private, link-local/cloud metadata `169.254.0.0/16` & `fe80::/10`, CGNAT `100.64.0.0/10`, ULA `fc00::/7`, unspecified, multicast, reserved, documentation, and restricted embedded IPv4 in `::ffff:0:0/96`), and pins validated address(es) directly to the socket. Follows up to 3 `301/302/303/307/308` redirects with full URL, denylist, and connect-time IP revalidation on every hop. Enforces a 10 s total timeout, 5 MiB response cap (checked on `Content-Length`, streamed bytes, and decompressed `gzip`/`deflate`/`br` output), and `text/html` or `application/xhtml+xml` content-type validation.
2. **Untrusted Content & Logging Boundary:** Raw HTML and fetched page text are never logged, including on errors. Extracted text enters the exact same untrusted-source boundary and redaction pipeline as pasted postings. The fetcher never sends cookies, user credentials, or job-site logins.
3. **Structured-First Extraction (PR B, Tier 2, `node-html-parser`):** Parse `<script type="application/ld+json">` for Schema.org `JobPosting` (`@graph`, arrays, `@type`) first—extracting `title`, `hiringOrganization.name`, `description`, and key metadata lines—before falling back to readable HTML (`main`/`article`/`[role="main"]` stripped of scripts, styles, and navigation chrome). Detect likely login walls, bot challenges, or empty JS-only shells and return a clear `422` fallback prompt (or `partialWarning` for short content). `node-html-parser` is used in place of `cheerio` because `cheerio@1.2.0` carries transitive `npm audit` advisories (`parse5`, `domutils`, `css-what`).
4. **Prefill-First UX:** `POST /api/postings/import-url` (session + CSRF protected) performs no database writes. It returns extracted fields to prefill the New Posting form so the user can review, paste missing text, or save partial content into the existing **Incomplete** workflow.
