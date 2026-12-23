import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPosting,
  getPosting,
  importPostingFromUrl,
  listPostings,
  signIn,
  updatePosting,
} from "../src/api.ts";
import {
  computePostingViewCounts,
  countPostingStats,
  filterPostings,
  filterPostingsByView,
  formatOutcomeLabel,
  formatPostingHeading,
  formatPostingListSnippet,
  formatPostingPreview,
  formatPostingSnippet,
  formatRelativePostingDate,
  formatScoreSummary,
  formatSourceHostname,
  isImportedPostingDraft,
  isSavedPosting,
  maxPostingMetadataLength,
  parseSafeSourceUrl,
  validatePostingDraft,
  validatePostingMetadata,
  type SavedPosting,
} from "../src/postings.ts";

test("parseSafeSourceUrl accepts http/https URLs and rejects unsafe schemes, control chars, or oversized URLs", () => {
  assert.equal(
    parseSafeSourceUrl("https://jobs.example.test/roles/1"),
    "https://jobs.example.test/roles/1",
  );
  assert.equal(
    parseSafeSourceUrl("  http://jobs.example.test/roles/2?ref=abc  "),
    "http://jobs.example.test/roles/2?ref=abc",
  );

  for (const unsafe of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,hi",
    "ftp://jobs.example.test/1",
    "https://jobs.example.test/\n1",
    "https://jobs.example.test/\u0000",
    "not-a-url",
    "",
    "   ",
    null,
    undefined,
    `https://jobs.example.test/${"a".repeat(2048)}`,
  ]) {
    assert.equal(parseSafeSourceUrl(unsafe), null, `expected null for ${String(unsafe)}`);
  }
});

test("isImportedPostingDraft validates import-url response payloads", () => {
  assert.equal(
    isImportedPostingDraft({
      sourceUrl: "https://careers.example.test/roles/1",
      companyName: "Northwind Example Oy",
      positionTitle: "Backend Engineer",
      originalText: "Role description text",
      method: "json_ld",
      partialWarning: null,
    }),
    true,
  );
  assert.equal(
    isImportedPostingDraft({
      sourceUrl: "https://careers.example.test/roles/1",
      companyName: null,
      positionTitle: null,
      originalText: "Short excerpt",
      method: "html_fallback",
      partialWarning: "Short excerpt warning",
    }),
    true,
  );
  assert.equal(
    isImportedPostingDraft({
      sourceUrl: "https://careers.example.test/roles/1",
      companyName: null,
      positionTitle: null,
      originalText: "Text",
      method: "unknown",
      partialWarning: null,
    }),
    false,
  );
});

