import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Client } from "pg";
import { hashPassword } from "../src/account-password.ts";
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
  cookie?: string;
}

function postSignInRaw(body: string, options: AuthRequestOptions = {}) {
  const headers = new Headers();
  const contentType = options.contentType === undefined ? "application/json" : options.contentType;
  if (contentType !== null) headers.set("Content-Type", contentType);
  const requestOrigin = options.requestOrigin === undefined ? origin : options.requestOrigin;
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  if (options.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", options.secFetchSite);
  if (options.cookie !== undefined) headers.set("Cookie", options.cookie);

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
  options: Pick<AuthRequestOptions, "requestOrigin" | "secFetchSite" | "cookie"> = {},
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

function assertSecurityHeaders(headers: Headers) {
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
}

test("product app serves health check and rejects non-GET or unknown routes with security headers", async () => {
  const response = await fetch(`${origin}/health`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assertSecurityHeaders(response.headers);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.deepEqual(await response.json(), { status: "ok" });

  const postHealth = await fetch(`${origin}/health`, {
    method: "POST",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postHealth.status, 405);
  assert.equal(postHealth.headers.get("allow"), "GET");
  assertSecurityHeaders(postHealth.headers);

  const missing = await fetch(`${origin}/fictional-missing-route`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(missing.status, 404);
  assertSecurityHeaders(missing.headers);
});

test("product app handles sign-in, session status, and non-JSON sign-out redirect to /", async () => {
  for (const cookie of [undefined, "__Host-job-search-session=invalid"]) {
    const response = await sessionStatus(cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
    assertSecurityHeaders(response.headers);
    assert.deepEqual(await response.json(), { authenticated: false });
  }

  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  assertSecurityHeaders(signedIn.headers);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.match(activeSession.headers.get("content-type") ?? "", /^application\/json\b/);
  assertSecurityHeaders(activeSession.headers);
  assert.deepEqual(await activeSession.json(), { authenticated: true, role: "member" });

  const signedOut = await signOut(tokenCookie);
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.get("location"), "/");
  assertSecurityHeaders(signedOut.headers);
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
  assertSecurityHeaders(signedOut.headers);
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
    assertSecurityHeaders(response.headers);
    assert.equal(response.headers.has("set-cookie"), false);
  }
});

test("POST /auth/sign-in revokes any presented existing session on successful re-sign-in", async () => {
  const { username, password } = await getAccount();
  const firstSignIn = await signIn(username, password);
  assert.equal(firstSignIn.status, 204);
  const cookie1 = assertSessionCookie(firstSignIn.headers.get("set-cookie"));

  const failedReSignIn = await signIn(username, `${password}-wrong`, { cookie: cookie1 });
  assert.equal(failedReSignIn.status, 401);
  assert.equal(failedReSignIn.headers.has("set-cookie"), false);
  const stillActiveAfterFailure = await sessionStatus(cookie1);
  assert.deepEqual(await stillActiveAfterFailure.json(), { authenticated: true, role: "member" });

  const reSignIn = await signIn("Fictional-App-Pilot", password, { cookie: cookie1 });
  assert.equal(reSignIn.status, 204);
  assertSecurityHeaders(reSignIn.headers);
  const cookie2 = assertSessionCookie(reSignIn.headers.get("set-cookie"));
  assert.notEqual(cookie2, cookie1);

  const oldSessionStatus = await sessionStatus(cookie1);
  assert.equal(oldSessionStatus.status, 200);
  assert.deepEqual(await oldSessionStatus.json(), { authenticated: false });
  const oldSessionPostings = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: cookie1 },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(oldSessionPostings.status, 401);

  const newSessionStatus = await sessionStatus(cookie2);
  assert.equal(newSessionStatus.status, 200);
  assert.deepEqual(await newSessionStatus.json(), { authenticated: true, role: "member" });

  const cleanedUp = await signOut(cookie2, {
    secFetchSite: "same-origin",
    accept: "application/json",
  });
  assert.equal(cleanedUp.status, 204);
});

test("POST /auth/sign-in validates content type, JSON syntax, required fields, and body size", async () => {
  const { username, password } = await getAccount();

  for (const contentType of ["text/plain", null]) {
    const response = await postSignInRaw(JSON.stringify({ identifier: username, password }), {
      contentType,
    });
    assert.equal(response.status, 415);
    assertSecurityHeaders(response.headers);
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
    assertSecurityHeaders(response.headers);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  const oversized = await postSignInRaw(
    JSON.stringify({ identifier: username, password: "x".repeat(8192) }),
  );
  assert.equal(oversized.status, 413);
  assertSecurityHeaders(oversized.headers);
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
    assertSecurityHeaders(response.headers);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const tokenCookie = assertSessionCookie(signedIn.headers.get("set-cookie"));

  for (const [requestOrigin, secFetchSite] of csrfCases) {
    const response = await signOut(tokenCookie, { requestOrigin, secFetchSite });
    assert.equal(response.status, 403);
    assertSecurityHeaders(response.headers);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  // Rejected sign-out attempts must leave the session active.
  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.deepEqual(await activeSession.json(), { authenticated: true, role: "member" });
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
  assert.deepEqual(await activeSession.json(), { authenticated: true, role: "member" });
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
  assertSecurityHeaders(getSignIn.headers);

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
  assertSecurityHeaders(getSignOut.headers);
  assert.equal(getSignOut.headers.has("set-cookie"), false);
  const stillActive = await sessionStatus(tokenCookie);
  assert.equal(stillActive.status, 200);
  assert.deepEqual(await stillActive.json(), { authenticated: true, role: "member" });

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
  assertSecurityHeaders(postSession.headers);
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
      assertSecurityHeaders(response.headers);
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

test("ensureFictionalAccounts rolls back atomically on case-folded email conflict", async () => {
  const { ensureFictionalAccounts } = await import("./fictional-account.ts");
  const client = new Client({ connectionTimeoutMillis: 5000 });
  const conflictUsername = `conflict-${randomBytes(4).toString("hex")}`;
  await client.connect();
  try {
    await client.query(
      "INSERT INTO accounts (username, sign_in_email, password_hash) VALUES ($1, $2, $3)",
      [conflictUsername, "fictional.member@example.test", await hashPassword("ValidTestPassword123!")],
    );

    const beforeCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM accounts WHERE username = 'fictional-pilot'",
    );

    await assert.rejects(
      ensureFictionalAccounts({
        adminPassword: "DisposableAdminPassword123!",
        memberPassword: "DisposableMemberPassword123!",
      }),
      /conflicts with existing account/i,
    );

    const afterCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM accounts WHERE username = 'fictional-pilot'",
    );
    assert.equal(afterCount.rows[0].count, beforeCount.rows[0].count);
  } finally {
    await client.query("DELETE FROM accounts WHERE username = $1", [conflictUsername]).catch(() => undefined);
    await client.end();
  }
});
