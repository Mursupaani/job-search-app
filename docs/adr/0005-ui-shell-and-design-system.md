# ADR 0005: UI Shell, Semantic Design System, and Guided Interview Flow

- **Status:** Accepted
- **Date:** 2026-12-19
- **Issue:** [#109](https://github.com/Mursupaani/job-search-app/issues/109)
- **Review Tier:** Tier 2 — live sign-off (frontend UI, build config, and unit tests; zero server, DB, or CSP changes)

## Context

The prototype frontend (`web/src/`) used a single centered card (`960px` max width), flat light-only GitHub-style CSS, stacked inline forms, and multi-question interview steps. Before implementing future milestone Slices 1–5 (AI settings, assessments/results views, drafting/PDF preview, applications, and companies), the UI needs a calm, modern design system and scalable shell architecture without weakening strict CSP or runtime-image isolation.

## Shell, Navigation & Slices 1–5 Headroom

```mermaid
flowchart LR
  subgraph Shell["AppShell (Full-bleed canvas, workspace max-w 1280px)"]
    subgraph Sidebar["Collapsible Left Sidebar (mobile drawer)"]
      W1["Workspace<br/>• Saved postings (#postings)<br/>• Applications (Slice 5)<br/>• Companies (Slice 5)"]
      W2["Profile & Matching<br/>• Career profile (#profile/*)<br/>• Matching (#matching/*)"]
      W3["Footer<br/>• AI & Templates (Slice 1/4)<br/>• Light / Dark toggle<br/>• Sign out"]
    end
    subgraph Main["Active Workspace"]
      P["Saved postings<br/>Search · + Add Drawer · Split list + collapsible detail"]
      C["Career profile (4 tabs)<br/>Details · Career facts · Skills · Links"]
      M["Matching (3 tabs)<br/>Guided interview · Preferences · Scoring settings"]
    end
  end
  W1 --> P
  W2 --> C
  W2 --> M
```

## Guided Interview — 1 Question at a Time & Exact Draft Resume

```mermaid
flowchart LR
  L["Launcher<br/>(Full / Skills / Interests / Practical)"] --> Q["getInterviewQuestions(scope, answers)<br/>Dynamic single-question sequence"]
  Q --> C["Single Question Card<br/>Progress bar + Sticky Prev / Next / Save"]
  C -- "Save & continue later" --> API["PUT /api/matching/interview-draft<br/>currentStep + answers.currentQuestionId"]
  API -- "Resume draft" --> R["fromInterviewDraftPayload()<br/>Exact question (legacy fallback → step 0)"]
  C -- "Final question" --> Rev["Review Diff Table<br/>Select all/none · Inline edits · 409 helper"]
  Rev -- "Confirm & save" --> OK["POST /api/matching/interview/confirm"]
```

## Key Decisions

1. **Tailwind CSS v4 `@theme` Tokens & Shared Primitives:** Use `tailwindcss@^4.3.5`, `@tailwindcss/vite@^4.3.5` (Vite 8 compatible), and `lucide-react`. All surfaces, ink, borders, radii, and status accents map through semantic CSS variables (`.dark` variant via `@custom-variant dark`) consumed by shared primitives in `web/src/components/ui/` (`Button`, `Badge`, `Drawer`, `Tabs`, `AlertBanner`, `EmptyState`, `TogglePill`, `Field`).
2. **Strict CSP Compatibility (Zero Server Changes):** `server/src/web-assets.ts` enforces `default-src 'none'; script-src 'self'; style-src 'self'` and serves only `/`, `/assets/*.js`, and `/assets/*.css`. Use refined system/local fonts (no external CDNs or `.woff2` files), bundled JS theme initialization in `web/src/main.tsx` (no inline `<script>`), compiled Tailwind CSS, and DOM `<svg>` icons from `lucide-react`.
3. **Drawer CRUD & URL-Hash Navigation:** Add/edit flows for postings, career facts, skills, links, and preferences open in an accessible slide-over `Drawer` to keep lists scannable. Workspace and sub-tab state sync with URL hashes (`#postings`, `#profile/<tab>`, `#matching/<tab>`) without requiring server-side SPA routing.
4. **Backward-Compatible Exact Interview Resume:** Persist `currentQuestionId` inside the existing server-validated `answers` JSON object while keeping `currentStep` as the section ID (`skills | interests | practical_fit | review`). Legacy drafts without `currentQuestionId` fall back to the first question of `currentStep`.
