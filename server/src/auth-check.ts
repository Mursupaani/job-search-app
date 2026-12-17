import type { IncomingMessage, ServerResponse } from "node:http";
import { getPool, type QueryExecutor } from "./db.ts";
import { PasswordHashBusyError, verifyAccountPassword } from "./account-password.ts";

const maxBodyBytes = 8192;

function sendResult(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  response.end(JSON.stringify(body));
}

export async function checkCredentials(
  request: IncomingMessage,
  response: ServerResponse,
  complete: (db: QueryExecutor, accountId: number | null) => Promise<void> | void,
): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    sendResult(response, 405, { error: "Use POST" });
    return;
  }

  const mediaType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    sendResult(response, 415, { error: "Expected application/json" });
    return;
  }

  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBodyBytes) {
        response.setHeader("Connection", "close");
        sendResult(response, 413, { error: "Request body is too large" });
        return;
      }
      chunks.push(chunk);
    }

    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      sendResult(response, 400, { error: "Invalid JSON" });
      return;
    }

    if (typeof body !== "object" || body === null ||
        !("identifier" in body) || typeof body.identifier !== "string" ||
        !body.identifier || body.identifier.includes("\u0000") ||
        !("password" in body) || typeof body.password !== "string" || !body.password) {
      sendResult(response, 400, { error: "Expected an identifier and password" });
      return;
    }

    const pool = getPool();
    const accountId = await verifyAccountPassword(pool, body.identifier, body.password);
    await complete(pool, accountId);
  } catch (error) {
    if (!response.destroyed && !response.headersSent) {
      if (error instanceof PasswordHashBusyError) {
        response.setHeader("Retry-After", "1");
        sendResult(response, 503, {
          error: "Sign-in is temporarily busy. Try again shortly.",
        });
        return;
      }
      sendResult(response, 500, { error: "Could not check credentials" });
    }
  }
}
