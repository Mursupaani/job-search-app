import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "pg";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

let account: ReturnType<typeof createFictionalAccount> | undefined;
function getAccount() {
  return account ??= createFictionalAccount("fictional-app-pilot", "Fictional.App.Pilot@Example.test");
}

interface AuthRequestOptions {
  contentType?: string | null;
  requestOrigin?: string | null;
  secFetchSite?: string;
  accept?: string;
}

function postSignInRaw(body: string, options: AuthRequestOptions = {}) {
  const headers = new Headers();
  const contentType = options.contentType === undefined ? "application/json" : options.contentType;
  if (contentType !== null) headers.set("Content-Type", contentType);
  const requestOrigin = options.requestOrigin === undefined ? origin : options.requestOrigin;
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  if (options.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", options.secFetchSite);

  return fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(5000),
  });
}

function signIn(
  identifier: string,
  password: string,
  options: Pick<AuthRequestOptions, "requestOrigin" | "secFetchSite"> = {},
) {
  return postSignInRaw(JSON.stringify({ identifier, password }), options);
}

function sessionStatus(cookie?: string) {
  return fetch(`${origin}/auth/session`, {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(5000),
  });
}

function signOut(
  cookie?: string,
  options: Pick<AuthRequestOptions, "requestOrigin" | "secFetchSite" | "accept"> = {},
) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  const requestOrigin = options.requestOrigin === undefined ? origin : options.requestOrigin;
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  if (options.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", options.secFetchSite);
  if (options.accept !== undefined) headers.set("Accept", options.accept);

  return fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
}

