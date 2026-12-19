import assert from "node:assert/strict";
import { test } from "node:test";
import { createPosting, getPosting, listPostings, signIn } from "../src/api.ts";
import {
  countPostingStats,
  filterPostings,
  formatPostingPreview,
  formatPostingSnippet,
  formatRelativePostingDate,
  formatSourceHostname,
  isSavedPosting,
  parseSafeSourceUrl,
  validatePostingDraft,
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

test("validatePostingDraft preserves verbatim text, trims optional http/https URLs, and rejects invalid drafts", () => {
  const withUrl = validatePostingDraft(
    "  Line 1\n\n  Line 2  ",
    "  https://jobs.example.test/roles/1  ",
  );
  assert.deepEqual(withUrl, {
    ok: true,
    originalText: "  Line 1\n\n  Line 2  ",
    sourceUrl: "https://jobs.example.test/roles/1",
  });

  const withoutUrl = validatePostingDraft("Role description", "   ");
  assert.deepEqual(withoutUrl, {
    ok: true,
    originalText: "Role description",
    sourceUrl: null,
  });

  for (const [text, url] of [
    ["", ""],
    ["  \n\t ", ""],
    ["Role\u0000text", ""],
    ["Role text", " \n "],
    ["Role text", "https://jobs.example.test/\n1"],
    ["Role text", "javascript:alert(1)"],
    ["Role text", "ftp://jobs.example.test/1"],
    ["Role text", "not-a-url"],
    ["Role text", `https://jobs.example.test/${"a".repeat(2048)}`],
  ] as const) {
    const result = validatePostingDraft(text, url);
    assert.equal(result.ok, false, `expected invalid for (${JSON.stringify(text)}, ${JSON.stringify(url)})`);
    if (!result.ok) {
      assert.ok(result.error.length > 0);
    }
  }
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
      createdAt: "2026-12-14T18:00:00.000Z",
    }),
    true,
  );
  assert.equal(
    isSavedPosting({
      id: 13,
      originalText: "Fictional role without URL",
      sourceUrl: null,
      createdAt: "2026-12-14T18:05:00.000Z",
    }),
    true,
  );

  for (const invalid of [
    null,
    [],
    {},
    { id: 0, originalText: "x", sourceUrl: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1.5, originalText: "x", sourceUrl: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: 42, sourceUrl: null, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: 42, createdAt: "2026-12-14T18:00:00.000Z" },
    { id: 1, originalText: "x", sourceUrl: null, createdAt: "not-a-date" },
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
    createdAt: "2026-12-14T18:10:00.000Z",
  };

  const created = await createPosting(
    { originalText: samplePosting.originalText, sourceUrl: samplePosting.sourceUrl },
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
    createdAt: "2026-12-14T18:20:00.000Z",
  };
  const older = {
    id: 8,
    originalText: "Older role",
    sourceUrl: "https://jobs.example.test/roles/8",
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

test("postings UI helpers format snippets, hostnames, relative dates, counts, and search filters", () => {
  assert.equal(formatPostingSnippet("Single line only"), "");
  assert.equal(
    formatPostingSnippet("Senior Backend Engineer\n\nHelsinki · Hybrid\nBuild TypeScript APIs"),
    "Helsinki · Hybrid · Build TypeScript APIs",
  );
  assert.equal(formatPostingSnippet("Title\n" + "a".repeat(20), 10), "aaaaaaaaaa…");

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
      createdAt: "2026-12-19T10:00:00.000Z",
    },
    {
      id: 2,
      originalText: "Backend Engineer\nNode and PostgreSQL",
      sourceUrl: "https://careers.other.test/be",
      createdAt: "2026-12-19T09:00:00.000Z",
    },
  ];
  assert.deepEqual(filterPostings(sample, "").map((p) => p.id), [1, 2]);
  assert.deepEqual(filterPostings(sample, "tailwind").map((p) => p.id), [1]);
  assert.deepEqual(filterPostings(sample, "other.test").map((p) => p.id), [2]);
  assert.deepEqual(filterPostings(sample, "rust"), []);
});
