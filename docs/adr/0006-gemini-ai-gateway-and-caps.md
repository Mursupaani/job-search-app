# ADR 0006: Gemini AI Gateway, Redaction, Preview/Confirm, and Spending Caps

- **Status:** Accepted
- **Date:** 2026-12-19
- **Issue:** [#115](https://github.com/Mursupaani/job-search-app/issues/115)
- **Review Tier:** Tier 1 — deep review (live Paid Tier Gemini dispatch, encryption/secrets, PII redaction, restart-safe confirmation, atomic caps, admin authorization)

## Context

Before wiring live AI posting assessments (Slice 2) or document drafting (Slice 4), we need the security, privacy, and cost-control boundary for Google Gemini Paid Tier calls (`HARNESS.md` §8) plus role-gated admin AI controls.

## Data Model (`db/migrations/008_ai_gateway_and_limits.sql`)

```mermaid
erDiagram
  accounts ||--o| account_ai_settings : has
  accounts ||--o{ ai_requests : owns
  model_prices ||--o{ ai_requests : snapshots
  exchange_rates ||--o{ ai_requests : converts
  app_ai_settings {
    smallint id PK "singleton = 1"
    bytea gemini_api_key_ciphertext "AES-256-GCM"
    bytea gemini_api_key_iv
    bytea gemini_api_key_tag
    numeric monthly_spending_cap_amount "nullable, finite"
    text monthly_spending_cap_currency "USD | EUR"
  }
  accounts {
    int id PK
    text role "admin | member"
  }
  account_ai_settings {
    int account_id PK,FK
    text assessment_model
    text drafting_model
    boolean preview_before_send
    bigint monthly_token_limit "nullable"
    numeric monthly_spending_cap_amount "nullable"
    text monthly_spending_cap_currency "USD | EUR"
  }
  model_prices {
    text model_id PK
    numeric input_usd_per_million
    numeric cached_input_usd_per_million
    numeric output_usd_per_million "incl. thinking"
    timestamptz verified_at
  }
  exchange_rates {
    date rate_date PK
    numeric usd_per_eur "ECB EXR D.USD.EUR.SP00.A"
    timestamptz fetched_at
  }
  ai_requests {
    uuid attempt_id PK
    int account_id FK
    text task_type
    text model_id
    text billing_month "YYYY-MM Europe/Helsinki"
    text status "needs_clean_excerpt..succeeded|unconfirmed"
    bytea payload_hash "SHA-256 of canonical redacted JSON"
    bytea confirmed_hash "must match payload_hash"
    bytea staged_payload_ciphertext "ephemeral; NULL after dispatch/cancel"
    bigint reserved_tokens
    numeric reserved_usd
    numeric reserved_eur
    int prompt_tokens
    int cached_input_tokens
    int output_tokens
    int thinking_tokens
    numeric estimated_cost_usd
    numeric estimated_cost_eur
    boolean pricing_missing
    timestamptz expires_at "30-day metadata retention"
  }
  deleted_account_spending {
    text billing_month PK
    numeric confirmed_usd
    numeric confirmed_eur
    boolean has_unpriced_requests
  }
  deleted_account_reservations {
    uuid attempt_id PK "no account_id or prompt"
    text billing_month
    numeric reserved_usd
    numeric reserved_eur
    boolean reconciled
  }
```

## Request, Redaction, Preview/Confirm & Dispatch Flow

```mermaid
sequenceDiagram
  participant UI as Browser (#ai / #admin)
  participant API as Node API (session + CSRF)
  participant Redact as Redactor + Span Stepper
  participant DB as PostgreSQL
  participant Worker as Single-Claim Dispatcher
  participant Gemini as Gemini REST v1beta

  UI->>API: POST /api/ai/requests (task payload)
  API->>Redact: Allowlist fields + strip known PII/org + detect uncertainSpans[]
  alt uncertainSpans non-empty
    API->>DB: Insert ai_requests (status=needs_clean_excerpt, encrypted stage)
    API-->>UI: 200 uncertainSpans[] (one-at-a-time Edit / Remove / Keep as safe)
    UI->>API: POST /api/ai/requests/:id/resolve-spans
    API->>Redact: Re-run scrubber honoring exact keep-safe spans
  end
  alt preview_before_send = true
    API->>DB: Save encrypted redacted payload + payload_hash (status=awaiting_preview)
    API-->>UI: Exact redacted preview (Send / Cancel)
    UI->>API: POST /api/ai/requests/:id/send (mints short-lived confirm_nonce)
    API-->>UI: Confirm step with preview still visible
    UI->>API: POST /api/ai/requests/:id/confirm (attempt_id + payload_hash + nonce)
    API->>DB: Verify hash & nonce -> status=confirmed, confirmed_hash=payload_hash
  else preview_before_send = false
    API->>DB: status=confirmed (after redaction passes)
  end
  Worker->>DB: BEGIN + lock shared/account month + check caps & reserve + UPDATE status=dispatching RETURNING (FOR UPDATE SKIP LOCKED)
  Worker->>Gemini: POST /v1beta/models/{model}:generateContent (x-goog-api-key, store:false, 0 retries)
  alt 200 OK with usageMetadata
    Worker->>DB: Reconcile tokens & cost, wipe staged payload, status=succeeded
  else Retryable before processing confirmed
    Worker->>DB: Release reservation, status=failed_retryable
  else Ambiguous / timeout / restart mid-dispatch
    Worker->>DB: Keep reservation, wipe staged payload, status=unconfirmed ("Couldn't confirm completion")
  end
```

## Key Decisions

1. **Native Node 26 `fetch` Gemini Client (`server/src/gemini-client.ts`):** Zero new runtime npm dependencies (keeps `pg` only). Sends `x-goog-api-key` in request headers (never URLs), top-level `"store": false` on `:generateContent`, explicit `AbortSignal.timeout()`, and strictly **0 automatic retries**. Injectable transport enables deterministic CI fixtures.
2. **Encrypted Shared Key, `.env` Bootstrap & Admin Role:** Add `accounts.role` (`'admin' | 'member'`; `GET /auth/session` returns `{ authenticated, role }`; server enforces `403` on `/api/admin/*` for non-admins). Encrypt the Gemini API key in `app_ai_settings` with AES-256-GCM (NIST SP 800-38D, random 96-bit IV, AAD, subkey derived via HKDF-SHA256 from `AI_KEY_ENCRYPTION_KEY` env var). On startup, if `app_ai_settings` has no key and `GEMINI_API_KEY` is set in env, encrypt and store it once. Admins can rotate/clear the key in `#admin`. Update `compose.yaml` and `.env.example` with `AI_KEY_ENCRYPTION_KEY` and optional `GEMINI_API_KEY`.
3. **Structured Redaction & One-at-a-Time Uncertain-Span Resolver:** Allowlist structured fields (never send `profiles` PII, `profile_links`, photos, or `career_facts.organization`; send `organization_description` instead) and auto-strip exact matches (name, email, phone, saved links, saved employer/project names). Return `uncertainSpans[]` (kind, offsets, snippet, reason, suggestion) for fuzzy/partial name or org matches, address/postal lines, unknown `@`/domains, and long digit strings; fail closed into `needs_clean_excerpt`. UI walks spans one at a time (**Edit / replace**, **Remove**, **Keep as safe**), then re-runs the server redactor before preview/dispatch.
4. **Restart-Safe `Send` -> `Confirm` & Single-Worker Claim:** Store AES-256-GCM encrypted redacted payload + SHA-256 `payload_hash` on `ai_requests` while pending. **Send** mints a short-lived nonce bound to `(attempt_id, payload_hash)`; **Confirm** verifies both and locks `confirmed_hash = payload_hash`. Content changes invalidate confirmation and return to preview. A single worker atomically claims confirmed rows (`FOR UPDATE SKIP LOCKED` / conditional `UPDATE` checking ownership, `confirmed_hash = payload_hash`, pricing, FX, and limits in one transaction) and wipes the staged ciphertext immediately upon dispatch/cancel/expiry so 30-day metadata logs never hold prompts or replies.
5. **Atomic Monthly Caps (`Europe/Helsinki`) & Deleted Accounts:** Attribute requests to start month (`YYYY-MM` in `Europe/Helsinki`), serialize check+reserve per month via `pg_advisory_xact_lock` + account lock in one `BEGIN ... COMMIT` transaction, and count active reservations + `unconfirmed` attempts + `deleted_account_spending` + `deleted_account_reservations`. Mid-month caps enforce immediately against recorded spend and flag earlier unpriced requests in that month in the UI. Queue blocked jobs (`queued_budget`, `queued_pricing`, `queued_fx`) and recheck on release/reset/limit raise; warn at 90% token usage.
6. **Models, Pricing, ECB FX & 30-Day Metadata Logs:** List models via `GET /v1beta/models` (filtered to supported generative models). Admin-editable `model_prices` snapshot rates at request start; missing prices disable enabling caps and pause capped requests. Cache daily ECB `EXR/D.USD.EUR.SP00.A` USD/EUR rate in `exchange_rates` (fallback to latest on weekends/outages; pause EUR-capped requests as "Waiting for an exchange rate" until first fetch). Automatically prune `ai_requests` rows past 30 days (`expires_at`).
7. **UI Surfaces (`#ai` & Admin-Only `#admin`):**
   - **AI Settings (`#ai`, sidebar footer):** assessment & drafting model pickers (showing price verification timestamps & ECB rate date), preview-before-send toggle, personal monthly token limit + 90% warning + optional USD/EUR spending cap, current month usage/reservations/unconfirmed attempts, plus a bounded **Test gateway** (`maxOutputTokens <= 64`) flow exercising the full uncertain-span stepper, **Preview -> Send -> Confirm**, restart persistence, `store: false`, and live usage accounting.
   - **Admin (`#admin`, top-level sidebar item for admins only):** encrypted Gemini key status/rotation/clear, `model_prices` editor, app-wide monthly USD/EUR spending cap, per-account monthly usage & estimated cost breakdown (for settlement), ECB rate status + manual refresh, and headroom for future account administration.

## Verification Plan (for Implementation)
- `bash db/test-postgresql.sh` (new SQL constraint, isolation, and atomic reservation tests for `008_ai_gateway_and_limits.sql`).
- TDD Node unit & HTTPS integration tests: AES-256-GCM encryption/HKDF, redactor + uncertain-span re-verification, restart-safe `Send -> Confirm` hash/nonce binding, 2-worker single-dispatch race test, atomic cap concurrency & `Europe/Helsinki` rollover, deleted-account spend/reservation carryover, `store: false` + 0-retry transport assertions, 30-day metadata log pruning & zero-prompt leak checks, admin `403` enforcement, and ECB parser/fallback.
- `bash db/test-compose.sh` (verifying runtime-image isolation and Compose startup with `AI_KEY_ENCRYPTION_KEY`).
- Live local walkthrough with fictional data exercising `#admin` + `#ai` Test gateway (`Preview -> Send -> Confirm`, restart before confirm, live token/cost reconciliation).
