import type { IncomingMessage, ServerResponse } from "node:http";
import { cancelAiRequest } from "./ai-gateway.ts";
import { loadApplicationById, validateSubmittedVersion } from "./applications.ts";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import {
  findCloseCompanyMatches,
  findOrCreateCompanyByName,
  listOwnerCompanyNames,
  type CompanyCloseMatch,
} from "./companies.ts";
import { getPool, withTransaction, type QueryExecutor } from "./db.ts";
import { isJsonContentType, parseHttpUrl, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { logServerError, sendJson } from "./http-response.ts";
import { loadJobWithAiState, serializeJobRow, type JobPublicView, type JobRow } from "./jobs-routes.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";
import {
  enqueuePostingAssessmentJob,
  reassessStalePostings,
  recalculatePostingAssessment,
  type AssessmentCriterionView,
  type PostingAssessmentView,
} from "./posting-assessments.ts";
import { importPostingFromUrl } from "./posting-url-import.ts";

const maxPostingMetadataLength = 200;
const singleLineControlPattern = /[\u0000-\u001F\u007F]/;

interface ExtractedBenefit {
  name: string;
  condition: string | null;
}

interface PostingRow {
  id: number;
  original_text: string;
  source_url: string | null;
  company_id: number | null;
  company_name: string | null;
  position_title: string | null;
  applied_at: Date | null;
  passed_at: Date | null;
  is_complete_override: boolean;
  summary: string | null;
  location: string | null;
  work_arrangement: string | null;
  salary_range: string | null;
  contract_type: string | null;
  publication_date: string | Date | null;
  application_deadline_date: string | Date | null;
  extracted_benefits: ExtractedBenefit[];
  hints_at_unstated_benefits: boolean;
  user_confirmed_details: Record<string, unknown>;
  created_at: Date;
}

interface AssessmentRow {
  posting_id: number;
  outcome: "match" | "needs_review" | "below_minimums" | "incomplete";
  skills_min: string | null;
  skills_max: string | null;
  skills_value: string | null;
  skills_status: string;
  interests_min: string | null;
  interests_max: string | null;
  interests_value: string | null;
  interests_status: string;
  practical_min: string | null;
  practical_max: string | null;
  practical_value: string | null;
  practical_status: string;
  score_breakdown: Record<string, unknown>;
  review_summary: string | null;
  is_stale: boolean;
  assessed_at: Date;
  recalculated_at: Date;
}

interface SavedPosting {
  id: number;
  originalText: string;
  sourceUrl: string | null;
  companyId: number | null;
  companyName: string | null;
  positionTitle: string | null;
  applicationId?: number | null;
  companyCloseMatches?: CompanyCloseMatch[];
  appliedAt: string | null;
  passedAt: string | null;
  isCompleteOverride: boolean;
  summary: string | null;
  location: string | null;
  workArrangement: string | null;
  salaryRange: string | null;
  contractType: string | null;
  publicationDate: string | null;
  applicationDeadlineDate: string | null;
  extractedBenefits: ExtractedBenefit[];
  hintsAtUnstatedBenefits: boolean;
  userConfirmedDetails: Record<string, unknown>;
  createdAt: string;
  assessment: PostingAssessmentView | null;
  activeJob: JobPublicView | null;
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
      companyId: number | null;
      companyName: string | null;
      positionTitle: string | null;
    }
  | { ok: false; error: string };

type PostingPatchInputResult =
  | {
      ok: true;
      hasCompanyName: boolean;
      companyName: string | null;
      hasCompanyId: boolean;
      companyId: number | null;
      hasPositionTitle: boolean;
      positionTitle: string | null;
      hasOriginalText: boolean;
      originalText: string | null;
      hasIsCompleteOverride: boolean;
      isCompleteOverride: boolean;
      hasUserConfirmedDetails: boolean;
      userConfirmedDetails: Record<string, unknown> | null;
    }
  | { ok: false; error: string };

const POSTING_COLUMNS = `
  id, original_text, source_url, company_id, company_name, position_title,
  applied_at, passed_at, is_complete_override, summary, location, work_arrangement,
  salary_range, contract_type, publication_date::text, application_deadline_date::text,
  extracted_benefits, hints_at_unstated_benefits, user_confirmed_details, created_at
`;

function formatDateOnly(value: string | Date | null): string | null {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function numOrNull(value: string | null): number | null {
  return value === null ? null : Number(value);
}

function formatAssessment(
  row: AssessmentRow,
  criteria?: AssessmentCriterionView[],
): PostingAssessmentView {
  return {
    outcome: row.outcome,
    skills: {
      min: numOrNull(row.skills_min),
      max: numOrNull(row.skills_max),
      value: numOrNull(row.skills_value),
      status: row.skills_status,
    },
    interests: {
      min: numOrNull(row.interests_min),
      max: numOrNull(row.interests_max),
      value: numOrNull(row.interests_value),
      status: row.interests_status,
    },
    practicalFit: {
      min: numOrNull(row.practical_min),
      max: numOrNull(row.practical_max),
      value: numOrNull(row.practical_value),
      status: row.practical_status,
    },
    scoreBreakdown: row.score_breakdown ?? {},
    reviewSummary: row.review_summary,
    isStale: row.is_stale,
    assessedAt: row.assessed_at.toISOString(),
    recalculatedAt: row.recalculated_at.toISOString(),
    ...(criteria !== undefined ? { criteria } : {}),
  };
}

function formatPosting(
  row: PostingRow,
  assessment: PostingAssessmentView | null = null,
  activeJob: JobPublicView | null = null,
): SavedPosting {
  return {
    id: row.id,
    originalText: row.original_text,
    sourceUrl: row.source_url,
    companyId: row.company_id ?? null,
    companyName: row.company_name,
    positionTitle: row.position_title,
    applicationId: null,
    appliedAt: row.applied_at ? row.applied_at.toISOString() : null,
    passedAt: row.passed_at ? row.passed_at.toISOString() : null,
    isCompleteOverride: row.is_complete_override,
    summary: row.summary,
    location: row.location,
    workArrangement: row.work_arrangement,
    salaryRange: row.salary_range,
    contractType: row.contract_type,
    publicationDate: formatDateOnly(row.publication_date),
    applicationDeadlineDate: formatDateOnly(row.application_deadline_date),
    extractedBenefits: Array.isArray(row.extracted_benefits) ? row.extracted_benefits : [],
    hintsAtUnstatedBenefits: row.hints_at_unstated_benefits,
    userConfirmedDetails:
      row.user_confirmed_details && typeof row.user_confirmed_details === "object"
        ? row.user_confirmed_details
        : {},
    createdAt: row.created_at.toISOString(),
    assessment,
    activeJob,
    companyCloseMatches: [],
  };
}

async function loadAssessmentWithCriteria(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
): Promise<PostingAssessmentView | null> {
  const res = await db.query<AssessmentRow>(
    `SELECT posting_id, outcome,
            skills_min::text, skills_max::text, skills_value::text, skills_status,
            interests_min::text, interests_max::text, interests_value::text, interests_status,
            practical_min::text, practical_max::text, practical_value::text, practical_status,
            score_breakdown, review_summary, is_stale, assessed_at, recalculated_at
     FROM posting_assessments
     WHERE posting_id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const critRes = await db.query<{
    id: number;
    criterion_type: "skill" | "preference";
    name: string;
    skill_importance: "essential" | "bonus" | null;
    skill_match: "full" | "partial" | "gap" | "unknown" | null;
    preference_id: number | null;
    preference_pool: AssessmentCriterionView["preferencePool"];
    criterion_key: string | null;
    qualitative_fit: AssessmentCriterionView["qualitativeFit"];
    rating: string | null;
    numeric_value: string | null;
    numeric_low: string | null;
    numeric_high: string | null;
    numeric_unit: string | null;
    selected_option: string | null;
    daily_office_access: AssessmentCriterionView["dailyOfficeAccess"];
    posting_evidence: string | null;
    profile_evidence: string | null;
  }>(
    `SELECT id, criterion_type, name, skill_importance, skill_match,
            preference_id, preference_pool, criterion_key, qualitative_fit,
            rating::text, numeric_value::text, numeric_low::text, numeric_high::text,
            numeric_unit, selected_option, daily_office_access,
            posting_evidence, profile_evidence
     FROM assessment_criteria
     WHERE posting_id = $1 AND owner_id = $2
     ORDER BY criterion_type ASC, id ASC`,
    [postingId, ownerId],
  );

  const criteria: AssessmentCriterionView[] = critRes.rows.map((c) => ({
    id: c.id,
    criterionType: c.criterion_type,
    name: c.name,
    skillImportance: c.skill_importance,
    skillMatch: c.skill_match,
    preferenceId: c.preference_id,
    preferencePool: c.preference_pool,
    criterionKey: c.criterion_key,
    qualitativeFit: c.qualitative_fit,
    rating: numOrNull(c.rating),
    numericValue: numOrNull(c.numeric_value),
    numericLow: numOrNull(c.numeric_low),
    numericHigh: numOrNull(c.numeric_high),
    numericUnit: c.numeric_unit,
    selectedOption: c.selected_option,
    dailyOfficeAccess: c.daily_office_access,
    postingEvidence: c.posting_evidence,
    profileEvidence: c.profile_evidence,
  }));

  return formatAssessment(row, criteria);
}

async function loadLatestJobForPosting(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
): Promise<JobPublicView | null> {
  const res = await db.query<{ id: number }>(
    `SELECT id FROM background_jobs
     WHERE owner_id = $1 AND posting_id = $2 AND job_type = 'posting_assessment'
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [ownerId, postingId],
  );
  const jobId = res.rows[0]?.id;
  if (!jobId) return null;
  return loadJobWithAiState(db, ownerId, jobId, { pool: getPool() });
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

  const rawCompanyId = Object.hasOwn(record, "companyId") ? record.companyId : undefined;
  let companyId: number | null = null;
  if (rawCompanyId !== undefined && rawCompanyId !== null) {
    const parsedId = parsePositiveIntId(String(rawCompanyId));
    if (parsedId === null) {
      return { ok: false, error: "Invalid companyId" };
    }
    companyId = parsedId;
  }

  return {
    ok: true,
    originalText,
    sourceUrl: parsedUrl.value,
    companyId,
    companyName: parsedCompanyName.value,
    positionTitle: parsedPositionTitle.value,
  };
}

function parsePostingPatchInput(body: unknown): PostingPatchInputResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object" };
  }

  const record = body as Record<string, unknown>;
  const allowedKeys = new Set([
    "companyId",
    "companyName",
    "positionTitle",
    "originalText",
    "isCompleteOverride",
    "userConfirmedDetails",
  ]);
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, error: `Unsupported field: ${key}` };
    }
  }

  const hasCompanyId = Object.hasOwn(record, "companyId");
  const hasCompanyName = Object.hasOwn(record, "companyName");
  const hasPositionTitle = Object.hasOwn(record, "positionTitle");
  const hasOriginalText = Object.hasOwn(record, "originalText");
  const hasIsCompleteOverride = Object.hasOwn(record, "isCompleteOverride");
  const hasUserConfirmedDetails = Object.hasOwn(record, "userConfirmedDetails");

  if (
    !hasCompanyId &&
    !hasCompanyName &&
    !hasPositionTitle &&
    !hasOriginalText &&
    !hasIsCompleteOverride &&
    !hasUserConfirmedDetails
  ) {
    return { ok: false, error: "Provide at least one field to update" };
  }

  let companyId: number | null = null;
  if (hasCompanyId && record.companyId !== null) {
    const parsed = parsePositiveIntId(String(record.companyId));
    if (parsed === null) return { ok: false, error: "Invalid companyId" };
    companyId = parsed;
  }

  let companyName: string | null = null;
  if (hasCompanyName) {
    const parsed = parseOptionalMetadataText(record.companyName, "companyName");
    if (!parsed.ok) return { ok: false, error: parsed.error };
    companyName = parsed.value;
  }

  let positionTitle: string | null = null;
  if (hasPositionTitle) {
    const parsed = parseOptionalMetadataText(record.positionTitle, "positionTitle");
    if (!parsed.ok) return { ok: false, error: parsed.error };
    positionTitle = parsed.value;
  }

  let originalText: string | null = null;
  if (hasOriginalText) {
    if (
      typeof record.originalText !== "string" ||
      record.originalText.trim().length === 0 ||
      record.originalText.includes("\u0000")
    ) {
      return { ok: false, error: "Expected non-empty originalText" };
    }
    originalText = record.originalText;
  }

  let isCompleteOverride = false;
  if (hasIsCompleteOverride) {
    if (typeof record.isCompleteOverride !== "boolean") {
      return { ok: false, error: "isCompleteOverride must be a boolean" };
    }
    isCompleteOverride = record.isCompleteOverride;
  }

  let userConfirmedDetails: Record<string, unknown> | null = null;
  if (hasUserConfirmedDetails) {
    const raw = record.userConfirmedDetails;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { ok: false, error: "userConfirmedDetails must be a JSON object" };
    }
    const serialized = JSON.stringify(raw);
    if (Buffer.byteLength(serialized, "utf8") > 16_384) {
      return { ok: false, error: "userConfirmedDetails is too large" };
    }
    userConfirmedDetails = raw as Record<string, unknown>;
  }

  return {
    ok: true,
    hasCompanyName,
    companyName,
    hasCompanyId,
    companyId,
    hasPositionTitle,
    positionTitle,
    hasOriginalText,
    originalText,
    hasIsCompleteOverride,
    isCompleteOverride,
    hasUserConfirmedDetails,
    userConfirmedDetails,
  };
}

