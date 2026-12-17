import type { IncomingMessage, ServerResponse } from "node:http";
import { isJsonContentType, parseHttpUrl, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";

interface PostingRow {
  id: number;
  original_text: string;
  source_url: string | null;
  created_at: Date;
}

interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  createdAt: string;
}

type PostingInputResult =
  | { ok: true; originalText: string; sourceUrl: string | null }
  | { ok: false; error: string };

function formatPosting(row: PostingRow): SavedPosting {
  return {
    id: row.id,
    originalText: row.original_text,
    sourceUrl: row.source_url,
    createdAt: row.created_at.toISOString(),
  };
}

function parsePostingInput(body: unknown): PostingInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object" };
  }

  const record = body as Record<string, unknown>;
  const originalText = Object.hasOwn(record, "originalText") ? record.originalText : undefined;
  // Reject NUL bytes because PostgreSQL text columns prohibit 0x00; preserve pasted whitespace verbatim.
  if (
    typeof originalText !== "string" ||
    originalText.trim().length === 0 ||
    originalText.includes("\u0000")
  ) {
    return { ok: false, error: "Expected non-empty originalText" };
  }

  const rawUrl = Object.hasOwn(record, "sourceUrl") ? record.sourceUrl : undefined;
  const parsedUrl = parseHttpUrl(rawUrl, "sourceUrl", { required: false });
  if (!parsedUrl.ok) {
    return { ok: false, error: parsedUrl.error };
  }

  return { ok: true, originalText, sourceUrl: parsedUrl.value };
}

async function listPostings(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const session = await runWithSession(request, async (client, accountId) => {
    const result = await client.query<PostingRow>(
      `SELECT id, original_text, source_url, created_at
       FROM job_postings
       WHERE owner_id = $1
       ORDER BY created_at DESC, id DESC`,
      [accountId],
    );
    return result.rows.map(formatPosting);
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }

  sendJson(response, 200, { postings: session.result });
}

async function createPosting(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  // Check session presence, CSRF headers, media type, and payload before opening a DB connection.
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }

  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Expected application/json" });
    return;
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) {
    sendJson(
      response,
      bodyResult.status,
      { error: bodyResult.error },
      bodyResult.status === 413 ? { Connection: "close" } : undefined,
    );
    return;
  }

  const input = parsePostingInput(bodyResult.body);
  if (!input.ok) {
    sendJson(response, 400, { error: input.error });
    return;
  }

  const session = await runWithSession(request, async (client, accountId) => {
    const result = await client.query<PostingRow>(
      `INSERT INTO job_postings (owner_id, original_text, source_url)
       VALUES ($1, $2, $3)
       RETURNING id, original_text, source_url, created_at`,
      [accountId, input.originalText, input.sourceUrl],
    );
    return formatPosting(result.rows[0]);
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }

  sendJson(response, 201, session.result, {
    Location: `/api/postings/${session.result.id}`,
  });
}

/** Handles authenticated listing (`GET /api/postings`) and creation (`POST /api/postings`). */
export async function handlePostingsCollection(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    if (request.method === "GET") {
      await listPostings(request, response);
      return;
    }
    if (request.method === "POST") {
      await createPosting(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
  } catch (error) {
    const route = request.method === "POST" ? "POST /api/postings" : "GET /api/postings";
    logServerError(route, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not process job posting" });
    }
  }
}

/** Handles authenticated single-posting reads (`GET /api/postings/:id`), hiding cross-account IDs as 404. */
export async function handlePostingById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
    return;
  }

  try {
    // Authenticate before rejecting malformed IDs so unauthenticated probes consistently get 401.
    const postingId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (postingId === null) {
        return null;
      }
      const result = await client.query<PostingRow>(
        `SELECT id, original_text, source_url, created_at
         FROM job_postings
         WHERE id = $1 AND owner_id = $2`,
        [postingId, accountId],
      );
      const row = result.rows[0];
      return row ? formatPosting(row) : null;
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    if (!session.result) {
      sendJson(response, 404, { error: "Posting not found" });
      return;
    }

    sendJson(response, 200, session.result);
  } catch (error) {
    logServerError("GET /api/postings/:id", 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not load job posting" });
    }
  }
}
