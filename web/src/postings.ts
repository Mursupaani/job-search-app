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

/** Returns a short single-line excerpt starting from the second non-empty line (or remainder). */
export function formatPostingSnippet(originalText: string, maxLength = 120): string {
  const nonEmptyLines = originalText
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line.length > 0);
  if (nonEmptyLines.length <= 1) {
    return "";
  }
  const combined = nonEmptyLines.slice(1).join(" · ");
  return combined.length > maxLength ? `${combined.slice(0, maxLength)}…` : combined;
}

/** Formats an ISO timestamp for readable display in the postings list and detail header. */
export function formatPostingTimestamp(createdAt: string): string {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? createdAt : new Date(parsed).toLocaleString();
}

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Formats an ISO timestamp into a compact relative or short calendar date label. */
export function formatRelativePostingDate(createdAt: string, nowMs: number = Date.now()): string {
  const parsedMs = Date.parse(createdAt);
  if (Number.isNaN(parsedMs)) {
    return createdAt;
  }

  const diffMs = nowMs - parsedMs;
  if (diffMs >= 0 && diffMs < 60_000) {
    return "Just now";
  }
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}m ago`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
  }

  const date = new Date(parsedMs);
  const nowDate = new Date(nowMs);
  if (diffMs >= 86_400_000 && diffMs < 172_800_000) {
    return "Yesterday";
  }

  const month = shortMonths[date.getMonth()];
  const day = date.getDate();
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${month} ${day}`;
  }
  return `${month} ${day}, ${date.getFullYear()}`;
}

/** Extracts a clean hostname without a leading "www." from a safe http/https URL. */
export function formatSourceHostname(rawUrl: string | null | undefined): string | null {
  const safe = parseSafeSourceUrl(rawUrl);
  if (safe === null) {
    return null;
  }
  try {
    return new URL(safe).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

/** Filters saved postings client-side by case-insensitive substring match against text or URL. */
export function filterPostings(
  postings: readonly SavedPosting[],
  query: string,
): SavedPosting[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [...postings];
  }
  return postings.filter(
    (posting) =>
      posting.originalText.toLowerCase().includes(needle) ||
      (posting.sourceUrl !== null && posting.sourceUrl.toLowerCase().includes(needle)),
  );
}

/** Counts words and characters in a posting draft. */
export function countPostingStats(text: string): { words: number; chars: number } {
  const trimmed = text.trim();
  return {
    words: trimmed === "" ? 0 : trimmed.split(/\s+/).length,
    chars: text.length,
  };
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
