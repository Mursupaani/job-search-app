import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { hashPassword } from "../src/account-password.ts";

export async function createFictionalAccount() {
  const username = "fictional-pilot";
  const email = "Fictional.Pilot@Example.test";
  const password = randomBytes(24).toString("base64url");
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query(
      "INSERT INTO accounts (username, sign_in_email, password_hash) VALUES ($1, $2, $3)",
      [username, email, await hashPassword(password)],
    );
    return { username, email, password };
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const { username, email, password } = await createFictionalAccount();
  console.log(`Fictional username: ${username}\nFictional email: ${email}\nDisposable password: ${password}`);
}
