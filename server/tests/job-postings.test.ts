import assert from "node:assert/strict";
import { test } from "node:test";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  companyName: string | null;
  positionTitle: string | null;
  createdAt: string;
}

function stripActiveJob(posting: SavedPosting): Record<string, unknown> {
  const { activeJob: _ignored, ...rest } = posting as SavedPosting & { activeJob?: unknown };
  return rest;
}

const accounts = new Map<string, ReturnType<typeof createFictionalAccount>>();
function getAccount(username: string, email: string) {
  let account = accounts.get(username);
  if (!account) {
    account = createFictionalAccount(username, email);
    accounts.set(username, account);
  }
  return account;
}

async function signInAs(username: string, email: string): Promise<string> {
  const { password } = await getAccount(username, email);
  const response = await fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    body: JSON.stringify({ identifier: username, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 204);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie);
  return setCookie.split(";", 1)[0];
}

function sendPostingMutation(
  method: "POST" | "PATCH",
  path: string,
  cookie: string | undefined,
  body: string,
  options: {
    contentType?: string | null;
    requestOrigin?: string | null;
    secFetchSite?: string;
  } = {},
) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  const contentType = options.contentType === undefined ? "application/json" : options.contentType;
  if (contentType !== null) headers.set("Content-Type", contentType);
  const requestOrigin = options.requestOrigin === undefined ? origin : options.requestOrigin;
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  if (options.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", options.secFetchSite);

  return fetch(`${origin}${path}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(5000),
  });
}

function createPosting(
  cookie: string | undefined,
  body: string,
  options: {
    contentType?: string | null;
    requestOrigin?: string | null;
    secFetchSite?: string;
  } = {},
) {
  return sendPostingMutation("POST", "/api/postings", cookie, body, options);
}

function patchPosting(
  path: string,
  cookie: string | undefined,
  body: string,
  options: {
    contentType?: string | null;
    requestOrigin?: string | null;
    secFetchSite?: string;
  } = {},
) {
  return sendPostingMutation("PATCH", path, cookie, body, options);
}

function getPosting(path: string, cookie?: string) {
  return fetch(`${origin}${path}`, {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(5000),
  });
}

function assertSecurityHeaders(headers: Headers) {
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
}

test("a signed-in account can save a posting and reopen it by ID", async () => {
  const cookie = await signInAs("fictional-applicant-a", "Fictional.Applicant.A@Example.test");
  const originalText = "  Fictional platform role...\nLine two with #1 priority.  ";
  const sourceUrl = "https://jobs.example.test/roles/1";

  const createdResponse = await createPosting(
    cookie,
    JSON.stringify({ originalText, sourceUrl }),
  );
  assert.equal(createdResponse.status, 201);
  assertSecurityHeaders(createdResponse.headers);
  assert.match(createdResponse.headers.get("content-type") ?? "", /^application\/json\b/);

  const location = createdResponse.headers.get("location");
  assert.ok(location);
  assert.match(location, /^\/api\/postings\/[1-9]\d*$/);

  const created = await createdResponse.json() as SavedPosting & Record<string, unknown>;
  assert.equal(typeof created.id, "number");
  assert.equal(location, `/api/postings/${created.id}`);
  assert.equal(created.originalText, originalText);
  assert.equal(created.sourceUrl, sourceUrl);
  assert.equal(created.companyName, null);
  assert.equal(created.positionTitle, null);
  assert.equal(typeof created.createdAt, "string");
  assert.equal(Number.isNaN(Date.parse(created.createdAt)), false);
  assert.equal("ownerId" in created, false);
  assert.equal("owner_id" in created, false);

  const reopenedResponse = await getPosting(location, cookie);
  assert.equal(reopenedResponse.status, 200);
  assertSecurityHeaders(reopenedResponse.headers);
  assert.match(reopenedResponse.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.deepEqual(stripActiveJob(await reopenedResponse.json() as SavedPosting), stripActiveJob(created));

  const withoutUrlResponse = await createPosting(
    cookie,
    JSON.stringify({ originalText: "Fictional role without a URL." }),
  );
  assert.equal(withoutUrlResponse.status, 201);
  const withoutUrlLocation = withoutUrlResponse.headers.get("location");
  assert.ok(withoutUrlLocation);
  const withoutUrl = await withoutUrlResponse.json() as SavedPosting;
  assert.equal(withoutUrl.originalText, "Fictional role without a URL.");
  assert.equal(withoutUrl.sourceUrl, null);
  assert.equal(withoutUrl.companyName, null);
  assert.equal(withoutUrl.positionTitle, null);

  const reopenedWithoutUrl = await getPosting(withoutUrlLocation, cookie);
  assert.equal(reopenedWithoutUrl.status, 200);
  assert.deepEqual(stripActiveJob(await reopenedWithoutUrl.json() as SavedPosting), stripActiveJob(withoutUrl));
});

test("postings are listed newest-first and isolated per account", async () => {
  const cookieA = await signInAs("fictional-applicant-a", "Fictional.Applicant.A@Example.test");
  const cookieB = await signInAs("fictional-applicant-b", "Fictional.Applicant.B@Example.test");

  const firstAResponse = await createPosting(
    cookieA,
    JSON.stringify({
      originalText: "Fictional role A1",
      sourceUrl: "https://jobs.example.test/roles/a1",
      ownerId: 999999,
      owner_id: 999999,
    }),
  );
  assert.equal(firstAResponse.status, 201);
  const firstA = await firstAResponse.json() as SavedPosting;

  const secondAResponse = await createPosting(
    cookieA,
    JSON.stringify({ originalText: "Fictional role A2" }),
  );
  assert.equal(secondAResponse.status, 201);
  const secondA = await secondAResponse.json() as SavedPosting;

  const createdBResponse = await createPosting(
    cookieB,
    JSON.stringify({
      originalText: "Fictional role B1",
      sourceUrl: "https://jobs.example.test/roles/b1",
    }),
  );
  assert.equal(createdBResponse.status, 201);
  const createdB = await createdBResponse.json() as SavedPosting;

  const listAResponse = await getPosting("/api/postings", cookieA);
  assert.equal(listAResponse.status, 200);
  assertSecurityHeaders(listAResponse.headers);
  const listA = await listAResponse.json() as { postings: SavedPosting[] };
  assert.deepEqual(listA.postings.slice(0, 2).map(stripActiveJob), [secondA, firstA].map(stripActiveJob));
  assert.equal(listA.postings.some((posting) => posting.id === createdB.id), false);

  const listBResponse = await getPosting("/api/postings", cookieB);
  assert.equal(listBResponse.status, 200);
  const listB = await listBResponse.json() as { postings: SavedPosting[]; counts?: unknown };
  assert.deepEqual(listB.postings.map(stripActiveJob), [stripActiveJob(createdB)]);
  assert.ok(listB.counts);

  const crossAccountResponse = await getPosting(`/api/postings/${firstA.id}`, cookieB);
  const missingResponse = await getPosting("/api/postings/999999", cookieB);
  assert.equal(crossAccountResponse.status, 404);
  assertSecurityHeaders(crossAccountResponse.headers);
  assert.equal(missingResponse.status, 404);
  assertSecurityHeaders(missingResponse.headers);
  assert.deepEqual(await crossAccountResponse.json(), await missingResponse.json());

  for (const invalidId of ["abc", "0", "-1", "2147483648"]) {
    const response = await getPosting(`/api/postings/${invalidId}`, cookieA);
    assert.equal(response.status, 404);
  }
});

test("postings endpoints require an active session", async () => {
  const unauthenticatedList = await getPosting("/api/postings");
  assert.equal(unauthenticatedList.status, 401);
  assertSecurityHeaders(unauthenticatedList.headers);
  assert.equal((await getPosting("/api/postings/1")).status, 401);
  assert.equal((await getPosting("/api/postings/abc")).status, 401);

  for (const requestOrigin of [origin, null]) {
    const unauthenticatedPost = await createPosting(
      undefined,
      JSON.stringify({ originalText: "Fictional role" }),
      { requestOrigin },
    );
    assert.equal(unauthenticatedPost.status, 401);
  }

  const unauthenticatedBadBody = await createPosting(undefined, "not-json", {
    contentType: "text/plain",
  });
  assert.equal(unauthenticatedBadBody.status, 401);

  const cookie = await signInAs("fictional-applicant-a", "Fictional.Applicant.A@Example.test");
  const createdResponse = await createPosting(
    cookie,
    JSON.stringify({ originalText: "Fictional role before sign-out" }),
  );
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json() as SavedPosting;

  const signOutResponse = await fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: origin },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(signOutResponse.status, 303);

  assert.equal((await getPosting("/api/postings", cookie)).status, 401);
  assert.equal((await getPosting(`/api/postings/${created.id}`, cookie)).status, 401);
  assert.equal(
    (await createPosting(
      cookie,
      JSON.stringify({ originalText: "Fictional role after sign-out" }),
    )).status,
    401,
  );
});

test("POST /api/postings rejects cross-origin and non-same-origin requests", async () => {
  const cookie = await signInAs("fictional-applicant-b", "Fictional.Applicant.B@Example.test");
  const beforeResponse = await getPosting("/api/postings", cookie);
  assert.equal(beforeResponse.status, 200);
  const before = await beforeResponse.json() as { postings: SavedPosting[] };

  for (const [requestOrigin, secFetchSite] of [
    [null, undefined],
    ["https://other.example.test", undefined],
    [origin, "cross-site"],
    [origin, "same-site"],
    [origin, "none"],
  ] as const) {
    const response = await createPosting(
      cookie,
      JSON.stringify({ originalText: "Fictional CSRF attempt" }),
      { requestOrigin, secFetchSite },
    );
    assert.equal(response.status, 403);
    assertSecurityHeaders(response.headers);
  }

  const afterResponse = await getPosting("/api/postings", cookie);
  assert.equal(afterResponse.status, 200);
  assert.deepEqual(await afterResponse.json(), before);
});

test("postings endpoints enforce HTTP methods, content type, body size, and field validation", async () => {
  const cookie = await signInAs("fictional-applicant-b", "Fictional.Applicant.B@Example.test");

  const deleteCollection = await fetch(`${origin}/api/postings`, {
    method: "DELETE",
    headers: { Cookie: cookie, Origin: origin },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(deleteCollection.status, 405);
  assert.equal(deleteCollection.headers.get("allow"), "GET, POST");
  assertSecurityHeaders(deleteCollection.headers);

  for (const method of ["POST", "PUT", "DELETE"]) {
    const response = await fetch(`${origin}/api/postings/1`, {
      method,
      headers: { Cookie: cookie, Origin: origin },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, PATCH");
    assertSecurityHeaders(response.headers);
  }

  const unsupportedType = await createPosting(
    cookie,
    JSON.stringify({ originalText: "Fictional role" }),
    { contentType: "text/plain" },
  );
  assert.equal(unsupportedType.status, 415);
  assertSecurityHeaders(unsupportedType.headers);

  const oversized = await createPosting(
    cookie,
    JSON.stringify({ originalText: "x".repeat(65536) }),
  );
  assert.equal(oversized.status, 413);
  assertSecurityHeaders(oversized.headers);

  const tooLongUrl = `https://jobs.example.test/${"a".repeat(2048)}`;
  for (const body of [
    "{",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ originalText: 123 }),
    JSON.stringify({ originalText: "" }),
    JSON.stringify({ originalText: "   \n\t " }),
    JSON.stringify({ originalText: "Fictional\u0000role" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: 123 }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: {} }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "https://jobs.example.test/\u0000" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "https://jobs.example.test/\n1" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "not-a-url" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "javascript:alert(1)" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "data:text/html,hi" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: "ftp://jobs.example.test/1" }),
    JSON.stringify({ originalText: "Fictional role", sourceUrl: tooLongUrl }),
  ]) {
    const response = await createPosting(cookie, body);
    assert.equal(response.status, 400);
    assertSecurityHeaders(response.headers);
  }

  for (const sourceUrl of ["   ", null]) {
    const response = await createPosting(
      cookie,
      JSON.stringify({ originalText: "Fictional role with empty URL", sourceUrl }),
    );
    assert.equal(response.status, 201);
    const saved = await response.json() as SavedPosting;
    assert.equal(saved.sourceUrl, null);
  }

  const trimmedUrlResponse = await createPosting(
    cookie,
    JSON.stringify({
      originalText: "Fictional role with padded HTTP URL",
      sourceUrl: "  http://jobs.example.test/roles/2  ",
    }),
  );
  assert.equal(trimmedUrlResponse.status, 201);
  const trimmedUrlPosting = await trimmedUrlResponse.json() as SavedPosting;
  assert.equal(trimmedUrlPosting.sourceUrl, "http://jobs.example.test/roles/2");
});

