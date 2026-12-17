import type { IncomingMessage, ServerResponse } from "node:http";
import { getPool, type QueryExecutor } from "./db.ts";
import { PasswordHashBusyError, verifyAccountPassword } from "./account-password.ts";
import { logServerError, sendJson } from "./http-response.ts";

const maxBodyBytes = 8192;

export async function checkCredentials(
  request: IncomingMessage,
  response: ServerResponse,
  complete: (db: QueryExecutor, accountId: number | null) => Promise<void> | void,
  route = "POST /auth/sign-in",
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }

  const mediaType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    sendJson(response, 415, { error: "Expected application/json" });
    return;
  }

  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBodyBytes) {
        sendJson(response, 413, { error: "Request body is too large" }, { Connection: "close" });
        return;
      }
      chunks.push(chunk);
    }

    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      sendJson(response, 400, { error: "Invalid JSON" });
      return;
    }

    if (typeof body !== "object" || body === null ||
        !("identifier" in body) || typeof body.identifier !== "string" ||
        !body.identifier || body.identifier.includes("\u0000") ||
        !("password" in body) || typeof body.password !== "string" || !body.password) {
      sendJson(response, 400, { error: "Expected an identifier and password" });
      return;
    }

    const pool = getPool();
    const accountId = await verifyAccountPassword(pool, body.identifier, body.password);
    await complete(pool, accountId);
  } catch (error) {
    if (error instanceof PasswordHashBusyError) {
      if (!response.destroyed && !response.headersSent) {
        sendJson(
          response,
          503,
          { error: "Sign-in is temporarily busy. Try again shortly." },
          { "Retry-After": "1" },
        );
      }
      return;
    }
    logServerError(route, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not check credentials" });
    }
  }
}
