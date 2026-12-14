import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Client } from "pg";
import { checkCredentials } from "./auth-check.ts";

const origin = "https://127.0.0.1:3000";
const cookieName = "__Host-job-search-session";
const cookieAttributes = "Path=/; Secure; HttpOnly; SameSite=Lax";

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export function isSameOriginRequest(request: IncomingMessage): boolean {
  const secFetchSite = request.headers["sec-fetch-site"];
  if (secFetchSite !== undefined && secFetchSite !== "same-origin") {
    return false;
  }
  return request.headers.origin === origin;
}

export function readSessionToken(request: IncomingMessage): string | null {
  const cookie = request.headers.cookie?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export async function runWithSession<T>(
  request: IncomingMessage,
  action: (client: Client, accountId: number) => Promise<T>,
): Promise<{ authenticated: true; result: T } | { authenticated: false }> {
  const token = readSessionToken(request);
  if (!token) {
    return { authenticated: false };
  }

  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const session = await client.query<{ account_id: number }>(
      `SELECT account_id FROM sessions
       WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP AND revoked_at IS NULL`,
      [hashToken(token)],
    );
    const row = session.rows[0];
    if (!row) {
      return { authenticated: false };
    }
    return { authenticated: true, result: await action(client, row.account_id) };
  } finally {
    await client.end();
  }
}

export async function signIn(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "POST" && !isSameOriginRequest(request)) {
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
      "Set-Cookie": `${cookieName}=${token}; ${cookieAttributes}`,
    }).end();
  });
}

export async function getSessionStatus(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  try {
    const session = await runWithSession(request, async () => true);
    response.writeHead(200, {
      "Content-Type": "application/json",
    }).end(JSON.stringify({ authenticated: session.authenticated }));
  } catch {
    response.writeHead(500, {
      "Content-Type": "application/json",
    }).end(JSON.stringify({ error: "Could not check the session." }));
  }
}

export async function showSignedInPage(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  try {
    const session = await runWithSession(request, async () => true);
    if (!session.authenticated) {
      response.writeHead(401).end("Sign in first.");
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Signed in</title><main><h1>Signed in</h1><form method="post" action="/auth/sign-out"><button>Sign out</button></form></main></html>');
  } catch {
    response.writeHead(500).end("Could not check the session.");
  }
}

function acceptsJson(request: IncomingMessage): boolean {
  const accept = request.headers.accept;
  if (!accept) {
    return false;
  }
  return accept
    .split(",")
    .some((part) => part.split(";", 1)[0].trim().toLowerCase() === "application/json");
}

export async function signOut(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return;
  }

  if (!isSameOriginRequest(request)) {
    response.writeHead(403).end();
    return;
  }

  const token = readSessionToken(request);
  if (token) {
    const client = new Client({ connectionTimeoutMillis: 5000 });
    try {
      try {
        await client.connect();
        await client.query(
          `UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
           WHERE token_hash = $1 AND revoked_at IS NULL`,
          [hashToken(token)],
        );
      } finally {
        await client.end();
      }
    } catch {
      response.writeHead(500).end("Could not sign out.");
      return;
    }
  }

  const clearedCookie = `${cookieName}=; ${cookieAttributes}; Max-Age=0`;
  if (acceptsJson(request)) {
    response.writeHead(204, {
      "Set-Cookie": clearedCookie,
    }).end();
    return;
  }

  response.writeHead(303, {
    Location: "/auth/check-form",
    "Set-Cookie": clearedCookie,
  }).end();
}
