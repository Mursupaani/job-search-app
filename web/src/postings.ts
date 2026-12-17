export const maxSourceUrlLength = 2048;

export interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  createdAt: string;
}

export type PostingFieldErrors = {
  originalText?: string;
  sourceUrl?: string;
};

export type PostingDraftResult =
  | { ok: true; originalText: string; sourceUrl: string | null }
  | { ok: false; error: string; fieldErrors: PostingFieldErrors };

const controlCharactersPattern = /[\u0000-\u001F\u007F]/;

/** Validates a source URL against http/https and returns a canonical safe URL, or null when invalid. */
export function parseSafeSourceUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== "string" || controlCharactersPattern.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (trimmed === "" || trimmed.length > maxSourceUrlLength) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  return parsed.href;
}

/** Validates a job posting form draft while preserving pasted text whitespace verbatim. */
export function validatePostingDraft(
  originalText: string,
  rawSourceUrl: string,
): PostingDraftResult {
  const fieldErrors: PostingFieldErrors = {};

  if (originalText.trim().length === 0 || originalText.includes("\u0000")) {
    fieldErrors.originalText = "Paste the job posting text before saving.";
  }

  let validatedUrl: string | null = null;
  if (controlCharactersPattern.test(rawSourceUrl)) {
    fieldErrors.sourceUrl = "Source URL must use http:// or https:// without control characters.";
  } else {
    const trimmedUrl = rawSourceUrl.trim();
    if (trimmedUrl !== "") {
      if (trimmedUrl.length > maxSourceUrlLength) {
        fieldErrors.sourceUrl = `Source URL must be at most ${maxSourceUrlLength} characters.`;
      } else if (parseSafeSourceUrl(trimmedUrl) === null) {
        fieldErrors.sourceUrl = "Source URL must be a valid http:// or https:// address.";
      } else {
        validatedUrl = trimmedUrl;
      }
    }
  }

  const firstError = fieldErrors.originalText ?? fieldErrors.sourceUrl;
  if (firstError !== undefined) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return { ok: true, originalText, sourceUrl: validatedUrl };
}

/** Returns a single-line plain-text preview from the first non-empty line of a posting. */
export function formatPostingPreview(originalText: string, maxLength = 80): string {
  for (const line of originalText.split(/\r?\n/)) {
    const collapsed = line.trim().replace(/\s+/g, " ");
    if (collapsed.length > 0) {
      return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength)}…` : collapsed;
    }
  }
  return "Untitled posting";
}

/** Formats an ISO timestamp for readable display in the postings list and detail header. */
export function formatPostingTimestamp(createdAt: string): string {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? createdAt : new Date(parsed).toLocaleString();
}

/** Runtime type guard for SavedPosting payloads returned by the postings API. */
export function isSavedPosting(value: unknown): value is SavedPosting {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "number" &&
    Number.isSafeInteger(record.id) &&
    record.id > 0 &&
    typeof record.originalText === "string" &&
    (record.sourceUrl === null || typeof record.sourceUrl === "string") &&
    typeof record.createdAt === "string" &&
    !Number.isNaN(Date.parse(record.createdAt))
  );
}
