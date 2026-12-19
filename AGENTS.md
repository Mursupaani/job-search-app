# Job Search App review guidance

## Communication preferences

- Keep routine steps quiet. Send a progress update when a finding changes the
  approach, you're blocked, or you need a decision from me.
- Lead with what matters most to me. For an app change, say what I'll notice.
  For a review, lead with the most important finding. Aim for a final reply I
  can read in 30 seconds. A trivial edit may need only one sentence.
- When a code detail helps me understand or predict the app's behavior, weave
  it into the result in plain language. For a bug, connect one concrete action
  to its cause and fix. Link to the relevant code when useful. Skip concepts
  you've already explained in this conversation unless the change adds
  something new.
- Use one line to say what you checked and whether it passed. Flag anything
  important that's still unverified or needs my decision.
- Give a deeper walkthrough when I ask. Skip recaps, file-by-file summaries,
  and closing offers to explain more.

## Tool use

Use command-line tools first for all project work, including `git` and `gh`
for Git and GitHub. If a command-line tool is unavailable or cannot complete
the task, explain to the user what the CLI could not do and why you need the
alternative before attempting to use it. This includes opening a browser or
triggering a browser access prompt.

## Before starting work or making recommendations

Before starting work on any issue or recommending a workflow or dependency,
check applicable industry standards and current best practices silently using
primary sources (standards bodies, official documentation, security guidance).
Only mention a standard or citation when it directly drives a trade-off the user
is choosing or on a Tier 1 gate. For a new subsystem, schema or API contract,
or security boundary, run an interactive design interview first—short, sharp
trade-off questions focused on high-level systems architecture, API contracts,
and database design (no walls of text)—and record decisions in a 1-page
**Design Card** (~30–60 lines in `docs/adr/NNNN-short-title.md`) with visual
Mermaid ER and API request-flow diagrams plus key decisions. Skip design cards
for small routine tweaks. See
[HARNESS.md](HARNESS.md#github-issues-review-and-delivery).

## Project skills

Suggest the `tdd` skill when an issue has a concrete behavior we can verify
with a failing test. Suggest the `diagnosing-bugs` skill when a failure is hard
to reproduce or a performance regression needs a baseline. Briefly explain what
the skill would help verify. Use it when the user opts in. Use the `pr-review`
skill for fresh-context pull request reviews after CI passes.

## Dependency versions

Before adding or changing a dependency pin, check where the project already
declares it. When local development, tests, CI, or deployment need the same
version, have them read the same declaration or call the same script.
Link setup documentation to that declaration. Let the package manager
generate its lockfile.

## Keep tests and local exercises out of runtime images

- Follow the [repository layout](HARNESS.md#repository-layout). Keep automated
  tests and their fixtures in test directories. Give manual exercises their
  own development entry point and Docker target.
- Select Docker targets explicitly in scripts and Compose. Copy only the
  application files needed by each runtime target. Include test files,
  fictional data, and exercise-only routes and assets only in the targets
  that need them.
- When changing what an image includes, verify the built image in CI. The
  default HTTPS image check must catch bundled test directories and exercise
  assets and confirm that exercise routes return `404`. Apply equivalent
  checks to the production image when that target is added.

## Before publishing changes to GitHub

Before starting issue work or opening a pull request, follow the
[GitHub delivery rules](HARNESS.md#github-issues-review-and-delivery).
Silently find or create one short GitHub issue (~5 lines) for the feature
without asking the user to read or review it. Ship one combined vertical-slice
PR per feature (DB + API + UI wired end-to-end) through
`gh workflow run open-development-pr.yml --ref main`, passing the branch,
title, and body. Keep manual GitHub approval on `main`. The workflow opens the
PR as the GitHub Actions bot so the maintainer can approve it; a local
`gh pr create` uses the signed-in account and can prevent that account from
approving. If the workflow fails, diagnose it and retry through the bot. After
opening, verify the bot author, intended issue link, and any file links on the
published PR.

Keep every PR body to ~5–8 lines:

- `Closes #<N>` (when merging should close the issue) plus a 1–2 sentence
  **What changed** summary.
- **Review tier:** `Tier 1 — deep review` or `Tier 2 — live sign-off`, plus a
  Design Card link when one exists. Use full GitHub `blob` URLs or plain
  backticked repository-relative paths—never relative Markdown links
  (`[doc](docs/...)`), which GitHub resolves under `/pull/` and turns into 404s.
- **Verified:** 1 line summarizing CI and `pr-review`.
- **Try it:** 1–2 lines on how to test live in the browser (Tier 2) or what to
  check (Tier 1).
- **Impact** (omit when none): 1 concise line if changing local setup, `.env`,
  Docker/Compose targets, CLI commands, or TLS/auth flows.
- **Inspect (Tier 1 only):** concise list of the changed Tier 1 files (plain
  repository-relative paths, 1 line each; never local machine paths). Omit file
  lists on Tier 2 PRs.

Keep **Tier 1** gates in their own separate small PRs rather than bundling
unrelated Tier 1 areas or mixing Tier 1 gates into feature PRs.

Before publishing each revision, inspect the exact files and filenames being
published for the personal information and secrets described below. Open
screenshots and other visual files when they are included. Remove sensitive
details or replace them with fictional values before pushing a branch or
creating a commit directly on GitHub.

## After opening or updating a pull request

A request to open or update a PR includes following it through to human review.
Follow the [delivery rules](HARNESS.md#github-issues-review-and-delivery)
without waiting for another prompt. Watch CI on the latest commit. Once CI
passes, run a fresh-context, read-only review subagent using the `pr-review`
skill against the latest commit unless a review has already passed for that
commit. Address in-scope failures or findings silently and repeat CI and a fresh
review for each new commit until clean. When both CI and the review pass on the
latest commit, post a concise review summary (reviewed commit SHA, verified
tier, and verdict) on the PR and ask for human approval. If progress requires
the user's help, report the specific blocker.

When asking the user for human approval in chat, keep the handoff to ~5–8 lines:

- What changed, PR link, and review tier (`Tier 1` or `Tier 2`), explicitly
  flagging any edits to `AGENTS.md`, `.agents/skills/`, or `.github/workflows/`.
- **Verified:** 1 line on what CI and `pr-review` passed.
- **Try it (Tier 2):** 1–2 lines on how to verify live in the browser (no
  code-diff reading or file list).
- **Inspect (Tier 1 only):** Clickable local file and line-range links for
  every changed Tier 1 file with a brief note on what to check.

Keep code walkthroughs strictly opt-in when the user asks.

## Code Review Rules

### Propose full codebase reviews at key checkpoints

- Propose the first full codebase review once the user can sign in, save a
  posting, and reopen it in the browser. See the [posting checkpoint](HARNESS.md#first-development-issues).
- Propose another full codebase review before the first deployment that will
  handle real CVs or other personal data.

### Check every change for personal information and secrets

- On every review, check the changed files and filenames for sensitive data.
  Include documentation, configuration, tests and fixtures, screenshots,
  sample CVs and cover letters, logs, and other generated or exported files.
  Read the surrounding content when it helps identify what a value represents.
- Flag real or plausibly real personal details, including names, personal
  usernames, email addresses, phone numbers, street addresses, local home
  directory paths, and identifying information in CVs or application records.
  Consider capitalization, accents, and alternate spellings.
- Flag embedded credentials and secret material, including API keys, access
  tokens, passwords, private keys, session cookies, and connection strings
  that contain credentials. Check for values spread across multiple lines or
  embedded in examples and logs.
- Treat an unauthorized exposure of personal information or a credible secret
  as a blocking finding. Report the file and location, the type of information
  exposed, and a safe replacement. Redact sensitive values in all review
  comments and summaries. Use fictional data in examples and fixtures.
- Public platform identifiers and references to credentials injected at runtime
  are allowed when they serve a documented purpose. Verify what a value
  represents before classifying it as sensitive.
