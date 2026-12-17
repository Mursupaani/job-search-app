import type { IncomingMessage } from "node:http";

export const maxBodyBytes = 65536;
export const maxHttpUrlLength = 2048;
export const maxPgInt = 2_147_483_647;

export type JsonBodyResult =
  | { ok: true; body: unknown }
  | { ok: false; status: 400 | 413; error: string };

export type UrlParseResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

/** Parses a positive 32-bit PostgreSQL integer ID; returns null so invalid IDs map uniformly to 404. */
export function parsePositiveIntId(rawId: string): number | null {
  if (!/^[1-9]\d*$/.test(rawId)) {
    return null;
  }
  const id = Number(rawId);
  return Number.isSafeInteger(id) && id <= maxPgInt ? id : null;
}

/** Checks that the request Content-Type header declares application/json. */
export function isJsonContentType(request: IncomingMessage): boolean {
  const mediaType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json";
}

/** Reads and parses a UTF-8 JSON request body up to maxBodyBytes (64 KiB). */
export async function readJsonBody(request: IncomingMessage): Promise<JsonBodyResult> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      return { ok: false, status: 413, error: "Request body is too large" };
    }
    chunks.push(chunk);
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
}

/** Validates an http or https URL string (with optional null/blank allowance) using WHATWG URL parsing. */
export function parseHttpUrl(
  raw: unknown,
  fieldName: string,
  options: { required: boolean },
): UrlParseResult {
  if (raw === undefined || raw === null) {
    return options.required
      ? { ok: false, error: `${fieldName} is required` }
      : { ok: true, value: null };
  }

  if (typeof raw !== "string" || /[\u0000-\u001F\u007F]/.test(raw)) {
    return { ok: false, error: `Invalid ${fieldName}` };
  }

  const trimmed = raw.trim();
  if (trimmed === "") {
    return options.required
      ? { ok: false, error: `${fieldName} is required` }
      : { ok: true, value: null };
  }

  if (trimmed.length > maxHttpUrlLength) {
    return { ok: false, error: `${fieldName} is too long` };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid ${fieldName}` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `${fieldName} must use http or https` };
  }

  return { ok: true, value: trimmed };
}
