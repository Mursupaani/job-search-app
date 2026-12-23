import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AiCryptoConfigError,
  decryptBinarySecret,
  encryptBinarySecret,
  readMasterEncryptionKey,
  sha256Buffer,
  uploadedFileAad,
} from "./ai-crypto.ts";
import { type QueryExecutor, withTransaction } from "./db.ts";
import { parsePositiveIntId } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, runWithSession } from "./local-session.ts";
import {
  MAX_PDF_BYTES,
  PdfExtractError,
  validatePdfBytes,
} from "./pdf-extract.ts";

const sandboxTimeoutMs = 20_000;

interface UploadedFileRow {
  id: number;
  purpose: "cv_pdf";
  original_filename: string;
  byte_size: number;
  sha256: Buffer;
  created_at: Date;
}

export interface UploadedFileMetadata {
  id: number;
  purpose: "cv_pdf";
  originalFilename: string;
  byteSize: number;
  sha256Hex: string;
  createdAt: string;
}

function serializeMetadata(row: UploadedFileRow): UploadedFileMetadata {
  return {
    id: row.id,
    purpose: row.purpose,
    originalFilename: row.original_filename,
    byteSize: row.byte_size,
    sha256Hex: row.sha256.toString("hex"),
    createdAt: row.created_at.toISOString(),
  };
}

/** Sanitizes the client-supplied filename hint so DB CHECK constraints always pass cleanly. */
function sanitizeFilename(rawHeader: string | string[] | undefined): string {
  const raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!raw) {
    return "cv.pdf";
  }
  const stripped = raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/^.*[/\\]/, "")
    .replace(/[/\\]/g, "")
    .trim();
  if (stripped === "") {
    return "cv.pdf";
  }
  return stripped.length > 255 ? stripped.slice(0, 255).trim() || "cv.pdf" : stripped;
}

async function readPdfBody(
  request: IncomingMessage,
): Promise<{ ok: true; body: Buffer } | { ok: false; status: 400 | 413; error: string }> {
  const contentLengthHeader = request.headers["content-length"];
  if (contentLengthHeader !== undefined) {
    const parsedLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0) {
      return { ok: false, status: 400, error: "Invalid Content-Length header." };
    }
    if (parsedLength > MAX_PDF_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Uploaded PDF exceeds the ${MAX_PDF_BYTES / (1024 * 1024)} MB limit.`,
      };
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_PDF_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Uploaded PDF exceeds the ${MAX_PDF_BYTES / (1024 * 1024)} MB limit.`,
      };
    }
    chunks.push(buf);
  }
  return { ok: true, body: Buffer.concat(chunks, total) };
}

function getSandboxExtractUrl(): string | null {
  const base = process.env.DOCUMENT_SANDBOX_URL?.trim();
  if (!base) {
    return null;
  }
  return `${base.replace(/\/+$/, "")}/extract/pdf`;
}

/** Reads and decrypts an owner-scoped uploaded file envelope from PostgreSQL. */
export async function readUploadedFileBytes(
  db: QueryExecutor,
  ownerId: number,
  fileId: number,
  masterKey: Buffer,
): Promise<{ metadata: UploadedFileMetadata; bytes: Buffer } | null> {
  const result = await db.query<
    UploadedFileRow & { ciphertext: Buffer; iv: Buffer; tag: Buffer }
  >(
    `SELECT id, purpose, original_filename, byte_size, sha256, created_at, ciphertext, iv, tag
     FROM uploaded_files
     WHERE id = $1 AND owner_id = $2`,
    [fileId, ownerId],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  const bytes = decryptBinarySecret(
    { ciphertext: row.ciphertext, iv: row.iv, tag: row.tag },
    masterKey,
    "uploaded-file",
    uploadedFileAad(row.id, ownerId, row.purpose),
  );
  return { metadata: serializeMetadata(row), bytes };
}

async function handleListCvFiles(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const session = await runWithSession(request, async (db, accountId) => {
    const result = await db.query<UploadedFileRow>(
      `SELECT id, purpose, original_filename, byte_size, sha256, created_at
       FROM uploaded_files
       WHERE owner_id = $1 AND purpose = 'cv_pdf'
       ORDER BY created_at DESC, id DESC`,
      [accountId],
    );
    return result.rows.map(serializeMetadata);
  });
  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in required." });
    return;
  }
  sendJson(response, 200, { files: session.result });
}

