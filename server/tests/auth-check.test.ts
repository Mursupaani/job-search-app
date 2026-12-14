import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "pg";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

let account: ReturnType<typeof createFictionalAccount> | undefined;
function getAccount() {
  return account ??= createFictionalAccount();
}

async function postCredentials(body: string) {
  return fetch(`${origin}/auth/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5000),
  });
}

test("serves the browser credential-check form in the local exercise", async () => {
  const response = await fetch(`${origin}/auth/check-form`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/);
  const form = await response.text();
  assert.match(form, /<input[^>]+type="password"/);
  assert.match(form, /<button[^>]+>Sign in<\/button>/);
});

test("serves the browser script in the local exercise", async () => {
  const response = await fetch(`${origin}/auth/check-form.js`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/javascript\b/);
});

test("checks fictional account credentials over HTTPS", async (t) => {
  const { username, email, password } = await getAccount();

  await t.test("the username and differently capitalized email both verify", async () => {
    for (const identifier of [username, email.toLowerCase()]) {
      const response = await postCredentials(JSON.stringify({ identifier, password }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { verified: true });
      assert.equal(response.headers.has("set-cookie"), false);
    }
  });

  await t.test("a wrong password and an unknown account get the same result", async () => {
    for (const credentials of [
      { identifier: username, password: `${password}-wrong` },
      { identifier: "fictional-unknown", password },
    ]) {
      const response = await postCredentials(JSON.stringify(credentials));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { verified: false });
    }
  });

  await t.test("malformed JSON and missing fields are rejected", async () => {
    for (const body of ["{", JSON.stringify({ identifier: username })]) {
      const response = await postCredentials(body);
      assert.equal(response.status, 400);
    }
  });

  await t.test("an oversized request body is rejected", async () => {
    const response = await postCredentials(JSON.stringify({
      identifier: username,
      password: "x".repeat(8192),
    }));
    assert.equal(response.status, 413);
  });
});

function signIn(identifier: string, password: string, requestOrigin: string | null = origin) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  return fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers,
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
}

function signedInPage(cookie?: string) {
  return fetch(`${origin}/auth/signed-in`, {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(5000),
  });
}

function signOut(
  cookie?: string,
  requestOrigin: string | null = origin,
  secFetchSite?: string,
  accept?: string,
) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  if (secFetchSite !== undefined) headers.set("Sec-Fetch-Site", secFetchSite);
  if (accept !== undefined) headers.set("Accept", accept);
  return fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
}

test("the protected page requires a session", async () => {
  assert.equal((await signedInPage()).status, 401);
});

test("sign-in requires credentials and a same-origin request", async () => {
  const { username, password } = await getAccount();

  for (const [identifier, attempt] of [
    [username, `${password}-wrong`],
    ["fictional-unknown", password],
  ]) {
    const response = await signIn(identifier, attempt);
    assert.equal(response.status, 401);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  for (const requestOrigin of [null, "https://other.example.test"]) {
    const response = await signIn(username, password, requestOrigin);
    assert.equal(response.status, 403);
    assert.equal(response.headers.has("set-cookie"), false);
  }
});

test("a fictional account can open the protected page until the session expires", async () => {
  const { email, username, password } = await getAccount();
  const response = await signIn(email.toLowerCase(), password);
  assert.equal(response.status, 204);
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  assert.match(cookie, /; Path=\//);
  assert.match(cookie, /; Secure\b/);
  assert.match(cookie, /; HttpOnly\b/);
  assert.match(cookie, /; SameSite=Lax\b/);
  assert.doesNotMatch(cookie, /;\s*(Max-Age|Expires|Domain)=/i);

  const tokenCookie = cookie.split(";", 1)[0];
  const page = await signedInPage(tokenCookie);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<h1>Signed in<\/h1>/);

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
  assert.equal((await signedInPage(tokenCookie)).status, 401);
});

test("signing out revokes the session on the server and clears the cookie", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];
  assert.equal((await signedInPage(tokenCookie)).status, 200);

  const response = await signOut(tokenCookie);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/auth/check-form");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const clearedCookie = response.headers.get("set-cookie");
  assert.ok(clearedCookie);
  assert.match(clearedCookie, /^__Host-job-search-session=;/);
  assert.match(clearedCookie, /; Path=\//);
  assert.match(clearedCookie, /; Secure\b/);
  assert.match(clearedCookie, /; HttpOnly\b/);
  assert.match(clearedCookie, /; SameSite=Lax\b/);
  assert.match(clearedCookie, /; Max-Age=0\b/);
  assert.doesNotMatch(clearedCookie, /;\s*Domain=/i);

  // Replaying the old session cookie must be rejected by the server.
  assert.equal((await signedInPage(tokenCookie)).status, 401);
});

test("sign-out returns 204 when the client accepts application/json", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const response = await signOut(tokenCookie, origin, "same-origin", "application/json");
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("location"), false);
  const clearedCookie = response.headers.get("set-cookie");
  assert.ok(clearedCookie);
  assert.match(clearedCookie, /^__Host-job-search-session=;/);
  assert.match(clearedCookie, /; Path=\//);
  assert.match(clearedCookie, /; Secure\b/);
  assert.match(clearedCookie, /; HttpOnly\b/);
  assert.match(clearedCookie, /; SameSite=Lax\b/);
  assert.match(clearedCookie, /; Max-Age=0\b/);
  assert.doesNotMatch(clearedCookie, /;\s*Domain=/i);

  assert.equal((await signedInPage(tokenCookie)).status, 401);
  const postingsResponse = await fetch(`${origin}/api/postings`, {
    headers: { Cookie: tokenCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postingsResponse.status, 401);
});

test("sign-out rejects cross-origin and non-same-origin requests without revoking the session", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  for (const [requestOrigin, secFetchSite] of [
    [null, undefined],
    ["https://other.example.test", undefined],
    [origin, "cross-site"],
    [origin, "same-site"],
    [origin, "none"],
  ] as const) {
    const response = await signOut(tokenCookie, requestOrigin, secFetchSite);
    assert.equal(response.status, 403);
    assert.equal(response.headers.has("set-cookie"), false);
  }

  // The session must remain active after rejected sign-out attempts.
  assert.equal((await signedInPage(tokenCookie)).status, 200);
});

test("sign-out requires POST and allows idempotent sign-out without a cookie", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const getAttempt = await fetch(`${origin}/auth/sign-out`, {
    headers: { Cookie: tokenCookie, Origin: origin },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(getAttempt.status, 405);
  assert.equal(getAttempt.headers.get("allow"), "POST");
  assert.equal(getAttempt.headers.has("set-cookie"), false);
  assert.equal((await signedInPage(tokenCookie)).status, 200);

  const withoutCookie = await signOut(undefined, origin, "same-origin");
  assert.equal(withoutCookie.status, 303);
  assert.equal(withoutCookie.headers.get("location"), "/auth/check-form");
  assert.match(withoutCookie.headers.get("set-cookie") ?? "", /; Max-Age=0\b/);
});

test("the protected page renders a sign-out form allowed by its CSP", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const page = await signedInPage(tokenCookie);
  assert.equal(page.status, 200);
  assert.match(
    page.headers.get("content-security-policy") ?? "",
    /(?:^|;\s*)form-action 'self'(?:;|$)/,
  );
  const html = await page.text();
  assert.match(html, /<form[^>]+method="post"[^>]+action="\/auth\/sign-out"/i);
  assert.match(html, /<button[^>]*>Sign out<\/button>/);
});

function sessionStatus(cookie?: string) {
  return fetch(`${origin}/auth/session`, {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(5000),
  });
}

test("GET /auth/session reports unauthenticated, authenticated, and signed-out states with 200", async () => {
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
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const activeResponse = await sessionStatus(tokenCookie);
  assert.equal(activeResponse.status, 200);
  assert.match(activeResponse.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.equal(activeResponse.headers.get("cache-control"), "no-store");
  assert.equal(activeResponse.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await activeResponse.json(), { authenticated: true });

  const signedOut = await signOut(tokenCookie, origin, "same-origin", "application/json");
  assert.equal(signedOut.status, 204);

  const revokedResponse = await sessionStatus(tokenCookie);
  assert.equal(revokedResponse.status, 200);
  assert.deepEqual(await revokedResponse.json(), { authenticated: false });
});

test("POST /auth/session is rejected with 405", async () => {
  const response = await fetch(`${origin}/auth/session`, {
    method: "POST",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});
