export const maxSourceUrlLength = 2048;
export const maxPostingMetadataLength = 200;

export type PostingViewFilter =
  | "all"
  | "matches"
  | "needs_review"
  | "incomplete"
  | "below_minimums";

export type MatchOutcome = "match" | "needs_review" | "below_minimums" | "incomplete";

export interface ExtractedBenefit {
  name: string;
  condition: string | null;
}

export interface ScoreSummary {
  min: number | null;
  max: number | null;
  value: number | null;
  status: string;
}

export interface AssessmentCriterionView {
  id: number;
  criterionType: "skill" | "preference";
  name: string;
  skillImportance: "essential" | "bonus" | null;
  skillMatch: "full" | "partial" | "gap" | "unknown" | null;
  preferenceId: number | null;
  preferencePool: string | null;
  criterionKey: string | null;
  qualitativeFit: string | null;
  rating: number | null;
  numericValue: number | null;
  numericLow: number | null;
  numericHigh: number | null;
  numericUnit: string | null;
  selectedOption: string | null;
  dailyOfficeAccess: "confirmed" | "unclear" | "not_applicable" | null;
  postingEvidence: string | null;
  profileEvidence: string | null;
}

export interface PostingAssessmentView {
  outcome: MatchOutcome;
  skills: ScoreSummary;
  interests: ScoreSummary;
  practicalFit: ScoreSummary;
  scoreBreakdown: Record<string, unknown>;
  reviewSummary: string | null;
  isStale: boolean;
  assessedAt: string;
  recalculatedAt: string;
  criteria?: AssessmentCriterionView[];
}

export interface JobAiRequestSummary {
  attemptId: string;
  taskType: string;
  modelId: string;
  status: string;
  requiresPreview: boolean;
  payloadHashHex: string | null;
  maxOutputTokens: number;
  estimatedInputTokens: number;
  blockReason: string | null;
  errorCode: string | null;
  redactedPreview?: {
    systemInstruction: string;
    promptText: string;
    maxOutputTokens: number;
    modelId: string;
  } | null;
  uncertainSpans?: Array<{
    id: string;
    kind: string;
    start: number;
    end: number;
    text: string;
    snippet: string;
    reason: string;
    suggestedReplacement: string;
  }>;
  autoRedactions?: number;
  confirmNonce?: string;
}

export interface BackgroundJobView {
  id: number;
  jobType:
    | "posting_assessment"
    | "cv_extract"
    | "cv_draft"
    | "cover_letter_draft"
    | "consistency_check"
    | "company_summary";
  postingId: number | null;
  companyId?: number | null;
  uploadedFileId: number | null;
  status: string;
  aiRequestAttemptId: string | null;
  resultSummary: Record<string, unknown> | null;
  errorMessage: string | null;
  runAfter: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  aiRequest?: JobAiRequestSummary | null;
}

export interface PostingViewCounts {
  all: number;
  matches: number;
  needsReview: number;
  incomplete: number;
  belowMinimums: number;
  staleCount: number;
}

export interface CompanyCloseMatch {
  id: number;
  name: string;
  reason: "normalized_match" | "contains" | "similar_name";
}

export interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  companyId?: number | null;
  companyName: string | null;
  positionTitle: string | null;
  applicationId?: number | null;
  companyCloseMatches?: CompanyCloseMatch[];
  createdAt: string;
  appliedAt?: string | null;
  passedAt?: string | null;
  isCompleteOverride?: boolean;
  summary?: string | null;
  location?: string | null;
  workArrangement?: string | null;
  salaryRange?: string | null;
  contractType?: string | null;
  publicationDate?: string | null;
  applicationDeadlineDate?: string | null;
  extractedBenefits?: ExtractedBenefit[];
  hintsAtUnstatedBenefits?: boolean;
  userConfirmedDetails?: Record<string, unknown>;
  assessment?: PostingAssessmentView | null;
  activeJob?: BackgroundJobView | null;
}

export type PostingMetadataFieldErrors = {
  positionTitle?: string;
  companyName?: string;
};

export type PostingFieldErrors = PostingMetadataFieldErrors & {
  originalText?: string;
  sourceUrl?: string;
};

export type PostingMetadataResult =
  | { ok: true; positionTitle: string | null; companyName: string | null }
  | { ok: false; error: string; fieldErrors: PostingMetadataFieldErrors };

export type PostingDraftResult =
  | {
      ok: true;
      originalText: string;
      sourceUrl: string | null;
      companyName: string | null;
      positionTitle: string | null;
    }
  | { ok: false; error: string; fieldErrors: PostingFieldErrors };

const controlCharactersPattern = /[\u0000-\u001F\u007F]/;