async function handleUploadCvFile(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!isSameOriginRequest(request)) {
    response.writeHead(403).end();
    return;
  }

  let masterKey: Buffer | null;
  try {
    masterKey = readMasterEncryptionKey();
  } catch (error) {
    if (error instanceof AiCryptoConfigError) {
      sendJson(response, 503, { error: "File encryption key is misconfigured." });
      return;
    }
    throw error;
  }

  const sandboxUrl = getSandboxExtractUrl();

  const outcome = await runWithSession(request, async (_db, accountId) => {
    if (!masterKey) {
      return { kind: "unavailable" as const, status: 503, error: "File encryption is not configured." };
    }
    if (!sandboxUrl) {
      return { kind: "unavailable" as const, status: 503, error: "Document sandbox is not configured." };
    }

    const bodyResult = await readPdfBody(request);
    if (!bodyResult.ok) {
      return {
        kind: "error" as const,
        status: bodyResult.status,
        error: bodyResult.error,
        code: bodyResult.status === 413 ? "PDF_TOO_LARGE" : "PDF_INVALID",
      };
    }

    const pdfBytes = bodyResult.body;
    try {
      validatePdfBytes(pdfBytes);
    } catch (error) {
      if (error instanceof PdfExtractError) {
        return {
          kind: "error" as const,
          status: error.status,
          error: error.message,
          code: error.code,
          fallback: error.fallback,
        };
      }
      throw error;
    }

    let sandboxResponse: Response;
    try {
      sandboxResponse = await fetch(sandboxUrl, {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: new Uint8Array(pdfBytes),
        signal: AbortSignal.timeout(sandboxTimeoutMs),
      });
    } catch {
      return {
        kind: "error" as const,
        status: 503,
        error: "Document sandbox is temporarily unavailable. Please try again or use Paste CV text.",
        code: "SANDBOX_UNAVAILABLE",
        fallback: "paste_cv_text" as const,
      };
    }

    const sandboxPayload = (await sandboxResponse.json().catch(() => null)) as
      | { text?: unknown; pageCount?: unknown; error?: unknown; code?: unknown; fallback?: unknown }
      | null;

    if (!sandboxResponse.ok) {
      const status = sandboxResponse.status >= 400 && sandboxResponse.status < 600
        ? sandboxResponse.status
        : 422;
      return {
        kind: "error" as const,
        status,
        error: typeof sandboxPayload?.error === "string"
          ? sandboxPayload.error
          : "Could not extract text from this PDF. Please use Paste CV text instead.",
        code: typeof sandboxPayload?.code === "string"
          ? sandboxPayload.code
          : "PDF_EXTRACTION_FAILED",
        ...(sandboxPayload?.fallback === "paste_cv_text"
          ? { fallback: "paste_cv_text" as const }
          : {}),
      };
    }

    const extractedText = typeof sandboxPayload?.text === "string" ? sandboxPayload.text : "";
    const pageCount = typeof sandboxPayload?.pageCount === "number" ? sandboxPayload.pageCount : 0;
    const filename = sanitizeFilename(request.headers["x-filename"]);
    const digest = sha256Buffer(pdfBytes);

    const saved = await withTransaction(async (client) => {
      const idResult = await client.query<{ id: number }>(
        `SELECT nextval(pg_get_serial_sequence('uploaded_files', 'id'))::int AS id`,
      );
      const fileId = idResult.rows[0].id;
      const envelope = encryptBinarySecret(
        pdfBytes,
        masterKey,
        "uploaded-file",
        uploadedFileAad(fileId, accountId, "cv_pdf"),
      );
      const inserted = await client.query<UploadedFileRow>(
        `INSERT INTO uploaded_files (
           id, owner_id, purpose, original_filename, byte_size, sha256, ciphertext, iv, tag
         )
         OVERRIDING SYSTEM VALUE
         VALUES ($1, $2, 'cv_pdf', $3, $4, $5, $6, $7, $8)
         RETURNING id, purpose, original_filename, byte_size, sha256, created_at`,
        [
          fileId,
          accountId,
          filename,
          pdfBytes.length,
          digest,
          envelope.ciphertext,
          envelope.iv,
          envelope.tag,
        ],
      );
      return serializeMetadata(inserted.rows[0]);
    });

    return { kind: "created" as const, file: saved, extractedText, pageCount };
  });

  if (!outcome.authenticated) {
    sendJson(response, 401, { error: "Sign in required." });
    return;
  }

  const res = outcome.result;
  if (res.kind === "unavailable") {
    sendJson(response, res.status, { error: res.error });
    return;
  }
  if (res.kind === "error") {
    sendJson(response, res.status, {
      error: res.error,
      code: res.code,
      ...(res.fallback ? { fallback: res.fallback } : {}),
    });
    return;
  }

  sendJson(
    response,
    201,
    {
      file: res.file,
      extractedText: res.extractedText,
      pageCount: res.pageCount,
    },
    { Location: `/api/profile/cv-files/${res.file.id}` },
  );
}

async function handleDeleteCvFile(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (!isSameOriginRequest(request)) {
    response.writeHead(403).end();
    return;
  }

  const fileId = parsePositiveIntId(rawId);
  const outcome = await runWithSession(request, async (db, accountId) => {
    if (fileId === null) {
      return false;
    }
    const deleted = await db.query(
      `DELETE FROM uploaded_files WHERE id = $1 AND owner_id = $2 AND purpose = 'cv_pdf'`,
      [fileId, accountId],
    );
    return (deleted.rowCount ?? 0) > 0;
  });

  if (!outcome.authenticated) {
    sendJson(response, 401, { error: "Sign in required." });
    return;
  }
  if (!outcome.result) {
    sendJson(response, 404, { error: "File not found." });
    return;
  }
  response.writeHead(204).end();
}

/** Routes authenticated owner-scoped /api/profile/cv-files endpoints. */
export async function handleCvFilesRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);
  try {
    if (path === "/api/profile/cv-files") {
      if (request.method === "GET") {
        await handleListCvFiles(request, response);
        return;
      }
      if (request.method === "POST") {
        await handleUploadCvFile(request, response);
        return;
      }
      response.writeHead(405, { Allow: "GET, POST" }).end();
      return;
    }

    const itemMatch = /^\/api\/profile\/cv-files\/([^/]+)$/.exec(path);
    if (itemMatch) {
      if (request.method === "DELETE") {
        await handleDeleteCvFile(request, response, itemMatch[1]);
        return;
      }
      response.writeHead(405, { Allow: "DELETE" }).end();
      return;
    }

    response.writeHead(404).end();
  } catch (error) {
    logServerError(`${request.method ?? "UNKNOWN"} ${path}`, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not process CV file request." });
    }
  }
}
