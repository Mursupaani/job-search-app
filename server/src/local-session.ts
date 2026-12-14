import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Client } from "pg";
import { checkCredentials } from "./auth-check.ts";

const origin = "https://127.0.0.1:3000";
const cookieName = "__Host-job-search-session";

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export async function signIn(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "POST" && request.headers.origin !== origin) {
    response.writeHead(403).end();
    return;
  }

  await checkCredentials(request, response, async (client, accountId) => {
    if (accountId === null) {
      response.writeHead(401).end();
      return;
    }

    const token = randomBytes(32).toString("base64url");
    await client.query(
      `INSERT INTO sessions (token_hash, account_id, expires_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
      [hashToken(token), accountId],
    );
    response.writeHead(204, {
      "Set-Cookie": `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    }).end();
  });
}

export async function showSignedInPage(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  const cookie = request.headers.cookie?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = cookie?.slice(cookieName.length + 1);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    response.writeHead(401).end("Sign in first.");
    return;
  }

  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    let active: boolean;
    try {
      await client.connect();
      const session = await client.query(
        `SELECT 1 FROM sessions
         WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP AND revoked_at IS NULL`,
        [hashToken(token)],
      );
      active = session.rowCount === 1;
    } finally {
      await client.end();
    }

    if (!active) {
      response.writeHead(401).end("Sign in first.");
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Signed in</title><h1>Signed in</h1></html>');
  } catch {
    response.writeHead(500).end("Could not check the session.");
  }
}
