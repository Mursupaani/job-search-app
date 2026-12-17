import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getPool, type QueryExecutor } from "./db.ts";
import { checkCredentials } from "./auth-check.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";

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
  action: (db: QueryExecutor, accountId: number) => Promise<T>,
): Promise<{ authenticated: true; result: T } | { authenticated: false }> {
  const token = readSessionToken(request);
  if (!token) {
    return { authenticated: false };
  }

  const pool = getPool();
  const session = await pool.query<{ account_id: number }>(
    `SELECT account_id FROM sessions
     WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP AND revoked_at IS NULL`,
    [hashToken(token)],
  );
  const row = session.rows[0];
  if (!row) {
    return { authenticated: false };
  }
  return { authenticated: true, result: await action(pool, row.account_id) };
}

export async function signIn(request: IncomingMessage, response: ServerResponse): Promise<void> {
  applySecurityHeaders(response);
  if (request.method === "POST" && !isSameOriginRequest(request)) {
    response.writeHead(403).end();
    return;
  }

  await checkCredentials(
    request,
    response,
    async (client, accountId) => {
      if (accountId === null) {
        response.writeHead(401).end();
        return;
      }

      const token = randomBytes(32).toString("base64url");
      const previousToken = readSessionToken(request);
      if (previousToken) {
        await client.query(
          `WITH revoked AS (
             UPDATE sessions
             SET revoked_at = CURRENT_TIMESTAMP
             WHERE token_hash = $3 AND revoked_at IS NULL
           )
           INSERT INTO sessions (token_hash, account_id, expires_at)
           VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
          [hashToken(token), accountId, hashToken(previousToken)],
        );
      } else {
        await client.query(
          `INSERT INTO sessions (token_hash, account_id, expires_at)
           VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
          [hashToken(token), accountId],
        );
      }
      response.writeHead(204, {
        "Set-Cookie": `${cookieName}=${token}; ${cookieAttributes}`,
      }).end();
    },
    "POST /auth/sign-in",
  );
}

export async function getSessionStatus(request: IncomingMessage, response: ServerResponse): Promise<void> {
  applySecurityHeaders(response);
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  try {
    const session = await runWithSession(request, async () => true);
    sendJson(response, 200, { authenticated: session.authenticated });
  } catch (error) {
    logServerError("GET /auth/session", 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not check the session." });
    }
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

export async function signOut(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  applySecurityHeaders(response);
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
    try {
      await getPool().query(
        `UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
         WHERE token_hash = $1 AND revoked_at IS NULL`,
        [hashToken(token)],
      );
    } catch (error) {
      logServerError("POST /auth/sign-out", 500, error);
      if (!response.destroyed && !response.headersSent) {
        response.writeHead(500, {
          "Content-Type": "text/plain; charset=utf-8",
        }).end("Could not sign out.");
      }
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
    Location: "/",
    "Set-Cookie": clearedCookie,
  }).end();
}
