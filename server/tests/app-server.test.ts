import assert from "node:assert/strict";
import { test } from "node:test";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

let account: ReturnType<typeof createFictionalAccount> | undefined;
function getAccount() {
  return account ??= createFictionalAccount("fictional-app-pilot", "Fictional.App.Pilot@Example.test");
}

function signIn(identifier: string, password: string) {
  return fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
}

function sessionStatus(cookie?: string) {
  return fetch(`${origin}/auth/session`, {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(5000),
  });
}

function signOut(cookie?: string, accept?: string) {
  const headers = new Headers({
    Origin: origin,
    "Sec-Fetch-Site": "same-origin",
  });
  if (cookie) headers.set("Cookie", cookie);
  if (accept !== undefined) headers.set("Accept", accept);

  return fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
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
  const initialSession = await sessionStatus();
  assert.equal(initialSession.status, 200);
  assert.deepEqual(await initialSession.json(), { authenticated: false });

  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const activeSession = await sessionStatus(tokenCookie);
  assert.equal(activeSession.status, 200);
  assert.deepEqual(await activeSession.json(), { authenticated: true });

  const signedOut = await signOut(tokenCookie);
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.get("location"), "/");
  assert.equal(signedOut.headers.get("cache-control"), "no-store");
  assertClearedSessionCookie(signedOut.headers.get("set-cookie"));

  const revokedSession = await sessionStatus(tokenCookie);
  assert.equal(revokedSession.status, 200);
  assert.deepEqual(await revokedSession.json(), { authenticated: false });

  const idempotentSignOut = await signOut();
  assert.equal(idempotentSignOut.status, 303);
  assert.equal(idempotentSignOut.headers.get("location"), "/");
  assertClearedSessionCookie(idempotentSignOut.headers.get("set-cookie"));
});

test("product app handles JSON sign-out with 204 and no Location header", async () => {
  const { email, password } = await getAccount();
  const signedIn = await signIn(email.toLowerCase(), password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

  const signedOut = await signOut(tokenCookie, "application/json");
  assert.equal(signedOut.status, 204);
  assert.equal(signedOut.headers.get("cache-control"), "no-store");
  assert.equal(signedOut.headers.has("location"), false);
  assertClearedSessionCookie(signedOut.headers.get("set-cookie"));

  const revokedSession = await sessionStatus(tokenCookie);
  assert.equal(revokedSession.status, 200);
  assert.deepEqual(await revokedSession.json(), { authenticated: false });
});

test("product app returns 404 for exercise-only routes", async () => {
  const { username, password } = await getAccount();
  const signedIn = await signIn(username, password);
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const tokenCookie = setCookie.split(";", 1)[0];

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
});