test("POST /api/postings saves trimmed optional companyName and positionTitle and rejects invalid values", async () => {
  const cookie = await signInAs("fictional-applicant-a", "Fictional.Applicant.A@Example.test");

  const createdResponse = await createPosting(
    cookie,
    JSON.stringify({
      originalText: "Fictional role with metadata",
      companyName: "  Åström & Co — Espoo  ",
      positionTitle: "  Vanhempi kehittäjä (TypeScript)  ",
    }),
  );
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json() as SavedPosting;
  assert.equal(created.companyName, "Åström & Co — Espoo");
  assert.equal(created.positionTitle, "Vanhempi kehittäjä (TypeScript)");

  const reopenedResponse = await getPosting(`/api/postings/${created.id}`, cookie);
  assert.equal(reopenedResponse.status, 200);
  assert.deepEqual(stripActiveJob(await reopenedResponse.json() as SavedPosting), stripActiveJob(created));

  const listResponse = await getPosting("/api/postings", cookie);
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json() as { postings: SavedPosting[] };
  const foundCreated = list.postings.find((item) => item.id === created.id);
  assert.ok(foundCreated);
  assert.deepEqual(stripActiveJob(foundCreated), stripActiveJob(created));

  const max200Company = "C".repeat(200);
  const max200Title = "T".repeat(200);
  const boundaryResponse = await createPosting(
    cookie,
    JSON.stringify({
      originalText: "Fictional boundary role",
      companyName: max200Company,
      positionTitle: max200Title,
    }),
  );
  assert.equal(boundaryResponse.status, 201);
  const boundary = await boundaryResponse.json() as SavedPosting;
  assert.equal(boundary.companyName, max200Company);
  assert.equal(boundary.positionTitle, max200Title);

  for (const [companyName, positionTitle] of [
    ["", "   "],
    [null, null],
  ] as const) {
    const response = await createPosting(
      cookie,
      JSON.stringify({
        originalText: "Fictional blank metadata role",
        companyName,
        positionTitle,
      }),
    );
    assert.equal(response.status, 201);
    const saved = await response.json() as SavedPosting;
    assert.equal(saved.companyName, null);
    assert.equal(saved.positionTitle, null);
  }

  for (const invalidValue of [
    123,
    {},
    "a".repeat(201),
    "Bad\u0000value",
    "Line1\nLine2",
    "CR\rvalue",
    "Tab\tvalue",
    "Del\u007fvalue",
  ]) {
    for (const field of ["companyName", "positionTitle"] as const) {
      const response = await createPosting(
        cookie,
        JSON.stringify({ originalText: "Fictional role", [field]: invalidValue }),
      );
      assert.equal(response.status, 400, `expected 400 for ${field}=${JSON.stringify(invalidValue)}`);
      assertSecurityHeaders(response.headers);
    }
  }
});

