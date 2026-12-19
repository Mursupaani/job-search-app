import type { IncomingMessage, ServerResponse } from "node:http";
import { isJsonContentType, parseHttpUrl, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";

const maxPostingMetadataLength = 200;
const singleLineControlPattern = /[\u0000-\u001F\u007F]/;

interface PostingRow {
  id: number;
  original_text: string;
  source_url: string | null;
  company_name: string | null;
  position_title: string | null;
  created_at: Date;
}

interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  companyName: string | null;
  positionTitle: string | null;
  createdAt: string;
}

type MetadataFieldName = "companyName" | "positionTitle";

type MetadataParseResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

type PostingInputResult =
  | {
      ok: true;
      originalText: string;
      sourceUrl: string | null;
      companyName: string | null;
      positionTitle: string | null;
    }
  | { ok: false; error: string };

type PostingPatchInputResult =
  | {
      ok: true;
      hasCompanyName: boolean;
      companyName: string | null;
      hasPositionTitle: boolean;
      positionTitle: string | null;
    }
  | { ok: false; error: string };

function formatPosting(row: PostingRow): SavedPosting {
  return {
    id: row.id,
    originalText: row.original_text,
    sourceUrl: row.source_url,
    companyName: row.company_name,
    positionTitle: row.position_title,
    createdAt: row.created_at.toISOString(),
  };
}

function parseOptionalMetadataText(
  raw: unknown,
  fieldName: MetadataFieldName,
): MetadataParseResult {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string" || singleLineControlPattern.test(raw)) {
    return { ok: false, error: `Invalid ${fieldName}` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (trimmed.length > maxPostingMetadataLength) {
    return {
      ok: false,
      error: `${fieldName} must be at most ${maxPostingMetadataLength} characters`,
    };
  }
  return { ok: true, value: trimmed };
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

  const rawCompanyName = Object.hasOwn(record, "companyName") ? record.companyName : undefined;
  const parsedCompanyName = parseOptionalMetadataText(rawCompanyName, "companyName");
  if (!parsedCompanyName.ok) {
    return { ok: false, error: parsedCompanyName.error };
  }

  const rawPositionTitle = Object.hasOwn(record, "positionTitle") ? record.positionTitle : undefined;
  const parsedPositionTitle = parseOptionalMetadataText(rawPositionTitle, "positionTitle");
  if (!parsedPositionTitle.ok) {
    return { ok: false, error: parsedPositionTitle.error };
  }

  return {
    ok: true,
    originalText,
    sourceUrl: parsedUrl.value,
    companyName: parsedCompanyName.value,
    positionTitle: parsedPositionTitle.value,
  };
}

function parsePostingPatchInput(body: unknown): PostingPatchInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object" };
  }

  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "companyName" && key !== "positionTitle") {
      return { ok: false, error: "Only companyName and positionTitle can be updated" };
    }
  }

  const hasCompanyName = Object.hasOwn(record, "companyName");
  const hasPositionTitle = Object.hasOwn(record, "positionTitle");
  if (!hasCompanyName && !hasPositionTitle) {
    return { ok: false, error: "Provide companyName or positionTitle to update" };
  }

  let companyName: string | null = null;
  if (hasCompanyName) {
    const parsed = parseOptionalMetadataText(record.companyName, "companyName");
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    companyName = parsed.value;
  }

  let positionTitle: string | null = null;
  if (hasPositionTitle) {
    const parsed = parseOptionalMetadataText(record.positionTitle, "positionTitle");
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    positionTitle = parsed.value;
  }

  return {
    ok: true,
    hasCompanyName,
    companyName,
    hasPositionTitle,
    positionTitle,
  };
}

async function listPostings(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const session = await runWithSession(request, async (client, accountId) => {
    const result = await client.query<PostingRow>(
      `SELECT id, original_text, source_url, company_name, position_title, created_at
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

async function readMutationJsonBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<unknown | undefined> {
  // Check session presence, CSRF headers, media type, and payload before opening a DB connection.
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return undefined;
  }

  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return undefined;
  }

  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Expected application/json" });
    return undefined;
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) {
    sendJson(
      response,
      bodyResult.status,
      { error: bodyResult.error },
      bodyResult.status === 413 ? { Connection: "close" } : undefined,
    );
    return undefined;
  }

  return bodyResult.body;
}

async function createPosting(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const body = await readMutationJsonBody(request, response);
  if (body === undefined) {
    return;
  }

  const input = parsePostingInput(body);
  if (!input.ok) {
    sendJson(response, 400, { error: input.error });
    return;
  }

  const session = await runWithSession(request, async (client, accountId) => {
    const result = await client.query<PostingRow>(
      `INSERT INTO job_postings (owner_id, original_text, source_url, company_name, position_title)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, original_text, source_url, company_name, position_title, created_at`,
      [accountId, input.originalText, input.sourceUrl, input.companyName, input.positionTitle],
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

async function getPostingById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  // Authenticate before rejecting malformed IDs so unauthenticated probes consistently get 401.
  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (client, accountId) => {
    if (postingId === null) {
      return null;
    }
    const result = await client.query<PostingRow>(
      `SELECT id, original_text, source_url, company_name, position_title, created_at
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
}

async function updatePostingById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  const body = await readMutationJsonBody(request, response);
  if (body === undefined) {
    return;
  }

  const input = parsePostingPatchInput(body);
  if (!input.ok) {
    sendJson(response, 400, { error: input.error });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (client, accountId) => {
    if (postingId === null) {
      return null;
    }
    const result = await client.query<PostingRow>(
      `UPDATE job_postings
       SET company_name = CASE WHEN $3::boolean THEN $4::text ELSE company_name END,
           position_title = CASE WHEN $5::boolean THEN $6::text ELSE position_title END
       WHERE id = $1 AND owner_id = $2
       RETURNING id, original_text, source_url, company_name, position_title, created_at`,
      [
        postingId,
        accountId,
        input.hasCompanyName,
        input.companyName,
        input.hasPositionTitle,
        input.positionTitle,
      ],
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

/** Handles authenticated single-posting reads (`GET`) and metadata updates (`PATCH`), hiding cross-account IDs as 404. */
export async function handlePostingById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    if (request.method === "GET") {
      await getPostingById(request, response, rawId);
      return;
    }
    if (request.method === "PATCH") {
      await updatePostingById(request, response, rawId);
      return;
    }
    sendJson(response, 405, { error: "Use GET or PATCH" }, { Allow: "GET, PATCH" });
  } catch (error) {
    const isPatch = request.method === "PATCH";
    const route = isPatch ? "PATCH /api/postings/:id" : "GET /api/postings/:id";
    const message = isPatch ? "Could not update job posting" : "Could not load job posting";
    logServerError(route, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: message });
    }
  }
}
