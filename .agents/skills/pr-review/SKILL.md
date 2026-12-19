---
name: pr-review
description: >-
  Structured pull request review checklist for a fresh-context, read-only
  review subagent. Use after CI passes on a PR commit to check for PII/secrets,
  HARNESS.md compliance, runtime-image isolation, security, devex regressions,
  maintainability, and test quality before asking for human approval.
---

# Pull Request Review

Run this review in a **fresh, read-only subagent** so the reviewer evaluates
the published diff without inheriting the authoring conversation's assumptions.

## Inputs to inspect

1. Read the PR metadata, linked issue, and full diff (`gh pr view`, `gh issue view`, `gh pr diff`, or `git diff main...HEAD`).
2. Read the surrounding code and relevant sections of `AGENTS.md`, `HARNESS.md`, and `docs/` whenever context is needed to verify a claim.
3. **Fresh eyes and verified claims:** Complete your independent audit of the diff and surrounding repository code before reading prior PR discussion comments. Never report speculative issues with unfinished research—when a potential problem crosses `web/`, `server/`, `db/`, or scripts, inspect the other side in the repo to confirm before reporting.

## Checklist

1. **Personal information and secrets (blocking):**
   - Check every changed file, filename, test fixture, doc, and workflow against the [Code Review Rules](../../../AGENTS.md#check-every-change-for-personal-information-and-secrets).
   - Flag real or plausibly real personal details, local home directory paths, or credible secrets. Redact sensitive values in the report.
2. **Scope, review tier, and approved requirements:**
   - Verify the PR's declared review tier (`Tier 1` vs. `Tier 2`) matches the narrowed Tier 1 gates in `HARNESS.md`: authentication and sessions; live paid Gemini API dispatch, spending caps, and PII redaction; encryption and secrets; upload/preview sandboxing; Docker and runtime-image isolation; edits to `AGENTS.md`, `.agents/skills/`, or `.github/workflows/`; and pre-real-data / deployment checkpoints.
   - Routine feature DB migrations and authenticated API routes inside a vertical-slice feature PR (without crossing a Tier 1 gate) are **valid Tier 2**—do **not** flag them as mislabeled Tier 1. Still treat a Tier 2 PR that touches any Tier 1 gate, or bundles unrelated Tier 1 gates into a feature PR, as a **blocking** finding.
   - Verify the change matches the linked GitHub issue and any linked Design Card (`docs/adr/`). Flag unapproved **meaningful product** or **security/privacy** deviations from `HARNESS.md` or `docs/`; minor routine doc updates alongside a feature are expected and not blocking. Flag bloated new Design Cards (well over ~30–60 lines or missing ER/API Mermaid diagrams for schema/API work) as a `suggestion`.
   - Check that workflow, rule, or doc updates accurately describe how the repository actually behaves.
3. **Runtime-image isolation:**
   - Verify automated tests, fictional fixtures, and local exercise routes stay out of runtime Docker targets and are checked by CI when image contents change.
4. **Security, correctness, and devex:**
   - Check input validation, authentication/session handling, ownership checks, parameterized SQL, and GitHub Actions security (minimal `permissions`, pinned actions, no unsafe triggers).
   - Whenever a **Tier 2** vertical-slice PR touches `db/` or `server/` (where the human will not read routine diffs), explicitly audit PostgreSQL constraints, foreign keys, indexes, `account_id` ownership scoping and cross-account denial (IDOR/BOLA), input validation, parameterized SQL, auth/CSRF middleware wiring, and error-path status codes.
   - Look for edge cases, race conditions, or error paths that contradict documented behavior.
   - Check for developer-experience regressions in local scripts, Compose/Docker targets, environment variables, ports, or secret loading that break existing local workflows.
5. **Maintainability and structural simplicity:**
   - Check for ad-hoc special-case branching tangled into existing flows, leaky module or layer boundaries, unnecessary wrappers, weak type boundaries (`any`, unsafe casts, or silent fallbacks hiding invariants), and near-duplicate helpers when a canonical utility already exists.
   - Keep findings proportional to the PR's scope and calibrate severity honestly: report clear structural regressions or high-value simplifications as `suggestion` (or `blocking` only when they obscure a security/correctness invariant or materially degrade codebase health), and avoid flooding reviews with cosmetic nits.
6. **Verification quality:**
   - Confirm the tests verify observable behavior at the right seam and that CI covers the changed paths. On **Tier 2** PRs (where the human will not read the diff), apply extra scrutiny to test assertions, edge cases, and behavioral proof—including executable SQL constraint, ownership/IDOR, and HTTPS integration tests in CI whenever `db/` or `server/` changes.

## Output format

Return a concise report containing:

- **Reviewed commit:** exact short and full commit SHA
- **Verified tier:** Tier 1 or Tier 2 (confirming the declared tier matches changed paths)
- **Verdict:** `PASS` (no unresolved findings) or `CHANGES_REQUESTED`
- **Findings:** numbered list with file/line references, severity (`blocking` or `suggestion`), and concrete fix—or `None.` when clean
- **Checks verified:** one-line summary of what was inspected

After addressing any in-scope findings silently on a new commit, re-run CI and launch a fresh review subagent for the new commit SHA until `PASS`, then post the final review summary on the PR and request human approval.
