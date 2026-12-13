import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Client } from "pg";
import { hashPassword } from "../src/account-password.ts";

async function postCredentials(body: string) {
  return fetch("https://127.0.0.1:3000/auth/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5000),
  });
}

test("checks fictional account credentials over HTTPS", async (t) => {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  t.after(() => client.end());
  await client.connect();

  const username = "fictional-pilot";
  const email = "Fictional.Pilot@Example.test";
  const password = randomBytes(24).toString("base64url");
  await client.query(
    "INSERT INTO accounts (username, sign_in_email, password_hash) VALUES ($1, $2, $3)",
    [username, email, await hashPassword(password)],
  );

  await t.test("the username and differently capitalized email both verify", async () => {
    for (const identifier of [username, "fictional.pilot@example.test"]) {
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