async function listPostings(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const parsedUrl = new URL(request.url ?? "/api/postings", "https://localhost");
  const view = (parsedUrl.searchParams.get("view") ?? "all").toLowerCase();

  const session = await runWithSession(request, async (client, accountId) => {
    const result = await client.query<PostingRow>(
      `SELECT ${POSTING_COLUMNS}
       FROM job_postings
       WHERE owner_id = $1
       ORDER BY created_at DESC, id DESC`,
      [accountId],
    );

    const assessmentsRes = await client.query<AssessmentRow>(
      `SELECT posting_id, outcome,
              skills_min::text, skills_max::text, skills_value::text, skills_status,
              interests_min::text, interests_max::text, interests_value::text, interests_status,
              practical_min::text, practical_max::text, practical_value::text, practical_status,
              score_breakdown, review_summary, is_stale, assessed_at, recalculated_at
       FROM posting_assessments
       WHERE owner_id = $1`,
      [accountId],
    );
    const assessmentMap = new Map<number, PostingAssessmentView>();
    for (const row of assessmentsRes.rows) {
      assessmentMap.set(row.posting_id, formatAssessment(row));
    }

    const jobsRes = await client.query<JobRow>(
      `SELECT DISTINCT ON (posting_id)
              id, owner_id, job_type, posting_id, uploaded_file_id, status,
              ai_request_attempt_id, result_summary, error_message, run_after,
              attempts, created_at, updated_at, completed_at
       FROM background_jobs
       WHERE owner_id = $1 AND job_type = 'posting_assessment' AND posting_id IS NOT NULL
       ORDER BY posting_id, created_at DESC, id DESC`,
      [accountId],
    );
    const jobMap = new Map<number, JobPublicView>();
    for (const row of jobsRes.rows) {
      if (row.posting_id !== null) {
        jobMap.set(row.posting_id, serializeJobRow(row));
      }
    }

    const allCompanies = await listOwnerCompanyNames(client, accountId);
    const allPostings = result.rows.map((row) => ({
      ...formatPosting(row, assessmentMap.get(row.id) ?? null, jobMap.get(row.id) ?? null),
      companyCloseMatches: row.company_name
        ? findCloseCompanyMatches(row.company_name, allCompanies, row.company_id ?? undefined)
        : [],
    }));

    const counts = {
      all: allPostings.length,
      matches: 0,
      needsReview: 0,
      incomplete: 0,
      belowMinimums: 0,
      staleCount: 0,
    };
    for (const p of allPostings) {
      if (p.passedAt) continue;
      const outcome = p.assessment?.outcome;
      if (outcome === "match") counts.matches += 1;
      else if (outcome === "needs_review") counts.needsReview += 1;
      else if (outcome === "incomplete") counts.incomplete += 1;
      else if (outcome === "below_minimums") counts.belowMinimums += 1;
      if (p.assessment?.isStale && !p.appliedAt) counts.staleCount += 1;
    }

    const filtered = allPostings.filter((p) => {
      if (view === "all") return true;
      if (p.passedAt) return false;
      if (view === "matches") return p.assessment?.outcome === "match";
      if (view === "needs_review") return p.assessment?.outcome === "needs_review";
      if (view === "incomplete") return p.assessment?.outcome === "incomplete";
      if (view === "below_minimums") return p.assessment?.outcome === "below_minimums";
      return true;
    });

    return { postings: filtered, counts };
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }

  sendJson(response, 200, session.result);
}

async function readMutationJsonBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<unknown | undefined> {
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
  if (body === undefined) return;

  const input = parsePostingInput(body);
  if (!input.ok) {
    sendJson(response, 400, { error: input.error });
    return;
  }

  const session = await runWithSession(request, (_client, accountId) =>
    withTransaction(async (tx) => {
      let resolvedCompanyId: number | null = input.companyId;
      let resolvedCompanyName: string | null = input.companyName;
      let companyCloseMatches: CompanyCloseMatch[] = [];

      if (resolvedCompanyId !== null) {
        const compRes = await tx.query<{ id: number; name: string }>(
          `SELECT id, name FROM companies WHERE id = $1 AND owner_id = $2`,
          [resolvedCompanyId, accountId],
        );
        if (!compRes.rows[0]) {
          return { kind: "company_not_found" as const };
        }
        resolvedCompanyName = resolvedCompanyName ?? compRes.rows[0].name;
      } else if (resolvedCompanyName) {
        const linked = await findOrCreateCompanyByName(tx, accountId, resolvedCompanyName);
        resolvedCompanyId = linked.company.id;
        companyCloseMatches = linked.closeMatches;
      }

      const result = await tx.query<PostingRow>(
        `INSERT INTO job_postings (owner_id, original_text, source_url, company_id, company_name, position_title)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${POSTING_COLUMNS}`,
        [accountId, input.originalText, input.sourceUrl, resolvedCompanyId, resolvedCompanyName, input.positionTitle],
      );
      const row = result.rows[0]!;
      const jobId = await enqueuePostingAssessmentJob(tx, accountId, row.id);
      const activeJob = jobId !== null ? await loadJobWithAiState(tx, accountId, jobId, { pool: getPool() }) : null;
      return {
        kind: "ok" as const,
        posting: { ...formatPosting(row, null, activeJob), companyCloseMatches },
      };
    }),
  );

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.kind === "company_not_found") {
    sendJson(response, 400, { error: "Selected company not found." });
    return;
  }

  wakeSharedBackgroundWorker();
  sendJson(response, 201, session.result.posting, {
    Location: `/api/postings/${session.result.posting.id}`,
  });
}