function validateSingleLineMetadataField(
  raw: string,
  label: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (controlCharactersPattern.test(raw)) {
    return { ok: false, error: `${label} cannot include control characters.` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (trimmed.length > maxPostingMetadataLength) {
    return {
      ok: false,
      error: `${label} must be at most ${maxPostingMetadataLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

/** Validates optional position title and company name fields for create and edit forms. */
export function validatePostingMetadata(
  rawPositionTitle: string,
  rawCompanyName: string,
): PostingMetadataResult {
  const fieldErrors: PostingMetadataFieldErrors = {};

  const titleResult = validateSingleLineMetadataField(rawPositionTitle, "Position title");
  if (!titleResult.ok) {
    fieldErrors.positionTitle = titleResult.error;
  }

  const companyResult = validateSingleLineMetadataField(rawCompanyName, "Company name");
  if (!companyResult.ok) {
    fieldErrors.companyName = companyResult.error;
  }

  const firstError = fieldErrors.positionTitle ?? fieldErrors.companyName;
  if (firstError !== undefined || !titleResult.ok || !companyResult.ok) {
    return {
      ok: false,
      error: firstError ?? "Check the position title and company name.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    positionTitle: titleResult.value,
    companyName: companyResult.value,
  };
}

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
  rawPositionTitle = "",
  rawCompanyName = "",
): PostingDraftResult {
  const fieldErrors: PostingFieldErrors = {};

  const metadata = validatePostingMetadata(rawPositionTitle, rawCompanyName);
  if (!metadata.ok) {
    Object.assign(fieldErrors, metadata.fieldErrors);
  }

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

  const firstError =
    fieldErrors.positionTitle ??
    fieldErrors.companyName ??
    fieldErrors.originalText ??
    fieldErrors.sourceUrl;
  if (firstError !== undefined || !metadata.ok) {
    return { ok: false, error: firstError ?? "Check the job posting details.", fieldErrors };
  }

  return {
    ok: true,
    originalText,
    sourceUrl: validatedUrl,
    companyName: metadata.companyName,
    positionTitle: metadata.positionTitle,
  };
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

/** Returns the saved position title when present, otherwise falls back to the first-line preview. */
export function formatPostingHeading(
  posting: Pick<SavedPosting, "positionTitle" | "originalText">,
  maxLength = 80,
): string {
  if (posting.positionTitle !== null && posting.positionTitle.trim().length > 0) {
    return posting.positionTitle;
  }
  return formatPostingPreview(posting.originalText, maxLength);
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

/** Returns a list snippet, skipping the first line when it duplicates the saved position title. */
export function formatPostingListSnippet(
  posting: Pick<SavedPosting, "positionTitle" | "originalText">,
  maxLength = 120,
): string {
  if (posting.positionTitle === null) {
    return formatPostingSnippet(posting.originalText, maxLength);
  }
  const nonEmptyLines = posting.originalText
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line.length > 0);
  if (nonEmptyLines.length === 0) {
    return "";
  }
  const startIndex =
    nonEmptyLines[0].toLowerCase() === posting.positionTitle.trim().toLowerCase() ? 1 : 0;
  const remaining = nonEmptyLines.slice(startIndex);
  if (remaining.length === 0) {
    return "";
  }
  const combined = remaining.join(" · ");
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

/** Computes view counts (Matches, Needs review, Incomplete, Below minimums, All, Stale). */
export function computePostingViewCounts(postings: readonly SavedPosting[]): PostingViewCounts {
  const counts: PostingViewCounts = {
    all: postings.length,
    matches: 0,
    needsReview: 0,
    incomplete: 0,
    belowMinimums: 0,
    staleCount: 0,
  };
  for (const p of postings) {
    if (p.passedAt) continue;
    const outcome = p.assessment?.outcome;
    if (outcome === "match") counts.matches += 1;
    else if (outcome === "needs_review") counts.needsReview += 1;
    else if (outcome === "incomplete") counts.incomplete += 1;
    else if (outcome === "below_minimums") counts.belowMinimums += 1;
    if (p.assessment?.isStale && !p.appliedAt) counts.staleCount += 1;
  }
  return counts;
}

/** Filters postings by outcome view tab. */
export function filterPostingsByView(
  postings: readonly SavedPosting[],
  view: PostingViewFilter,
): SavedPosting[] {
  if (view === "all") return [...postings];
  const active = postings.filter((p) => !p.passedAt);
  if (view === "matches") return active.filter((p) => p.assessment?.outcome === "match");
  if (view === "needs_review") return active.filter((p) => p.assessment?.outcome === "needs_review");
  if (view === "incomplete") return active.filter((p) => p.assessment?.outcome === "incomplete");
  return active.filter((p) => p.assessment?.outcome === "below_minimums");
}

/** Formats a category score or [min–max] range as a compact percentage string. */
export function formatScoreSummary(score: ScoreSummary | undefined | null): string {
  if (!score || score.status === "not_applicable") {
    return "N/A";
  }
  if (score.value !== null) {
    return `${Math.round(score.value * 100)}%`;
  }
  if (score.min !== null && score.max !== null) {
    return `${Math.round(score.min * 100)}–${Math.round(score.max * 100)}%`;
  }
  return "Unknown";
}

/** Formats a human-readable label for a posting assessment outcome. */
export function formatOutcomeLabel(outcome: MatchOutcome): string {
  if (outcome === "match") return "Match";
  if (outcome === "needs_review") return "Needs review";
  if (outcome === "incomplete") return "Incomplete";
  return "Below minimums";
}

/** Filters saved postings client-side by case-insensitive substring match against title, company, text, or URL. */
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
      (posting.positionTitle !== null && posting.positionTitle.toLowerCase().includes(needle)) ||
      (posting.companyName !== null && posting.companyName.toLowerCase().includes(needle)) ||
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
    (record.companyName === null || typeof record.companyName === "string") &&
    (record.positionTitle === null || typeof record.positionTitle === "string") &&
    typeof record.createdAt === "string" &&
    !Number.isNaN(Date.parse(record.createdAt))
  );
}

export type PostingImportMethod = "json_ld" | "html_fallback";

export interface ImportedPostingDraft {
  sourceUrl: string;
  companyName: string | null;
  positionTitle: string | null;
  originalText: string;
  method: PostingImportMethod;
  partialWarning: string | null;
}

/** Runtime type guard for prefill payloads returned by POST /api/postings/import-url. */
export function isImportedPostingDraft(value: unknown): value is ImportedPostingDraft {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.sourceUrl === "string" &&
    (record.companyName === null || typeof record.companyName === "string") &&
    (record.positionTitle === null || typeof record.positionTitle === "string") &&
    typeof record.originalText === "string" &&
    (record.method === "json_ld" || record.method === "html_fallback") &&
    (record.partialWarning === null || typeof record.partialWarning === "string")
  );
}