test("importPostingFromUrl handles 200 ok, 422 fallback error, and 401 unauthenticated", async () => {
  const okResult = await importPostingFromUrl(
    "https://careers.example.test/roles/1",
    async () =>
      new Response(
        JSON.stringify({
          sourceUrl: "https://careers.example.test/roles/1",
          companyName: "Northwind Example Oy",
          positionTitle: "Backend Engineer",
          originalText: "Role details here.",
          method: "json_ld",
          partialWarning: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
  assert.equal(okResult.status, "ok");

  const errorResult = await importPostingFromUrl(
    "https://www.linkedin.com/jobs/view/123",
    async () =>
      new Response(
        JSON.stringify({
          code: "unsupported_host",
          error: "This site cannot be imported automatically.",
          fallbackHint: "Paste the posting text directly.",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
  );
  assert.deepEqual(errorResult, {
    status: "import-error",
    code: "unsupported_host",
    message: "This site cannot be imported automatically.",
    fallbackHint: "Paste the posting text directly.",
  });

  const unauthResult = await importPostingFromUrl(
    "https://careers.example.test/roles/1",
    async () => new Response(JSON.stringify({ error: "Sign in first" }), { status: 401 }),
  );
  assert.deepEqual(unauthResult, { status: "unauthenticated" });
});

test("validatePostingDraft preserves verbatim text, trims optional http/https URLs and metadata, and rejects invalid drafts", () => {
  const withUrl = validatePostingDraft(
    "  Line 1\n\n  Line 2  ",
    "  https://jobs.example.test/roles/1  ",
    "  Backend Engineer  ",
    "  Northwind Example Oy  ",
  );
  assert.deepEqual(withUrl, {
    ok: true,
    originalText: "  Line 1\n\n  Line 2  ",
    sourceUrl: "https://jobs.example.test/roles/1",
    positionTitle: "Backend Engineer",
    companyName: "Northwind Example Oy",
  });

  const withoutUrl = validatePostingDraft("Role description", "   ", "  ", "");
  assert.deepEqual(withoutUrl, {
    ok: true,
    originalText: "Role description",
    sourceUrl: null,
    positionTitle: null,
    companyName: null,
  });

  for (const [text, url, title, company] of [
    ["", "", "", ""],
    ["  \n\t ", "", "", ""],
    ["Role\u0000text", "", "", ""],
    ["Role text", " \n ", "", ""],
    ["Role text", "https://jobs.example.test/\n1", "", ""],
    ["Role text", "javascript:alert(1)", "", ""],
    ["Role text", "ftp://jobs.example.test/1", "", ""],
    ["Role text", "not-a-url", "", ""],
    ["Role text", `https://jobs.example.test/${"a".repeat(2048)}`, "", ""],
    ["Role text", "", "Title\nLine2", ""],
    ["Role text", "", "a".repeat(maxPostingMetadataLength + 1), ""],
    ["Role text", "", "", "Company\tInc"],
    ["Role text", "", "", "b".repeat(maxPostingMetadataLength + 1)],
  ] as const) {
    const result = validatePostingDraft(text, url, title, company);
    assert.equal(result.ok, false, `expected invalid for (${JSON.stringify(text)}, ${JSON.stringify(url)}, ${JSON.stringify(title)}, ${JSON.stringify(company)})`);
    if (!result.ok) {
      assert.ok(result.error.length > 0);
    }
  }
});

test("validatePostingMetadata trims, normalizes blanks to null, and reports separate fieldErrors", () => {
  assert.deepEqual(
    validatePostingMetadata("  Åström Developer  ", "  Åström & Co — Espoo  "),
    {
      ok: true,
      positionTitle: "Åström Developer",
      companyName: "Åström & Co — Espoo",
    },
  );
  assert.deepEqual(validatePostingMetadata("   ", ""), {
    ok: true,
    positionTitle: null,
    companyName: null,
  });
  assert.deepEqual(
    validatePostingMetadata("a".repeat(maxPostingMetadataLength), "b".repeat(maxPostingMetadataLength)),
    {
      ok: true,
      positionTitle: "a".repeat(maxPostingMetadataLength),
      companyName: "b".repeat(maxPostingMetadataLength),
    },
  );

  const invalidBoth = validatePostingMetadata("Bad\ntitle", "c".repeat(maxPostingMetadataLength + 1));
  assert.deepEqual(invalidBoth, {
    ok: false,
    error: "Position title cannot include control characters.",
    fieldErrors: {
      positionTitle: "Position title cannot include control characters.",
      companyName: `Company name must be at most ${maxPostingMetadataLength} characters.`,
    },
  });
});

test("validatePostingDraft reports fieldErrors separately for originalText and sourceUrl", () => {
  const emptyText = validatePostingDraft("   ", "https://jobs.example.test/roles/1");
  assert.deepEqual(emptyText, {
    ok: false,
    error: "Paste the job posting text before saving.",
    fieldErrors: {
      originalText: "Paste the job posting text before saving.",
    },
  });

  const invalidUrl = validatePostingDraft("Role text", "javascript:alert(1)");
  assert.deepEqual(invalidUrl, {
    ok: false,
    error: "Source URL must be a valid http:// or https:// address.",
    fieldErrors: {
      sourceUrl: "Source URL must be a valid http:// or https:// address.",
    },
  });

  const bothInvalid = validatePostingDraft("", "not-a-url");
  assert.deepEqual(bothInvalid, {
    ok: false,
    error: "Paste the job posting text before saving.",
    fieldErrors: {
      originalText: "Paste the job posting text before saving.",
      sourceUrl: "Source URL must be a valid http:// or https:// address.",
    },
  });
});

test("formatPostingPreview extracts a single-line plain-text summary", () => {
  assert.equal(formatPostingPreview("\n\n   Senior   Backend\tEngineer  \nSecond line"), "Senior Backend Engineer");
  assert.equal(formatPostingPreview("   \n\t "), "Untitled posting");
  assert.equal(formatPostingPreview("A".repeat(90), 10), "AAAAAAAAAA…");
});

test("isSavedPosting validates API posting records", () => {
  assert.equal(
    isSavedPosting({
      id: 12,
      originalText: "Fictional role",
      sourceUrl: "https://jobs.example.test/roles/12",
      companyName: "Northwind Example Oy",
      positionTitle: "Backend Engineer",
      createdAt: "2026-12-14T18:00:00.000Z",
    }),
    true,
  );
  assert.equal(
    isSavedPosting({
      id: 13,
      originalText: "Fictional role without URL",
      sourceUrl: null,
      companyName: null,
      positionTitle: null,
      createdAt: "2026-12-14T18:05:00.000Z",
    }),
    true,
  );

  for (const invalid of [
    null,
    [],
    {},
    { id: 0, originalText: "x", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1.5, originalText: "x", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: 42, sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: 42, companyName: null, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, companyName: 42, positionTitle: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, companyName: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, companyName: null, positionTitle: 42, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "not-a-date" },
  ]) {
    assert.equal(isSavedPosting(invalid), false);
  }
});

test("signIn handles 204, 401, and 503 busy responses", async () => {
  assert.equal(
    await signIn("fictional-user", "secret", async () => new Response(null, { status: 204 })),
    "signed-in",
  );
  assert.equal(
    await signIn("fictional-user", "wrong", async () => new Response(null, { status: 401 })),
    "invalid-credentials",
  );
  assert.equal(
    await signIn(
      "fictional-user",
      "secret",
      async () =>
        new Response(JSON.stringify({ error: "Sign-in is temporarily busy." }), {
          status: 503,
          headers: { "Content-Type": "application/json", "Retry-After": "1" },
        }),
    ),
    "busy",
  );
});

test("createPosting sends same-origin JSON and handles 201, 400, 413, and 401 responses", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const samplePosting = {
    id: 7,
    originalText: "  Role line 1\nLine 2  ",
    sourceUrl: "https://jobs.example.test/roles/7",
    companyName: "Northwind Example Oy",
    positionTitle: "Backend Engineer",
    createdAt: "2026-12-14T18:10:00.000Z",
  };

  const created = await createPosting(
    {
      originalText: samplePosting.originalText,
      sourceUrl: samplePosting.sourceUrl,
      companyName: samplePosting.companyName,
      positionTitle: samplePosting.positionTitle,
    },
    async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify(samplePosting), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    },
  );
  assert.deepEqual(created, { status: "created", posting: samplePosting });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/postings");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");
  assert.deepEqual(calls[0].init?.headers, { "Content-Type": "application/json" });
  assert.equal(
    calls[0].init?.body,
    JSON.stringify({
      originalText: "  Role line 1\nLine 2  ",
      sourceUrl: "https://jobs.example.test/roles/7",
      companyName: "Northwind Example Oy",
      positionTitle: "Backend Engineer",
    }),
  );

  const badRequest = await createPosting(
    { originalText: "Role", sourceUrl: "ftp://jobs.example.test/1" },
    async () =>
      new Response(JSON.stringify({ error: "sourceUrl must use http or https" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
  );
  assert.deepEqual(badRequest, {
    status: "validation-error",
    message: "sourceUrl must use http or https",
  });

  const nonJsonBadRequest = await createPosting(
    { originalText: "Role", sourceUrl: null },
    async () => new Response("Bad request", { status: 400 }),
  );
  assert.equal(nonJsonBadRequest.status, "validation-error");
  if (nonJsonBadRequest.status === "validation-error") {
    assert.ok(nonJsonBadRequest.message.length > 0);
  }

  const tooLarge = await createPosting(
    { originalText: "x".repeat(70000), sourceUrl: null },
    async () => new Response("Too large", { status: 413 }),
  );
  assert.equal(tooLarge.status, "validation-error");
  if (tooLarge.status === "validation-error") {
    assert.match(tooLarge.message, /64 KB|too large/i);
  }

  const unauthenticated = await createPosting(
    { originalText: "Role", sourceUrl: null },
    async () => new Response(JSON.stringify({ error: "Sign in first" }), { status: 401 }),
  );
  assert.deepEqual(unauthenticated, { status: "unauthenticated" });
});

test("listPostings fetches same-origin postings newest-first and handles 401 or malformed payloads", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const newest = {
    id: 9,
    originalText: "Newer role",
    sourceUrl: null,
    companyName: "Northwind Example Oy",
    positionTitle: "Newer Engineer",
    createdAt: "2026-12-14T18:20:00.000Z",
  };
  const older = {
    id: 8,
    originalText: "Older role",
    sourceUrl: "https://jobs.example.test/roles/8",
    companyName: null,
    positionTitle: null,
    createdAt: "2026-12-14T18:10:00.000Z",
  };

  const listed = await listPostings(async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ postings: [newest, older] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.deepEqual(listed, { status: "ok", postings: [newest, older] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/postings");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");

  const unauthenticated = await listPostings(
    async () => new Response(JSON.stringify({ error: "Sign in first" }), { status: 401 }),
  );
  assert.deepEqual(unauthenticated, { status: "unauthenticated" });

  await assert.rejects(
    () =>
      listPostings(
        async () =>
          new Response(JSON.stringify({ postings: [{ id: "bad" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    /Unexpected postings list response/,
  );
});

test("getPosting fetches one posting by ID and handles 404, 401, and malformed payloads", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const posting = {
    id: 42,
    originalText: "Detailed posting\nWith multiple lines",
    sourceUrl: "https://jobs.example.test/roles/42",
    companyName: "Southwind Example Oy",
    positionTitle: "Platform Engineer",
    createdAt: "2026-12-14T18:30:00.000Z",
  };

  const found = await getPosting(42, async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(posting), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.deepEqual(found, { status: "ok", posting });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/postings/42");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");

  const notFound = await getPosting(
    999,
    async () => new Response(JSON.stringify({ error: "Posting not found" }), { status: 404 }),
  );
  assert.deepEqual(notFound, { status: "not-found" });

  const unauthenticated = await getPosting(
    42,
    async () => new Response(JSON.stringify({ error: "Sign in first" }), { status: 401 }),
  );
  assert.deepEqual(unauthenticated, { status: "unauthenticated" });

  await assert.rejects(
    () =>
      getPosting(
        42,
        async () =>
          new Response(JSON.stringify({ id: 42, originalText: 123 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    /Unexpected get posting response/,
  );
});

test("updatePosting sends same-origin PATCH and handles 200, 400, 404, 401, and malformed payloads", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const updatedPosting = {
    id: 42,
    originalText: "Detailed posting\nWith multiple lines",
    sourceUrl: "https://jobs.example.test/roles/42",
    companyName: "Northwind Example Oy",
    positionTitle: null,
    createdAt: "2026-12-14T18:30:00.000Z",
  };

  const updated = await updatePosting(
    42,
    { companyName: "Northwind Example Oy", positionTitle: null },
    async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify(updatedPosting), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  );
  assert.deepEqual(updated, { status: "updated", posting: updatedPosting });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/postings/42");
  assert.equal(calls[0].init?.method, "PATCH");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");
  assert.deepEqual(calls[0].init?.headers, { "Content-Type": "application/json" });
  assert.equal(
    calls[0].init?.body,
    JSON.stringify({ companyName: "Northwind Example Oy", positionTitle: null }),
  );

  const jsonBadRequest = await updatePosting(
    42,
    { companyName: "Bad\nName" },
    async () =>
      new Response(JSON.stringify({ error: "Invalid companyName" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
  );
  assert.deepEqual(jsonBadRequest, {
    status: "validation-error",
    message: "Invalid companyName",
  });

  const nonJsonBadRequest = await updatePosting(
    42,
    { companyName: "Bad" },
    async () => new Response("Bad request", { status: 400 }),
  );
  assert.equal(nonJsonBadRequest.status, "validation-error");
  if (nonJsonBadRequest.status === "validation-error") {
    assert.ok(nonJsonBadRequest.message.length > 0);
  }

  const notFound = await updatePosting(
    999,
    { companyName: "Missing" },
    async () => new Response(JSON.stringify({ error: "Posting not found" }), { status: 404 }),
  );
  assert.deepEqual(notFound, { status: "not-found" });

  const unauthenticated = await updatePosting(
    42,
    { companyName: "Unauth" },
    async () => new Response(JSON.stringify({ error: "Sign in first" }), { status: 401 }),
  );
  assert.deepEqual(unauthenticated, { status: "unauthenticated" });

  await assert.rejects(
    () =>
      updatePosting(
        42,
        { companyName: "Ok" },
        async () =>
          new Response(JSON.stringify({ id: 42, originalText: "x" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    /Unexpected update posting response/,
  );
});

test("postings UI helpers format headings, snippets, hostnames, relative dates, counts, and search filters", () => {
  assert.equal(formatPostingSnippet("Single line only"), "");
  assert.equal(
    formatPostingSnippet("Senior Backend Engineer\n\nHelsinki · Hybrid\nBuild TypeScript APIs"),
    "Helsinki · Hybrid · Build TypeScript APIs",
  );
  assert.equal(formatPostingSnippet("Title\n" + "a".repeat(20), 10), "aaaaaaaaaa…");

  assert.equal(
    formatPostingHeading({ positionTitle: "Platform Engineer", originalText: "Fallback line" }),
    "Platform Engineer",
  );
  assert.equal(
    formatPostingHeading({ positionTitle: null, originalText: "Fallback first line\nDetails" }),
    "Fallback first line",
  );
  assert.equal(
    formatPostingListSnippet({
      positionTitle: "Backend Engineer",
      originalText: "backend engineer\nHelsinki · Remote\nNode & PostgreSQL",
    }),
    "Helsinki · Remote · Node & PostgreSQL",
  );
  assert.equal(
    formatPostingListSnippet({
      positionTitle: "Staff Engineer",
      originalText: "We are hiring\nHelsinki · Hybrid",
    }),
    "We are hiring · Helsinki · Hybrid",
  );
  assert.equal(
    formatPostingListSnippet({
      positionTitle: "Only Title",
      originalText: "Only Title",
    }),
    "",
  );
  assert.equal(
    formatPostingListSnippet({
      positionTitle: null,
      originalText: "First Line\nSecond Line",
    }),
    "Second Line",
  );

  assert.equal(formatSourceHostname("https://www.jobs.example.test/roles/1"), "jobs.example.test");
  assert.equal(formatSourceHostname("javascript:alert(1)"), null);
  assert.equal(formatSourceHostname(null), null);

  const nowMs = Date.parse("2026-12-19T12:00:00.000Z");
  assert.equal(formatRelativePostingDate("2026-12-19T11:59:30.000Z", nowMs), "Just now");
  assert.equal(formatRelativePostingDate("2026-12-19T11:45:00.000Z", nowMs), "15m ago");
  assert.equal(formatRelativePostingDate("2026-12-19T09:00:00.000Z", nowMs), "3h ago");
  assert.equal(formatRelativePostingDate("2026-12-18T11:00:00.000Z", nowMs), "Yesterday");
  assert.equal(formatRelativePostingDate("2026-11-05T10:00:00.000Z", nowMs), "Nov 5");
  assert.equal(formatRelativePostingDate("2025-11-05T10:00:00.000Z", nowMs), "Nov 5, 2025");

  assert.deepEqual(countPostingStats("   "), { words: 0, chars: 3 });
  assert.deepEqual(countPostingStats("Hello   world\nfrom CI"), { words: 4, chars: 21 });

  const sample = [
    {
      id: 1,
      originalText: "Frontend Engineer\nReact and Tailwind",
      sourceUrl: "https://jobs.example.test/fe",
      companyName: "Northwind Example Oy",
      positionTitle: "Senior UI Developer",
      createdAt: "2026-12-19T10:00:00.000Z",
    },
    {
      id: 2,
      originalText: "Backend Engineer\nNode and PostgreSQL",
      sourceUrl: "https://careers.other.test/be",
      companyName: "Southwind Lab",
      positionTitle: "API Architect",
      createdAt: "2026-12-19T09:00:00.000Z",
    },
  ];
  assert.deepEqual(filterPostings(sample, "").map((p) => p.id), [1, 2]);
  assert.deepEqual(filterPostings(sample, "tailwind").map((p) => p.id), [1]);
  assert.deepEqual(filterPostings(sample, "other.test").map((p) => p.id), [2]);
  assert.deepEqual(filterPostings(sample, "northwind").map((p) => p.id), [1]);
  assert.deepEqual(filterPostings(sample, "api architect").map((p) => p.id), [2]);
  assert.deepEqual(filterPostings(sample, "rust"), []);
});

test("computePostingViewCounts, filterPostingsByView, and formatScoreSummary handle all outcomes and ranges", () => {
  const baseAssessment = {
    skills: { min: 0.8, max: 0.8, value: 0.8, status: "pass" },
    interests: { min: 0.6, max: 0.9, value: null, status: "uncertain" },
    practicalFit: { min: null, max: null, value: null, status: "not_applicable" },
    scoreBreakdown: {},
    reviewSummary: null,
    isStale: false,
    assessedAt: "2026-12-23T10:00:00.000Z",
    recalculatedAt: "2026-12-23T10:00:00.000Z",
  };
  const items: SavedPosting[] = [
    { id: 1, originalText: "a", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-23T10:00:00.000Z", assessment: { ...baseAssessment, outcome: "match", isStale: true } },
    { id: 2, originalText: "b", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-23T10:00:00.000Z", assessment: { ...baseAssessment, outcome: "needs_review" } },
    { id: 3, originalText: "c", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-23T10:00:00.000Z", assessment: { ...baseAssessment, outcome: "incomplete" } },
    { id: 4, originalText: "d", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-23T10:00:00.000Z", appliedAt: "2026-12-23T11:00:00.000Z", assessment: { ...baseAssessment, outcome: "below_minimums", isStale: true } },
  ];

  const counts = computePostingViewCounts(items);
  assert.deepEqual(counts, {
    all: 4,
    matches: 1,
    needsReview: 1,
    incomplete: 1,
    belowMinimums: 1,
    staleCount: 1, // id 4 is applied, so frozen and excluded from staleCount
  });
  assert.deepEqual(filterPostingsByView(items, "matches").map((p) => p.id), [1]);
  assert.deepEqual(filterPostingsByView(items, "needs_review").map((p) => p.id), [2]);
  assert.deepEqual(filterPostingsByView(items, "incomplete").map((p) => p.id), [3]);
  assert.deepEqual(filterPostingsByView(items, "below_minimums").map((p) => p.id), [4]);

  assert.equal(formatScoreSummary(baseAssessment.skills), "80%");
  assert.equal(formatScoreSummary(baseAssessment.interests), "60–90%");
  assert.equal(formatScoreSummary(baseAssessment.practicalFit), "N/A");
  assert.equal(formatOutcomeLabel("needs_review"), "Needs review");

  const withPassed: SavedPosting[] = [
    ...items,
    { id: 5, originalText: "e", sourceUrl: null, companyName: null, positionTitle: null, createdAt: "2026-12-23T10:00:00.000Z", passedAt: "2026-12-23T12:00:00.000Z", assessment: { ...baseAssessment, outcome: "match", isStale: true } },
  ];
  assert.equal(computePostingViewCounts(withPassed).all, 5);
  assert.equal(computePostingViewCounts(withPassed).matches, 1);
  assert.equal(computePostingViewCounts(withPassed).staleCount, 1);
  assert.deepEqual(filterPostingsByView(withPassed, "matches").map((p) => p.id), [1]);
  assert.deepEqual(filterPostingsByView(withPassed, "all").map((p) => p.id), [1, 2, 3, 4, 5]);
});
