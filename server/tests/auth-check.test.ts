import assert from "node:assert/strict";
import { test } from "node:test";
import { createFictionalAccount } from "./fictional-account.ts";

async function postCredentials(body: string) {
  return fetch("https://127.0.0.1:3000/auth/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5000),
  });
}

test("serves the browser credential-check form in the local exercise", async () => {
  const response = await fetch("https://127.0.0.1:3000/auth/check-form", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/);
  assert.match(await response.text(), /<input[^>]+type="password"/);
});

test("serves the browser script in the local exercise", async () => {
  const response = await fetch("https://127.0.0.1:3000/auth/check-form.js", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/javascript\b/);
});

test("checks fictional account credentials over HTTPS", async (t) => {
  const { username, email, password } = await createFictionalAccount();

  await t.test("the username and differently capitalized email both verify", async () => {
    for (const identifier of [username, email.toLowerCase()]) {
      const response = await postCredentials(JSON.stringify({ identifier, password }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { verified: true });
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
