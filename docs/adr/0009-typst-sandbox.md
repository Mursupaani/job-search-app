# ADR 0009: Isolated Typst Preview and PDF Sandbox

- **Status:** Accepted
- **Date:** 2026-12-23
- **Issue:** [#133](https://github.com/Mursupaani/job-search-app/issues/133)
- **Review tier:** Tier 1 — separate gate PR (compiler/font pinning, sandbox isolation, escaping boundary)

## Context

`HARNESS.md` (§3 Application CVs, §5 Cover letters, §6 Upload and preview safety) requires generating standalone `.typ` drafts from app-controlled built-in templates and rendering PDFs on demand in an isolated, networkless environment with deterministic fonts and strict escaping of untrusted wording (e.g., `#`, `$`, and link URL schemes). This Tier 1 gate establishes the rendering boundary before Slice 4 wires draft persistence, editing, diffs, and export.

## Database Schema

No migration is required in Slice 3. Document/version tables (`documents`, `document_versions`, `document_templates`) are deferred to Slice 4 (Tier 2).

## Request & Isolation Flow

```mermaid
sequenceDiagram
  participant App as app container (Node.js API)
  participant Tpl as typst-templates.ts (app-side)
  participant Client as typst-client.ts (app-side)
  participant Sbx as document-sandbox (internal network only)
  participant CLI as typst v0.15.1 (per-render --root)

  App->>Tpl: Structured CV / cover letter data + optional photo filename
  Tpl->>Tpl: Escape user wording as Typst strings (#"...") & allowlist URLs
  Tpl-->>App: Standalone .typ source (built-in A4 template)
  App->>Client: renderPdfInSandbox({ typstSource, photo? })
  Client->>Sbx: POST /render/pdf (application/json, <= 8 MiB)
  Sbx->>Sbx: Validate photo magic/dimensions + create 0700 /tmp/typst-render-*
  Sbx->>CLI: execFile(typst, ["compile", "--root", jobDir, "--ignore-system-fonts", "--font-path", "/opt/typst-fonts", ...])
  CLI-->>Sbx: output.pdf (<= 10 MiB, <= 10 s timeout, SIGKILL on expiry)
  Sbx->>Sbx: Verify %PDF- header & remove jobDir in finally
  Sbx-->>Client: 200 application/pdf (Cache-Control: no-store)
  Client-->>App: PDF Buffer (raw .typ/photo/stderr never logged)
```

## Key Decisions

1. **Extend existing networkless `document-sandbox` container:** Add `POST /render/pdf` to `document-sandbox` on the `internal: true` Docker network, sharing `maxConcurrentJobs = 2` (`503 SANDBOX_BUSY`), read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, `512m` RAM, `1.0` CPU, `64` PIDs, and `64m` `/tmp` (`noexec,nosuid,nodev`). Run Typst via `execFile` without a shell and with a minimal environment (`PATH`, `HOME=jobDir`, `TMPDIR=jobDir`, `TZ=UTC`, empty `TYPST_PACKAGE_CACHE_PATH`).
2. **App-side templates & strict escaping boundary:** `server/src/typst-templates.ts` builds standalone A4 `.typ` documents from built-in CV and cover-letter layouts. All user text is emitted inside Typst string literals (`#"..."` after stripping control characters and escaping `\`, `"`, `\n`, `\r`, `\t`) so `#`, `$`, `@`, `<`, `>`, and markup characters render verbatim. Link URLs are restricted to `https:`, `http:`, and `mailto:`; invalid URLs render as literal plain text. Font families, hex colors, sizes, alignments, indentation, spacing, and photo filenames are strictly allowlisted.
3. **Pinned compiler and deterministic fonts:** `server/Dockerfile` downloads official Typst `v0.15.1` static `musl` binaries in a dedicated `typst-installer` build stage and verifies SHA-256 checksums for both `amd64` and `arm64`. `fonts-liberation` and `fonts-dejavu-core` from the digest-pinned Debian Bookworm base are copied to `/opt/typst-fonts` and loaded exclusively with `--ignore-system-fonts --font-path /opt/typst-fonts`. Neither `typst` nor `/opt/typst-fonts` nor `typst-render.ts` is bundled into the `app` image.
4. **PDF-only output & resource guardrails:** `POST /render/pdf` returns `application/pdf` for both preview and download. Enforces 512 KiB `.typ` source cap, 5 MiB / `4096×4096` px PNG/JPEG photo cap (verified by magic bytes and header dimensions), 8 MiB request JSON cap, 10 MiB output PDF cap, and a 10 s compile timeout (`SIGKILL`). Always deletes the ephemeral `/tmp` `--root` directory in `finally` and keeps raw document content and stderr out of logs.