test("PATCH /api/postings/:id supports partial updates, clearing, auth, CSRF, validation, and owner isolation", async () => {
  const cookieA = await signInAs("fictional-applicant-a", "Fictional.Applicant.A@Example.test");
  const cookieB = await signInAs("fictional-applicant-b", "Fictional.Applicant.B@Example.test");

  const createdAResponse = await createPosting(
    cookieA,
    JSON.stringify({ originalText: "Fictional role for PATCH tests" }),
  );
  assert.equal(createdAResponse.status, 201);
  const createdA = await createdAResponse.json() as SavedPosting;
  const pathA = `/api/postings/${createdA.id}`;

  // Set both fields.
  const setBothResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: "  Northwind Example Oy  ", positionTitle: "  Backend Engineer  " }),
  );
  assert.equal(setBothResponse.status, 200);
  assertSecurityHeaders(setBothResponse.headers);
  const setBoth = await setBothResponse.json() as SavedPosting;
  assert.equal(setBoth.companyName, "Northwind Example Oy");
  assert.equal(setBoth.positionTitle, "Backend Engineer");
  assert.equal(setBoth.originalText, createdA.originalText);

  // Partial update: companyName only preserves positionTitle.
  const updateCompanyResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: "Southwind Example Oy" }),
  );
  assert.equal(updateCompanyResponse.status, 200);
  const updatedCompany = await updateCompanyResponse.json() as SavedPosting;
  assert.equal(updatedCompany.companyName, "Southwind Example Oy");
  assert.equal(updatedCompany.positionTitle, "Backend Engineer");

  // Partial update: positionTitle only preserves companyName.
  const updateTitleResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ positionTitle: "Staff Platform Engineer" }),
  );
  assert.equal(updateTitleResponse.status, 200);
  const updatedTitle = await updateTitleResponse.json() as SavedPosting;
  assert.equal(updatedTitle.companyName, "Southwind Example Oy");
  assert.equal(updatedTitle.positionTitle, "Staff Platform Engineer");

  // Clear via null and blank/whitespace strings.
  const clearNullResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: null }),
  );
  assert.equal(clearNullResponse.status, 200);
  const clearedNull = await clearNullResponse.json() as SavedPosting;
  assert.equal(clearedNull.companyName, null);
  assert.equal(clearedNull.positionTitle, "Staff Platform Engineer");

  const clearBlankResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ positionTitle: "   " }),
  );
  assert.equal(clearBlankResponse.status, 200);
  const clearedBlank = await clearBlankResponse.json() as SavedPosting;
  assert.equal(clearedBlank.companyName, null);
  assert.equal(clearedBlank.positionTitle, null);

  const clearEmptyResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: "", positionTitle: "" }),
  );
  assert.equal(clearEmptyResponse.status, 200);
  assert.deepEqual(await clearEmptyResponse.json(), clearedBlank);

  // Restore non-null values and verify GET single + list.
  const restoreResponse = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: "Northwind Example Oy", positionTitle: "Backend Engineer" }),
  );
  assert.equal(restoreResponse.status, 200);
  const restored = await restoreResponse.json() as SavedPosting;
  const reopenedResponse = await getPosting(pathA, cookieA);
  assert.equal(reopenedResponse.status, 200);
  assert.deepEqual(stripActiveJob(await reopenedResponse.json() as SavedPosting), stripActiveJob(restored));

  const listAResponse = await getPosting("/api/postings", cookieA);
  assert.equal(listAResponse.status, 200);
  const listA = await listAResponse.json() as { postings: SavedPosting[] };
  const foundRestored = listA.postings.find((item) => item.id === createdA.id);
  assert.ok(foundRestored);
  assert.deepEqual(stripActiveJob(foundRestored), stripActiveJob(restored));

  // Cross-account, missing, and invalid IDs return identical 404 responses and leave data unchanged.
  const crossAccountPatch = await patchPosting(
    pathA,
    cookieB,
    JSON.stringify({ companyName: "Intruder Corp" }),
  );
  const missingPatch = await patchPosting(
    "/api/postings/999999",
    cookieB,
    JSON.stringify({ companyName: "Intruder Corp" }),
  );
  assert.equal(crossAccountPatch.status, 404);
  assertSecurityHeaders(crossAccountPatch.headers);
  assert.equal(missingPatch.status, 404);
  assertSecurityHeaders(missingPatch.headers);
  assert.deepEqual(await crossAccountPatch.json(), await missingPatch.json());

  for (const invalidId of ["abc", "0", "-1", "2147483648"]) {
    const response = await patchPosting(
      `/api/postings/${invalidId}`,
      cookieA,
      JSON.stringify({ companyName: "Valid" }),
    );
    assert.equal(response.status, 404);
  }

  // CSRF protection on PATCH.
  for (const [requestOrigin, secFetchSite] of [
    [null, undefined],
    ["https://other.example.test", undefined],
    [origin, "cross-site"],
    [origin, "same-site"],
    [origin, "none"],
  ] as const) {
    const response = await patchPosting(
      pathA,
      cookieA,
      JSON.stringify({ companyName: "CSRF Attempt" }),
      { requestOrigin, secFetchSite },
    );
    assert.equal(response.status, 403);
    assertSecurityHeaders(response.headers);
  }

  // Verify posting A was untouched by cross-account and CSRF attempts.
  const untouchedResponse = await getPosting(pathA, cookieA);
  assert.equal(untouchedResponse.status, 200);
  assert.deepEqual(await untouchedResponse.json(), restored);

  // Media type, body size, and payload validation.
  const wrongType = await patchPosting(pathA, cookieA, JSON.stringify({ companyName: "X" }), {
    contentType: "text/plain",
  });
  assert.equal(wrongType.status, 415);
  assertSecurityHeaders(wrongType.headers);

  const tooLarge = await patchPosting(
    pathA,
    cookieA,
    JSON.stringify({ companyName: "x".repeat(65536) }),
  );
  assert.equal(tooLarge.status, 413);
  assertSecurityHeaders(tooLarge.headers);

  for (const badBody of [
    "{",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ sourceUrl: "https://example.test/should-not-update" }),
    JSON.stringify({ originalText: "   " }),
    JSON.stringify({ companyName: "Ok", unexpectedField: "Should not update" }),
    JSON.stringify({ companyName: 123 }),
    JSON.stringify({ positionTitle: {} }),
    JSON.stringify({ companyName: "a".repeat(201) }),
    JSON.stringify({ positionTitle: "a".repeat(201) }),
    JSON.stringify({ companyName: "Bad\u0000name" }),
    JSON.stringify({ companyName: "Line1\nLine2" }),
    JSON.stringify({ positionTitle: "Tab\there" }),
    JSON.stringify({ positionTitle: "Del\u007fchar" }),
  ]) {
    const response = await patchPosting(pathA, cookieA, badBody);
    assert.equal(response.status, 400, `expected 400 for PATCH body ${badBody.slice(0, 60)}`);
    assertSecurityHeaders(response.headers);
  }

  // Unauthenticated probes consistently get 401 before origin/type/body/id checks.
  for (const [path, options, body] of [
    [pathA, {}, JSON.stringify({ companyName: "Unauth" })],
    [pathA, { requestOrigin: null }, JSON.stringify({ companyName: "Unauth" })],
    [pathA, { contentType: "text/plain" }, "not-json"],
    ["/api/postings/abc", {}, "{"],
  ] as const) {
    const response = await patchPosting(path, undefined, body, options);
    assert.equal(response.status, 401);
    assertSecurityHeaders(response.headers);
  }

  // Revoked session after sign-out gets 401.
  const tempCookie = await signInAs("fictional-applicant-b", "Fictional.Applicant.B@Example.test");
  const signOutResponse = await fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers: { Cookie: tempCookie, Origin: origin },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(signOutResponse.status, 303);
  assert.equal(
    (await patchPosting(pathA, tempCookie, JSON.stringify({ companyName: "After sign-out" }))).status,
    401,
  );
});
