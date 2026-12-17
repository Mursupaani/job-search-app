---
name: pr-review
description: >-
  Structured pull request review checklist for a fresh-context, read-only
  review subagent. Use after CI passes on a PR commit to check for PII/secrets,
  HARNESS.md compliance, runtime-image isolation, security, and test quality
  before asking for human approval.
---

# Pull Request Review

Run this review in a **fresh, read-only subagent** so the reviewer evaluates
the published diff without inheriting the authoring conversation's assumptions.

## Inputs to inspect

1. Read the PR metadata, linked issue, and full diff (`gh pr view`, `gh issue view`, `gh pr diff`, or `git diff main...HEAD`).
2. Read the surrounding code and relevant sections of `AGENTS.md`, `HARNESS.md`, and `docs/` whenever context is needed to verify a claim.

## Checklist

1. **Personal information and secrets (blocking):**
   - Check every changed file, filename, test fixture, doc, and workflow against the [Code Review Rules](../../../AGENTS.md#check-every-change-for-personal-information-and-secrets).
   - Flag real or plausibly real personal details, local home directory paths, or credible secrets. Redact sensitive values in the report.
2. **Scope, review tier, and approved requirements:**
   - Verify the PR's declared review tier (`Tier 1` vs. `Tier 2`) matches the changed files. Treat a mislabeled `Tier 2` PR that touches any Tier 1 path, or a large `Tier 2` diff bundling unrelated Tier 1 changes, as a **blocking** finding.
   - Verify the change matches the linked GitHub issue and any linked Design Note / ADR (`docs/adr/`), does not silently alter an approved requirement in `HARNESS.md` or `docs/`, and flags undocumented architectural deviations.
   - Check that workflow, rule, or doc updates accurately describe how the repository actually behaves.
3. **Runtime-image isolation:**
   - Verify automated tests, fictional fixtures, and local exercise routes stay out of runtime Docker targets and are checked by CI when image contents change.
4. **Security and correctness:**
   - Check input validation, authentication/session handling, ownership checks, parameterized SQL, and GitHub Actions security (minimal `permissions`, pinned actions, no unsafe triggers).
   - Look for edge cases, race conditions, or error paths that contradict documented behavior.
5. **Verification quality:**
   - Confirm the tests verify observable behavior at the right seam and that CI covers the changed paths. On **Tier 2** PRs (where the human will not read the full diff), apply extra scrutiny to test assertions, edge cases, and behavioral proof.

## Output format

Return a concise report containing:

- **Reviewed commit:** exact short and full commit SHA
- **Verified tier:** Tier 1 or Tier 2 (confirming the declared tier matches changed paths)
- **Verdict:** `PASS` (no unresolved findings) or `CHANGES_REQUESTED`
- **Findings:** numbered list with file/line references, severity (`blocking` or `suggestion`), and concrete fix—or `None.` when clean
- **Checks verified:** one-line summary of what was inspected

After addressing any in-scope findings on a new commit, re-run CI and launch a fresh review subagent for the new commit SHA before posting the final review summary on the PR and requesting human approval.