async function getPostingById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (client, accountId) => {
    if (postingId === null) return null;
    const result = await client.query<PostingRow>(
      `SELECT ${POSTING_COLUMNS}
       FROM job_postings
       WHERE id = $1 AND owner_id = $2`,
      [postingId, accountId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const assessment = await loadAssessmentWithCriteria(client, accountId, postingId);
    const activeJob = await loadLatestJobForPosting(client, accountId, postingId);
    const appRes = await client.query<{ id: number }>(
      `SELECT id FROM applications WHERE posting_id = $1 AND owner_id = $2 LIMIT 1`,
      [postingId, accountId],
    );
    let companyCloseMatches: CompanyCloseMatch[] = [];
    if (row.company_name) {
      const allCompanies = await listOwnerCompanyNames(client, accountId);
      companyCloseMatches = findCloseCompanyMatches(row.company_name, allCompanies, row.company_id ?? undefined);
    }
    return {
      ...formatPosting(row, assessment, activeJob),
      applicationId: appRes.rows[0]?.id ?? null,
      companyCloseMatches,
    };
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
  if (body === undefined) return;

  const input = parsePostingPatchInput(body);
  if (!input.ok) {
    sendJson(response, 400, { error: input.error });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, (_client, accountId) =>
    withTransaction(async (tx) => {
      if (postingId === null) return { kind: "not_found" as const };

      let resolvedHasCompanyId = input.hasCompanyId;
      let resolvedCompanyId: number | null = input.companyId;
      let resolvedHasCompanyName = input.hasCompanyName;
      let resolvedCompanyName: string | null = input.companyName;
      let companyCloseMatches: CompanyCloseMatch[] = [];

      if (input.hasCompanyId && input.companyId !== null) {
        const compRes = await tx.query<{ id: number; name: string }>(
          `SELECT id, name FROM companies WHERE id = $1 AND owner_id = $2`,
          [input.companyId, accountId],
        );
        if (!compRes.rows[0]) {
          return { kind: "company_not_found" as const };
        }
        if (!resolvedHasCompanyName) {
          resolvedHasCompanyName = true;
          resolvedCompanyName = compRes.rows[0].name;
        }
      } else if (!input.hasCompanyId && input.hasCompanyName && input.companyName) {
        const linked = await findOrCreateCompanyByName(tx, accountId, input.companyName);
        resolvedHasCompanyId = true;
        resolvedCompanyId = linked.company.id;
        companyCloseMatches = linked.closeMatches;
      }

      const result = await tx.query<PostingRow>(
        `UPDATE job_postings
         SET company_id = CASE WHEN $13::boolean THEN $14::integer ELSE company_id END,
             company_name = CASE WHEN $3::boolean THEN $4::text ELSE company_name END,
             position_title = CASE WHEN $5::boolean THEN $6::text ELSE position_title END,
             original_text = CASE WHEN $7::boolean THEN $8::text ELSE original_text END,
             is_complete_override = CASE WHEN $9::boolean THEN $10::boolean ELSE is_complete_override END,
             user_confirmed_details = CASE WHEN $11::boolean THEN $12::jsonb ELSE user_confirmed_details END
         WHERE id = $1 AND owner_id = $2
         RETURNING ${POSTING_COLUMNS}`,
        [
          postingId,
          accountId,
          resolvedHasCompanyName,
          resolvedCompanyName,
          input.hasPositionTitle,
          input.positionTitle,
          input.hasOriginalText,
          input.originalText,
          input.hasIsCompleteOverride,
          input.isCompleteOverride,
          input.hasUserConfirmedDetails,
          input.hasUserConfirmedDetails ? JSON.stringify(input.userConfirmedDetails) : null,
          resolvedHasCompanyId,
          resolvedCompanyId,
        ],
      );
      const row = result.rows[0];
      if (!row) return { kind: "not_found" as const };

      let wake = false;
      if (row.applied_at === null && row.passed_at === null) {
        if (input.hasOriginalText) {
          await enqueuePostingAssessmentJob(tx, accountId, postingId);
          wake = true;
        } else if (input.hasIsCompleteOverride || input.hasUserConfirmedDetails) {
          const recalc = await recalculatePostingAssessment(tx, accountId, postingId);
          if (!recalc && input.hasIsCompleteOverride) {
            await enqueuePostingAssessmentJob(tx, accountId, postingId);
            wake = true;
          }
        }
      }

      if (companyCloseMatches.length === 0 && row.company_name) {
        const allCompanies = await listOwnerCompanyNames(tx, accountId);
        companyCloseMatches = findCloseCompanyMatches(row.company_name, allCompanies, row.company_id ?? undefined);
      }

      const assessment = await loadAssessmentWithCriteria(tx, accountId, postingId);
      const activeJob = await loadLatestJobForPosting(tx, accountId, postingId);
      const appRes = await tx.query<{ id: number }>(
        `SELECT id FROM applications WHERE posting_id = $1 AND owner_id = $2 LIMIT 1`,
        [postingId, accountId],
      );
      return {
        kind: "ok" as const,
        posting: {
          ...formatPosting(row, assessment, activeJob),
          applicationId: appRes.rows[0]?.id ?? null,
          companyCloseMatches,
        },
        wake,
      };
    }),
  );

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.kind === "company_not_found") {
    sendJson(response, 400, { error: "Selected company not found." });
    return;
  }
  if (session.result.kind === "not_found") {
    sendJson(response, 404, { error: "Posting not found" });
    return;
  }
  if (session.result.wake) wakeSharedBackgroundWorker();
  sendJson(response, 200, session.result.posting);
}

/** Handles POST /api/postings/:id/mark-applied — freezes scores and cancels pending jobs/requests. */
export async function handlePostingMarkApplied(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  let body: Record<string, unknown> = {};
  const contentLength = Number(request.headers["content-length"] ?? "0");
  if (isJsonContentType(request) || contentLength > 0) {
    if (!isJsonContentType(request)) {
      sendJson(response, 415, { error: "Expected application/json" });
      return;
    }
    const bodyRes = await readJsonBody(request);
    if (!bodyRes.ok) {
      sendJson(response, bodyRes.status, { error: bodyRes.error });
      return;
    }
    if (typeof bodyRes.body !== "object" || bodyRes.body === null || Array.isArray(bodyRes.body)) {
      sendJson(response, 400, { error: "Expected a JSON object" });
      return;
    }
    body = bodyRes.body as Record<string, unknown>;
  }

  let appliedAtIso: string | null = null;
  if (body.appliedAt !== undefined && body.appliedAt !== null && body.appliedAt !== "") {
    if (typeof body.appliedAt !== "string") {
      sendJson(response, 400, { error: "appliedAt must be an ISO date/time string." });
      return;
    }
    const parsedDate = new Date(body.appliedAt);
    if (Number.isNaN(parsedDate.getTime())) {
      sendJson(response, 400, { error: "Invalid appliedAt timestamp." });
      return;
    }
    appliedAtIso = parsedDate.toISOString();
  }

  const cvVersionId =
    body.cvVersionId === undefined || body.cvVersionId === null || body.cvVersionId === ""
      ? null
      : parsePositiveIntId(String(body.cvVersionId));
  if (body.cvVersionId !== undefined && body.cvVersionId !== null && body.cvVersionId !== "" && cvVersionId === null) {
    sendJson(response, 400, { error: "Invalid cvVersionId." });
    return;
  }

  const coverLetterVersionId =
    body.coverLetterVersionId === undefined || body.coverLetterVersionId === null || body.coverLetterVersionId === ""
      ? null
      : parsePositiveIntId(String(body.coverLetterVersionId));
  if (
    body.coverLetterVersionId !== undefined &&
    body.coverLetterVersionId !== null &&
    body.coverLetterVersionId !== "" &&
    coverLetterVersionId === null
  ) {
    sendJson(response, 400, { error: "Invalid coverLetterVersionId." });
    return;
  }

  const overrideCompanyName =
    body.companyName !== undefined && body.companyName !== null
      ? parseOptionalMetadataText(body.companyName, "companyName")
      : { ok: true as const, value: null };
  if (!overrideCompanyName.ok) {
    sendJson(response, 400, { error: overrideCompanyName.error });
    return;
  }
  const overridePositionTitle =
    body.positionTitle !== undefined && body.positionTitle !== null
      ? parseOptionalMetadataText(body.positionTitle, "positionTitle")
      : { ok: true as const, value: null };
  if (!overridePositionTitle.ok) {
    sendJson(response, 400, { error: overridePositionTitle.error });
    return;
  }
  const overrideSummary =
    typeof body.summary === "string" && body.summary.trim().length > 0
      ? body.summary.trim().slice(0, 4000)
      : null;

  const session = await runWithSession(request, async (_client, accountId) => {
    const txOut = await withTransaction(async (tx) => {
      if (postingId === null) return { kind: "not_found" as const };
      const checkRes = await tx.query<{ passed_at: Date | null }>(
        "SELECT passed_at FROM job_postings WHERE id = $1 AND owner_id = $2 FOR UPDATE",
        [postingId, accountId],
      );
      if (!checkRes.rows[0]) return { kind: "not_found" as const };
      if (checkRes.rows[0].passed_at !== null) return { kind: "passed" as const };

      if (cvVersionId !== null) {
        const cvCheck = await validateSubmittedVersion(tx, accountId, postingId, cvVersionId, "cv");
        if (!cvCheck.ok) return { kind: "invalid_version" as const, error: cvCheck.error };
      }
      if (coverLetterVersionId !== null) {
        const clCheck = await validateSubmittedVersion(
          tx,
          accountId,
          postingId,
          coverLetterVersionId,
          "cover_letter",
        );
        if (!clCheck.ok) return { kind: "invalid_version" as const, error: clCheck.error };
      }

      const updated = await tx.query<PostingRow>(
        `UPDATE job_postings
         SET applied_at = COALESCE($3::timestamptz, applied_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND owner_id = $2
         RETURNING ${POSTING_COLUMNS}`,
        [postingId, accountId, appliedAtIso],
      );
      const row = updated.rows[0];
      if (!row) return { kind: "not_found" as const };

      const snapshotCompanyName = overrideCompanyName.value ?? row.company_name ?? "Unknown company";
      const snapshotPositionTitle = overridePositionTitle.value ?? row.position_title ?? "Unknown position";
      const snapshotSummary = overrideSummary ?? row.summary?.trim().slice(0, 4000) ?? null;

      let companyId = row.company_id;
      if (companyId === null && snapshotCompanyName !== "Unknown company") {
        const linked = await findOrCreateCompanyByName(tx, accountId, snapshotCompanyName);
        companyId = linked.company.id;
        await tx.query(
          `UPDATE job_postings SET company_id = $3, company_name = COALESCE(company_name, $4) WHERE id = $1 AND owner_id = $2`,
          [postingId, accountId, companyId, snapshotCompanyName],
        );
        row.company_id = companyId;
      }

      const appRes = await tx.query<{ id: number }>(
        `INSERT INTO applications (
            owner_id, posting_id, company_id, applied_at,
            company_name, position_title, posting_summary,
            submitted_cv_version_id, submitted_cover_letter_version_id
         )
         VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7, $8, $9)
         ON CONFLICT (posting_id, owner_id) DO UPDATE SET
            company_id = COALESCE(EXCLUDED.company_id, applications.company_id),
            applied_at = COALESCE($10::timestamptz, applications.applied_at),
            company_name = EXCLUDED.company_name,
            position_title = EXCLUDED.position_title,
            posting_summary = COALESCE(EXCLUDED.posting_summary, applications.posting_summary),
            submitted_cv_version_id = CASE WHEN $11::boolean THEN EXCLUDED.submitted_cv_version_id ELSE applications.submitted_cv_version_id END,
            submitted_cover_letter_version_id = CASE WHEN $12::boolean THEN EXCLUDED.submitted_cover_letter_version_id ELSE applications.submitted_cover_letter_version_id END,
            cv_deleted_at = CASE WHEN $11::boolean AND EXCLUDED.submitted_cv_version_id IS NOT NULL THEN NULL ELSE applications.cv_deleted_at END,
            cover_letter_deleted_at = CASE WHEN $12::boolean AND EXCLUDED.submitted_cover_letter_version_id IS NOT NULL THEN NULL ELSE applications.cover_letter_deleted_at END,
            updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [
          accountId,
          postingId,
          companyId,
          row.applied_at!.toISOString(),
          snapshotCompanyName,
          snapshotPositionTitle,
          snapshotSummary,
          cvVersionId,
          coverLetterVersionId,
          appliedAtIso,
          Object.hasOwn(body, "cvVersionId"),
          Object.hasOwn(body, "coverLetterVersionId"),
        ],
      );
      const applicationId = appRes.rows[0]!.id;

      const jobsRes = await tx.query<{ ai_request_attempt_id: string | null }>(
        `UPDATE background_jobs
         SET status = 'cancelled',
             worker_claim_id = NULL,
             claimed_at = NULL,
             lease_expires_at = NULL,
             input_payload = NULL,
             error_message = COALESCE(error_message, 'Posting marked as applied.'),
             completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE owner_id = $1 AND posting_id = $2
           AND status IN (
             'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
             'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
           )
         RETURNING ai_request_attempt_id`,
        [accountId, postingId],
      );
      const attemptIds = jobsRes.rows
        .map((j) => j.ai_request_attempt_id)
        .filter((id): id is string => typeof id === "string");

      const assessment = await loadAssessmentWithCriteria(tx, accountId, postingId);
      const activeJob = await loadLatestJobForPosting(tx, accountId, postingId);
      const application = await loadApplicationById(tx, accountId, applicationId);
      return {
        kind: "ok" as const,
        posting: { ...formatPosting(row, assessment, activeJob), applicationId, application },
        attemptIds,
      };
    });

    if (txOut.kind === "ok" && txOut.attemptIds.length > 0) {
      for (const attemptId of txOut.attemptIds) {
        await cancelAiRequest(accountId, attemptId, { pool: getPool() }).catch(() => undefined);
      }
    }
    return txOut;
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.kind === "not_found") {
    sendJson(response, 404, { error: "Posting not found" });
    return;
  }
  if (session.result.kind === "passed") {
    sendJson(response, 409, { error: "Reopen this passed posting before marking it applied." });
    return;
  }
  if (session.result.kind === "invalid_version") {
    sendJson(response, 400, { error: session.result.error });
    return;
  }
  sendJson(response, 200, session.result.posting);
}

/** Handles POST /api/postings/:id/pass — declines the role and cancels any active assessment jobs. */
export async function handlePostingPass(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (_client, accountId) => {
    const txOut = await withTransaction(async (tx) => {
      if (postingId === null) return { kind: "not_found" as const };
      const checkRes = await tx.query<{ applied_at: Date | null }>(
        "SELECT applied_at FROM job_postings WHERE id = $1 AND owner_id = $2 FOR UPDATE",
        [postingId, accountId],
      );
      if (!checkRes.rows[0]) return { kind: "not_found" as const };
      if (checkRes.rows[0].applied_at !== null) return { kind: "applied" as const };

      const updated = await tx.query<PostingRow>(
        `UPDATE job_postings
         SET passed_at = COALESCE(passed_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND owner_id = $2
         RETURNING ${POSTING_COLUMNS}`,
        [postingId, accountId],
      );
      const row = updated.rows[0];
      if (!row) return { kind: "not_found" as const };

      const jobsRes = await tx.query<{ ai_request_attempt_id: string | null }>(
        `UPDATE background_jobs
         SET status = 'cancelled',
             worker_claim_id = NULL,
             claimed_at = NULL,
             lease_expires_at = NULL,
             input_payload = NULL,
             error_message = COALESCE(error_message, 'Passed on this posting.'),
             completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE owner_id = $1 AND posting_id = $2
           AND status IN (
             'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
             'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
           )
         RETURNING ai_request_attempt_id`,
        [accountId, postingId],
      );
      const attemptIds = jobsRes.rows
        .map((j) => j.ai_request_attempt_id)
        .filter((id): id is string => typeof id === "string");

      const assessment = await loadAssessmentWithCriteria(tx, accountId, postingId);
      const activeJob = await loadLatestJobForPosting(tx, accountId, postingId);
      return { kind: "ok" as const, posting: formatPosting(row, assessment, activeJob), attemptIds };
    });

    if (txOut.kind === "ok" && txOut.attemptIds.length > 0) {
      for (const attemptId of txOut.attemptIds) {
        await cancelAiRequest(accountId, attemptId, { pool: getPool() }).catch(() => undefined);
      }
    }
    return txOut;
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.kind === "not_found") {
    sendJson(response, 404, { error: "Posting not found" });
    return;
  }
  if (session.result.kind === "applied") {
    sendJson(response, 409, { error: "Applied postings cannot be marked as passed." });
    return;
  }
  sendJson(response, 200, session.result.posting);
}

/** Handles POST /api/postings/:id/reopen — clears passed_at so a declined posting becomes active again. */
export async function handlePostingReopen(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (client, accountId) => {
    if (postingId === null) return null;
    const updated = await client.query<PostingRow>(
      `UPDATE job_postings
       SET passed_at = NULL
       WHERE id = $1 AND owner_id = $2
       RETURNING ${POSTING_COLUMNS}`,
      [postingId, accountId],
    );
    const row = updated.rows[0];
    if (!row) return null;
    const assessment = await loadAssessmentWithCriteria(client, accountId, postingId);
    const activeJob = await loadLatestJobForPosting(client, accountId, postingId);
    const appRes = await client.query<{ id: number }>(
      `SELECT id FROM applications WHERE posting_id = $1 AND owner_id = $2 LIMIT 1`,
      [postingId, accountId],
    );
    let companyCloseMatches: CompanyCloseMatch[] = [];
    if (row.company_name) {
      const allCompanies = await listOwnerCompanyNames(client, accountId);
      companyCloseMatches = findCloseCompanyMatches(row.company_name, allCompanies, row.company_id ?? undefined);
    }
    return {
      ...formatPosting(row, assessment, activeJob),
      applicationId: appRes.rows[0]?.id ?? null,
      companyCloseMatches,
    };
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

/** Handles POST /api/postings/:id/reassess. */
export async function handlePostingReassess(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  const postingId = parsePositiveIntId(rawId);
  const session = await runWithSession(request, async (client, accountId) => {
    if (postingId === null) return { kind: "not_found" as const };
    const check = await client.query<{ applied_at: Date | null; passed_at: Date | null }>(
      "SELECT applied_at, passed_at FROM job_postings WHERE id = $1 AND owner_id = $2",
      [postingId, accountId],
    );
    if (!check.rows[0]) return { kind: "not_found" as const };
    if (check.rows[0].applied_at !== null) return { kind: "frozen" as const };
    if (check.rows[0].passed_at !== null) return { kind: "passed" as const };
    const jobId = await enqueuePostingAssessmentJob(client, accountId, postingId);
    const activeJob = jobId !== null ? await loadJobWithAiState(client, accountId, jobId, { pool: getPool() }) : null;
    return { kind: "ok" as const, job: activeJob };
  });

  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.kind === "not_found") {
    sendJson(response, 404, { error: "Posting not found" });
    return;
  }
  if (session.result.kind === "frozen") {
    sendJson(response, 409, { error: "Applied postings have frozen scores." });
    return;
  }
  if (session.result.kind === "passed") {
    sendJson(response, 409, { error: "Reopen this passed posting before assessing it." });
    return;
  }
  wakeSharedBackgroundWorker();
  sendJson(response, 202, { job: session.result.job });
}

/** Handles POST /api/postings/reassess-stale. */
export async function handleReassessStalePostings(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }

  const session = await runWithSession(request, (client, accountId) =>
    reassessStalePostings(client, accountId),
  );
  if (!session.authenticated) {
    sendJson(response, 401, { error: "Sign in first" });
    return;
  }
  if (session.result.length > 0) {
    wakeSharedBackgroundWorker();
  }
  sendJson(response, 202, { queuedJobIds: session.result, count: session.result.length });
}

/** Handles POST /api/postings/import-url — fetches and parses a posting link for form prefill with no DB writes. */
export async function handlePostingImportUrl(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
      return;
    }
    const body = await readMutationJsonBody(request, response);
    if (body === undefined) return;

    const session = await runWithSession(request, async () => true);
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      sendJson(response, 400, { error: "Expected a JSON object" });
      return;
    }
    const rawUrl = (body as Record<string, unknown>).url;
    if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
      sendJson(response, 422, {
        code: "invalid_url",
        error: "Please enter a valid HTTPS posting URL.",
        fallbackHint:
          "Paste the job posting text directly below or use the employer's direct career-page link.",
      });
      return;
    }

    const result = await importPostingFromUrl(rawUrl);
    if (!result.ok) {
      sendJson(response, 422, {
        code: result.code,
        error: result.error,
        fallbackHint: result.fallbackHint,
      });
      return;
    }

    sendJson(response, 200, {
      sourceUrl: result.sourceUrl,
      companyName: result.companyName,
      positionTitle: result.positionTitle,
      originalText: result.originalText,
      method: result.method,
      partialWarning: result.partialWarning,
    });
  } catch (error) {
    logServerError("POST /api/postings/import-url", 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not import posting URL" });
    }
  }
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

/** Handles authenticated single-posting reads (`GET`) and updates (`PATCH`), hiding cross-account IDs as 404. */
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