function assertSessionCookie(setCookie: string | null): string {
  assert.ok(setCookie);
  assert.match(setCookie, /^__Host-job-search-session=[A-Za-z0-9_-]{43};/);
  assert.match(setCookie, /; Path=\//);
  assert.match(setCookie, /; Secure\b/);
  assert.match(setCookie, /; HttpOnly\b/);
  assert.match(setCookie, /; SameSite=Lax\b/);
  assert.doesNotMatch(setCookie, /;\s*(Max-Age|Expires|Domain)=/i);
  return setCookie.split(";", 1)[0];
}

function assertClearedSessionCookie(clearedCookie: string | null) {
  assert.ok(clearedCookie);
  assert.match(clearedCookie, /^__Host-job-search-session=;/);
  assert.match(clearedCookie, /; Path=\//);
  assert.match(clearedCookie, /; Secure\b/);
  assert.match(clearedCookie, /; HttpOnly\b/);
  assert.match(clearedCookie, /; SameSite=Lax\b/);
  assert.match(clearedCookie, /; Max-Age=0\b/);
  assert.doesNotMatch(clearedCookie, /;\s*Domain=/i);
}

test("product app serves health check", async () => {
  const response = await fetch(`${origin}/health`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("product app handles sign-in, session status, and non-JSON sign-out redirect to /", async () => {
  for (const cookie of [undefined, "__Host-job-search-session=invalid"]) {
    const response = await sessionStatus(cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(await response.json(), { authenticated: false });
  }

  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  assert.equal(signedIn.headers.get("cache-control"), "no-store");
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.match(activeSession.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.equal(activeSession.headers.get("cache-control"), "no-store");
  assert.equal(activeSession.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await activeSession.json(), { authenticated: true });

  const signedOut = await signOut(tokenCookie);
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.get("location"), "/");
  assert.equal(signedOut.headers.get("cache-control"), "no-store");
  assertClearedSessionCookie(signedOut.headers.get("set-cookie"));

  const revokedSession = await sessionStatus(tokenCookie);
  assert.equal(revokedSession.status, 200);
  assert.deepEqual(await revokedSession.json(), { authenticated: false });
  const postingsAfterSignOut = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postingsAfterSignOut.status, 401);

  const idempotentSignOut = await signOut(undefined, { secFetchSite: "same-origin" });
  assert.equal(idempotentSignOut.status, 303);
  assert.equal(idempotentSignOut.headers.get("location"), "/");
  assertClearedSessionCookie(idempotentSignOut.headers.get("set-cookie"));
});

test("product app handles JSON sign-out with 204 and no Location header", async () => {
  const { email, password } = await getAccount();
  const signedIn = await signIn(email.toLowerCase(), password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const signedOut = await signOut(tokenCookie, {
    secFetchSite: "same-origin",
    accept: "application/json",
  });
  assert.equal(signedOut.status, 204);
  assert.equal(signedOut.headers.get("cache-control"), "no-store");
  assert.equal(signedOut.headers.has("location"), false);
  assertClearedSessionCookie(signedOut.headers.get("set-cookie"));

  const revokedSession = await sessionStatus(tokenCookie);
  assert.equal(revokedSession.status, 200);
  assert.deepEqual(await revokedSession.json(), { authenticated: false });
  const postingsAfterSignOut = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postingsAfterSignOut.status, 401);
});

test("POST /auth/sign-in rejects wrong password and unknown identifier with 401 and no cookie", async () => {
  const { username, password } = await getAccount();

  for (const [identifier, attempt] of [
    [username, `${password}-wrong`],
    ["fictional-unknown", password],
  ]) {
    const response = await signIn(identifier, attempt);
    assert.equal(response.status, 401);
    assert.equal(response.headers.has("set-cookie"), false);
  }
});

test("POST /auth/sign-in validates content type, JSON syntax, required fields, and body size", async () => {
  const { username, password } = await getAccount();

  for (const contentType of ["text/plain", null]) {
    const response = await postSignInRaw(JSON.stringify({ identifier: username, password }), {
      contentType,
    });
    assert.equal(response.status, 415);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  for (const body of [
    "{",
    JSON.stringify({ identifier: username }),
    JSON.stringify({ password }),
    JSON.stringify({ identifier: `${username}\u0000`, password }),
  ]) {
    const response = await postSignInRaw(body);
    assert.equal(response.status, 400);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  const oversized = await postSignInRaw(
    JSON.stringify({ identifier: username, password: "x".repeat(8192) }),
  );
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.has("set-cookie"), false);
});

test("POST /auth/sign-in and POST /auth/sign-out reject cross-origin and non-same-origin requests with 403", async () => {
  const { username, password } = await getAccount();
  const csrfCases = [
    [null, undefined],
    ["https://other.example.test", undefined],
    [origin, "cross-site"],
    [origin, "same-site"],
    [origin, "none"],
  ] as const;

  for (const [requestOrigin, secFetchSite] of csrfCases) {
    const response = await signIn(username, password, { requestOrigin, secFetchSite });
    assert.equal(response.status, 403);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  for (const [requestOrigin, secFetchSite] of csrfCases) {
    const response = await signOut(tokenCookie, { requestOrigin, secFetchSite });
    assert.equal(response.status, 403);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  // Rejected sign-out attempts must leave the session active.
  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.deepEqual(await activeSession.json(), { authenticated: true });
  const postingsResponse = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postingsResponse.status, 200);

  const cleanedUp = await signOut(tokenCookie, {
    secFetchSite: "same-origin",
    accept: "application/json",
  });
  assert.equal(cleanedUp.status, 204);
});

test("session expires after the server-enforced 30-minute deadline in PostgreSQL", async () => {
  const { email, username, password } = await createFictionalAccount(
    "fictional-app-expiry",
    "Fictional.App.Expiry@Example.test",
  );
  const signedIn = await signIn(email.toLowerCase(), password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.deepEqual(await activeSession.json(), { authenticated: true });
  const activePostings = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(activePostings.status, 200);

  // Advance the stored deadline for this fictional account without waiting 30 minutes.
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const expired = await client.query(
      `UPDATE sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE account_id = (SELECT id FROM accounts WHERE username = $1)
         AND expires_at BETWEEN CURRENT_TIMESTAMP + INTERVAL '29 minutes'
                            AND CURRENT_TIMESTAMP + INTERVAL '30 minutes'`,
      [username],
    );
    assert.equal(expired.rowCount, 1, "the session should have a 30-minute deadline");
  } finally {
    await client.end();
  }

  const expiredSession = await sessionStatus(tokenCookie);
  assert.equal(expiredSession.status, 200);
  assert.deepEqual(await expiredSession.json(), { authenticated: false });
  const expiredPostings = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(expiredPostings.status, 401);
});

test("auth endpoints reject wrong HTTP methods with 405 and Allow header", async () => {
  const getSignIn = await fetch(`${origin}/auth/sign-in`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(getSignIn.status, 405);
  assert.equal(getSignIn.headers.get("allow"), "POST");

  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const getSignOut = await fetch(`${origin}/auth/sign-out`, {
    headers: { Cookie: tokenCookie, Origin: origin },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(getSignOut.status, 405);
  assert.equal(getSignOut.headers.get("allow"), "POST");
  assert.equal(getSignOut.headers.has("set-cookie"), false);
  const stillActive = await sessionStatus(tokenCookie);
  assert.equal(stillActive.status, 200);
  assert.deepEqual(await stillActive.json(), { authenticated: true });

  const cleanedUp = await signOut(tokenCookie, {
    secFetchSite: "same-origin",
    accept: "application/json",
  });
  assert.equal(cleanedUp.status, 204);

  const postSession = await fetch(`${origin}/auth/session`, {
    method: "POST",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postSession.status, 405);
  assert.equal(postSession.headers.get("allow"), "GET");
});

test("product app returns 404 for exercise-only routes", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const authCheck = await fetch(`${origin}/auth/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: username, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(authCheck.status, 404);

  for (const [path, headers] of [
    ["/auth/check-form", undefined],
    ["/auth/check-form.js", undefined],
    ["/auth/signed-in", undefined],
    ["/auth/signed-in", { Cookie: tokenCookie }],
  ] as const) {
    const response = await fetch(`${origin}${path}`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 404, `expected 404 for ${path}`);
  }

  const cleanedUp = await signOut(tokenCookie, {
    secFetchSite: "same-origin",
    accept: "application/json",
  });
  assert.equal(cleanedUp.status, 204);
});

test("POST /auth/sign-in sheds excess concurrent requests with 503 and Retry-After", async () => {
  const { username, password } = await getAccount();
  const requests = Array.from({ length: 14 }, (_, index) =>
    index % 2 === 0
      ? signIn(username, password)
      : signIn(`fictional-unknown-${index}`, password),
  );

  const responses = await Promise.all(requests);
  const busyResponses = responses.filter((response) => response.status === 503);
  assert.ok(busyResponses.length > 0, "expected burst sign-in load to shed excess requests with 503");

  for (const response of responses) {
    if (response.status === 204) {
      const cookie = assertSessionCookie(response.headers.get("set-cookie"));
      await signOut(cookie, { secFetchSite: "same-origin", accept: "application/json" });
    } else if (response.status === 503) {
      assert.equal(response.headers.get("retry-after"), "1");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
      assert.equal(response.headers.has("set-cookie"), false);
      assert.deepEqual(await response.json(), {
        error: "Sign-in is temporarily busy. Try again shortly.",
      });
    } else {
      assert.equal(response.status, 401);
      assert.equal(response.headers.has("set-cookie"), false);
    }
  }

  // Subsequent sign-in succeeds immediately once slots drain.
  const recovered = await signIn(username, password);
  assert.equal(recovered.status, 204);
  const cookie = assertSessionCookie(recovered.headers.get("set-cookie"));
  const cleanedUp = await signOut(cookie, { secFetchSite: "same-origin", accept: "application/json" });
  assert.equal(cleanedUp.status, 204);
});
