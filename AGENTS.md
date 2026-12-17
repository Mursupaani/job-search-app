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
check applicable industry standards and current best practices. Use primary
sources such as standards bodies, official documentation, and security
guidance. Explain what applies to this project and cite the sources that
inform the proposed approach. For issues introducing a new subsystem, schema or
API contract, or security boundary, align on a short Design Note / ADR before
writing code per [HARNESS.md](HARNESS.md#github-issues-review-and-delivery).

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
Find or create the issue the change addresses. Open the PR through
`gh workflow run open-development-pr.yml --ref main`, passing the branch,
title, and body. Include the issue link in the body. Use `Closes #123` when
merging the PR should close issue 123. The workflow opens the PR as the
GitHub Actions bot so the maintainer can approve it. A local `gh pr create`
uses the signed-in account and can prevent that account from approving.
If the workflow fails, diagnose it and retry through the bot. After opening,
verify the bot author, intended issue link, and any file links on the published
PR.

In every PR body:

- Open with the issue link and a concise **Summary** (1–2 sentences explaining
  *what* changed and *why*, so readers understand the motivation without
  clicking through to the issue or ADR).
- Declare the **Review tier** (`Tier 1 — code review` or
  `Tier 2 — behavior & design sign-off`) with the reason and any linked Design
  Note / ADR. For repository files referenced in a PR body, use full GitHub
  `blob` URLs or plain backticked repository-relative paths—never relative
  Markdown links (`[doc](docs/...)`), which GitHub resolves under `/pull/` and
  turns into 404s.
- Include **Breaking / workflow impact** as a short bullet list (one concise
  bullet per distinct impact) whenever the PR changes local setup, required
  `.env` variables, Docker/Compose targets, CLI commands, or TLS/auth flows
  (omit when there is none).
- Include **Behavior proof** summarizing the CI or local evidence that verifies
  observable behavior.
- Include **Design choices / deviations** focused on architectural rationale,
  trade-offs, or deviations from the approved design (omit on trivial changes
  with none).
- On **Tier 1** PRs, include a short **Reading guide** splitting changed files
  into **Start here** (every changed Tier 1 high-risk file, never omitting one)
  and **Supporting** (tests, docs, CI) with a one-line pointer per file using
  plain repository-relative paths (never local machine paths), avoiding
  repetition of rationale already covered in **Design choices / deviations**. On
  **Tier 2** PRs, omit the file-by-file reading guide and give a 1–2 line scope
  summary instead.

Keep each Tier 1 PR scoped to one cohesive high-risk concern rather than
bundling unrelated Tier 1 areas or mixing Tier 1 changes into large Tier 2
feature PRs.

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
commit. Address in-scope failures or findings and repeat CI and a fresh review
for each new commit. When both CI and the review pass on the latest commit,
post a concise review summary (including the reviewed commit SHA, verified tier,
and verdict) on the PR and ask for human approval. If progress requires the
user's help, report the specific blocker.

When asking the user for human approval in chat, format the handoff as a
concise **Review brief** for local IDE review:

- **Tier & design check:** State `Tier 1 (code review)` or
  `Tier 2 (behavior sign-off)`, whether implementation matched the approved
  design/ADR (plus any trade-offs or deviations), and explicitly flag any edits
  to `AGENTS.md`, `.agents/skills/`, or `.github/workflows/`.
- **Behavior proof:** 1–2 lines on what CI and `pr-review` verified plus a quick
  way to confirm observable behavior if applicable.
- **Code to inspect (Tier 1 only):** Clickable local file and line-range links
  for every changed Tier 1 high-risk file that needs human eyes (never omit one
  behind a file-count cap), each with a brief note covering what changed and
  why plus what to check. Omit on Tier 2 PRs so the user can approve without
  reading diffs.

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
