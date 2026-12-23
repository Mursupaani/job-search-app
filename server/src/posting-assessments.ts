import {
  computePostingEvidenceFingerprint,
  parseCvExtractResponse,
  parsePostingAssessmentResponse,
  type ExtractedBenefit,
  type ParsedPreferenceCriterion,
  type ParsedSkillCriterion,
} from "./assessment-schemas.ts";
import type { QueryExecutor } from "./db.ts";
import { findOrCreateCompanyByName } from "./companies.ts";
import {
  DEFAULT_MATCHING_SETTINGS,
  evaluatePostingMatch,
  type BenefitsMode,
  type HybridOfficePolicy,
  type MatchingSettings,
  type MatchOutcome,
  type PostingAssessmentInput,
  type PostingMatchResult,
  type PreferenceAssessmentItem,
  type PreferenceRecord,
  type PreferenceScaleValue,
  type PreferenceSource,
  type PreferenceStatus,
  type PreferenceValueType,
  type QualitativeFit,
  type ScoringPool,
  type SkillAssessmentItem,
  type SkillImportance,
  type SkillMatchLevel,
} from "./matching-scoring.ts";

export interface AssessmentCriterionView {
  id: number;
  criterionType: "skill" | "preference";
  name: string;
  skillImportance: SkillImportance | null;
  skillMatch: SkillMatchLevel | null;
  preferenceId: number | null;
  preferencePool: ScoringPool | null;
  criterionKey: string | null;
  qualitativeFit: QualitativeFit | null;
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
  skills: {
    min: number | null;
    max: number | null;
    value: number | null;
    status: string;
  };
  interests: {
    min: number | null;
    max: number | null;
    value: number | null;
    status: string;
  };
  practicalFit: {
    min: number | null;
    max: number | null;
    value: number | null;
    status: string;
  };
  scoreBreakdown: Record<string, unknown>;
  reviewSummary: string | null;
  isStale: boolean;
  assessedAt: string;
  recalculatedAt: string;
  criteria?: AssessmentCriterionView[];
}

export async function loadMatchingSettings(
  db: QueryExecutor,
  ownerId: number,
): Promise<MatchingSettings> {
  const res = await db.query<{
    skills_minimum: string;
    interests_minimum: string;
    practical_fit_minimum: string;
    essential_skill_weight: string;
    bonus_skill_weight: string;
    skill_full_credit: string;
    skill_partial_credit: string;
    skill_gap_credit: string;
    interest_day_to_day_weight: string;
    interest_role_weight: string;
    interest_company_and_team_weight: string;
    interest_industry_weight: string;
    interest_clear_fit_rating: string;
    interest_partial_fit_rating: string;
    interest_mismatch_rating: string;
    benefits_mode: BenefitsMode;
    benefits_max_bonus: string;
    practical_core_weight: string;
    practical_benefits_weight: string;
    unclear_hybrid_office_policy: HybridOfficePolicy;
    setup_completed_at: Date | null;
    updated_at: Date;
  }>(
    `SELECT skills_minimum::text, interests_minimum::text, practical_fit_minimum::text,
            essential_skill_weight::text, bonus_skill_weight::text,
            skill_full_credit::text, skill_partial_credit::text, skill_gap_credit::text,
            interest_day_to_day_weight::text, interest_role_weight::text,
            interest_company_and_team_weight::text, interest_industry_weight::text,
            interest_clear_fit_rating::text, interest_partial_fit_rating::text,
            interest_mismatch_rating::text, benefits_mode, benefits_max_bonus::text,
            practical_core_weight::text, practical_benefits_weight::text,
            unclear_hybrid_office_policy, setup_completed_at, updated_at
     FROM matching_settings
     WHERE account_id = $1`,
    [ownerId],
  );
  const row = res.rows[0];
  if (!row) {
    return { ...DEFAULT_MATCHING_SETTINGS };
  }
  return {
    skillsMinimum: Number(row.skills_minimum),
    interestsMinimum: Number(row.interests_minimum),
    practicalFitMinimum: Number(row.practical_fit_minimum),
    essentialSkillWeight: Number(row.essential_skill_weight),
    bonusSkillWeight: Number(row.bonus_skill_weight),
    skillFullCredit: Number(row.skill_full_credit),
    skillPartialCredit: Number(row.skill_partial_credit),
    skillGapCredit: Number(row.skill_gap_credit),
    interestDayToDayWeight: Number(row.interest_day_to_day_weight),
    interestRoleWeight: Number(row.interest_role_weight),
    interestCompanyAndTeamWeight: Number(row.interest_company_and_team_weight),
    interestIndustryWeight: Number(row.interest_industry_weight),
    interestClearFitRating: Number(row.interest_clear_fit_rating),
    interestPartialFitRating: Number(row.interest_partial_fit_rating),
    interestMismatchRating: Number(row.interest_mismatch_rating),
    benefitsMode: row.benefits_mode,
    benefitsMaxBonus: Number(row.benefits_max_bonus),
    practicalCoreWeight: Number(row.practical_core_weight),
    practicalBenefitsWeight: Number(row.practical_benefits_weight),
    unclearHybridOfficePolicy: row.unclear_hybrid_office_policy,
    setupCompletedAt: row.setup_completed_at ? row.setup_completed_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function loadPreferencesForScoring(
  db: QueryExecutor,
  ownerId: number,
): Promise<PreferenceRecord[]> {
  const res = await db.query<{
    id: number;
    pool: ScoringPool;
    label: string;
    criterion_key: string | null;
    status: PreferenceStatus;
    preference_value: string | null;
    multiplier: string;
    value_type: PreferenceValueType;
    target_value: string | null;
    zero_score_value: string | null;
    numeric_unit: string | null;
    category_ratings: Record<string, number> | null;
    notes: string | null;
    sort_order: number;
    source: PreferenceSource;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, pool, label, criterion_key, status, preference_value::text,
            multiplier::text, value_type, target_value::text, zero_score_value::text,
            numeric_unit, category_ratings, notes, sort_order, source, created_at, updated_at
     FROM preferences
     WHERE account_id = $1
     ORDER BY sort_order ASC, id ASC`,
    [ownerId],
  );
  return res.rows.map((row) => ({
    id: row.id,
    pool: row.pool,
    label: row.label,
    criterionKey: row.criterion_key,
    status: row.status,
    preferenceValue:
      row.preference_value !== null ? (Number(row.preference_value) as PreferenceScaleValue) : null,
    multiplier: Number(row.multiplier),
    valueType: row.value_type,
    targetValue: row.target_value !== null ? Number(row.target_value) : null,
    zeroScoreValue: row.zero_score_value !== null ? Number(row.zero_score_value) : null,
    numericUnit: row.numeric_unit,
    categoryRatings: row.category_ratings,
    notes: row.notes,
    sortOrder: row.sort_order,
    source: row.source,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }));
}

export async function computeCurrentEvidenceFingerprint(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
): Promise<Buffer | null> {
  const postingRes = await db.query<{ original_text: string; is_complete_override: boolean }>(
    `SELECT original_text, is_complete_override
     FROM job_postings
     WHERE id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );
  const posting = postingRes.rows[0];
  if (!posting) return null;

  const skillsRes = await db.query<{
    id: number;
    name: string;
    category: string;
    proficiency: string | null;
  }>(
    `SELECT id, name, category, proficiency
     FROM skills
     WHERE account_id = $1 AND confirmed = true
     ORDER BY id ASC`,
    [ownerId],
  );
  const factsRes = await db.query<{
    id: number;
    category: string;
    title: string;
    summary: string;
    outcomes: string | null;
    context: string | null;
    duration: string | null;
    recency: string | null;
    proficiency: string | null;
  }>(
    `SELECT id, category, title, summary, outcomes, context, duration, recency, proficiency
     FROM career_facts
     WHERE account_id = $1 AND confirmed = true
     ORDER BY id ASC`,
    [ownerId],
  );
  const prefsRes = await db.query<{
    id: number;
    pool: string;
    label: string;
    criterion_key: string | null;
    value_type: string;
    status: string;
  }>(
    `SELECT id, pool, label, criterion_key, value_type, status
     FROM preferences
     WHERE account_id = $1
     ORDER BY id ASC`,
    [ownerId],
  );

  return computePostingEvidenceFingerprint({
    originalText: posting.original_text,
    isCompleteOverride: posting.is_complete_override,
    confirmedSkills: skillsRes.rows,
    confirmedFacts: factsRes.rows,
    preferences: prefsRes.rows.map((p) => ({
      id: p.id,
      pool: p.pool,
      label: p.label,
      criterionKey: p.criterion_key,
      valueType: p.value_type,
      status: p.status,
    })),
  });
}

function buildReviewSummary(
  result: PostingMatchResult,
  incompletenessReason?: string | null,
): string | null {
  if (result.outcome === "match") {
    return null;
  }
  const reasons: string[] = [];
  if (result.reviewReasons.includes("posting_incomplete")) {
    const detail = incompletenessReason?.trim();
    reasons.push(
      detail
        ? `${detail} Add the missing text or confirm this is the full posting.`
        : "Posting appears incomplete. Add the missing text or confirm this is the full posting.",
    );
  }
  if (result.reviewReasons.includes("skills_unknown")) {
    reasons.push("No assessable skill requirements were found.");
  }
  if (result.reviewReasons.includes("unclear_hybrid_office_access")) {
    reasons.push("Hybrid role leaves daily office access unclear.");
  }
  if (result.reviewReasons.includes("single_category_shortfall")) {
    reasons.push("One scoring category falls below its minimum while the others pass.");
  }
  if (result.reviewReasons.includes("interests_pass_skills_shortfall")) {
    reasons.push("Interests meet the minimum, but skills fall short.");
  }
  if (result.reviewReasons.includes("uncertainty_could_change_qualification")) {
    reasons.push("Unknown details could change whether this posting qualifies.");
  }
  if (result.reviewReasons.includes("no_usable_scores")) {
    reasons.push("Not enough usable scoring data yet.");
  }
  if (result.outcome === "below_minimums" && reasons.length === 0) {
    reasons.push("Multiple applicable scores fall below your configured minimums.");
  }
  const text = reasons.join(" ").trim();
  return text ? text.slice(0, 2000) : null;
}

function applyConfirmedDetailsToCriteria(
  preferenceRatings: PreferenceAssessmentItem[],
  confirmedDetails: Record<string, unknown>,
): PreferenceAssessmentItem[] {
  const dailyOffice = confirmedDetails.daily_office_access;
  const workArrangement = confirmedDetails.work_arrangement;
  const salaryValue = confirmedDetails.salary_value;
  const salaryLow = confirmedDetails.salary_low;
  const salaryHigh = confirmedDetails.salary_high;

  return preferenceRatings.map((item) => {
    const next = { ...item };
    if (next.criterionKey === "work_arrangement") {
      if (typeof workArrangement === "string" && workArrangement.trim()) {
        next.selectedOption = workArrangement.trim();
      }
      if (
        dailyOffice === "confirmed" ||
        dailyOffice === "unclear" ||
        dailyOffice === "not_applicable"
      ) {
        next.dailyOfficeAccess = dailyOffice;
      }
    }
    if (next.criterionKey === "salary") {
      if (typeof salaryLow === "number" && typeof salaryHigh === "number" && Number.isFinite(salaryLow) && Number.isFinite(salaryHigh)) {
        next.numericRange = {
          low: Math.min(salaryLow, salaryHigh),
          high: Math.max(salaryLow, salaryHigh),
        };
        next.numericValue = null;
      } else if (typeof salaryValue === "number" && Number.isFinite(salaryValue)) {
        next.numericValue = salaryValue;
        next.numericRange = null;
      }
    }
    return next;
  });
}

function buildBreakdownJson(
  result: PostingMatchResult,
  incompletenessReason?: string | null,
): Record<string, unknown> {
  return {
    skills: { explanations: result.skills.explanations },
    interests: {
      explanations: result.interests.explanations,
      dimensions: result.interests.dimensions,
    },
    practicalFit: {
      explanations: result.practicalFit.explanations,
      corePractical: result.practicalFit.corePractical,
      benefits: result.practicalFit.benefits,
    },
    strongMismatches: result.strongMismatches,
    unseenBenefits: result.unseenBenefits,
    reviewReasons: result.reviewReasons,
    ...(result.outcome === "incomplete" && incompletenessReason?.trim()
      ? { incompletenessReason: incompletenessReason.trim() }
      : {}),
  };
}

/**
 * Recalculates an unapplied posting's assessment locally from saved criteria,
 * matching settings, preferences, and userConfirmedDetails (zero AI calls).
 */
export async function recalculatePostingAssessment(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
): Promise<PostingMatchResult | null> {
  const postingRes = await db.query<{
    applied_at: Date | null;
    passed_at: Date | null;
    is_complete_override: boolean;
    hints_at_unstated_benefits: boolean;
    user_confirmed_details: Record<string, unknown>;
  }>(
    `SELECT applied_at, passed_at, is_complete_override, hints_at_unstated_benefits, user_confirmed_details
     FROM job_postings
     WHERE id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );
  const posting = postingRes.rows[0];
  if (!posting || posting.applied_at !== null || posting.passed_at !== null) {
    return null;
  }

  const assessmentRes = await db.query<{ score_breakdown: Record<string, unknown>; outcome: MatchOutcome }>(
    `SELECT score_breakdown, outcome
     FROM posting_assessments
     WHERE posting_id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );
  const existing = assessmentRes.rows[0];
  if (!existing) {
    return null;
  }

  const criteriaRes = await db.query<{
    criterion_type: "skill" | "preference";
    name: string;
    skill_importance: SkillImportance | null;
    skill_match: SkillMatchLevel | null;
    preference_id: number | null;
    preference_pool: ScoringPool | null;
    criterion_key: string | null;
    qualitative_fit: QualitativeFit | null;
    rating: string | null;
    numeric_value: string | null;
    numeric_low: string | null;
    numeric_high: string | null;
    selected_option: string | null;
    daily_office_access: "confirmed" | "unclear" | "not_applicable" | null;
  }>(
    `SELECT criterion_type, name, skill_importance, skill_match,
            preference_id, preference_pool, criterion_key, qualitative_fit,
            rating::text, numeric_value::text, numeric_low::text, numeric_high::text,
            selected_option, daily_office_access
     FROM assessment_criteria
     WHERE posting_id = $1 AND owner_id = $2
     ORDER BY id ASC`,
    [postingId, ownerId],
  );

  const skills: SkillAssessmentItem[] = [];
  const rawPrefRatings: PreferenceAssessmentItem[] = [];
  for (const row of criteriaRes.rows) {
    if (row.criterion_type === "skill" && row.skill_importance && row.skill_match) {
      skills.push({
        name: row.name,
        importance: row.skill_importance,
        match: row.skill_match,
      });
    } else if (row.criterion_type === "preference") {
      rawPrefRatings.push({
        ...(row.preference_id !== null ? { preferenceId: row.preference_id } : {}),
        ...(row.preference_pool ? { pool: row.preference_pool } : {}),
        label: row.name,
        ...(row.criterion_key ? { criterionKey: row.criterion_key } : {}),
        ...(row.qualitative_fit ? { fit: row.qualitative_fit } : {}),
        ...(row.rating !== null ? { rating: Number(row.rating) } : {}),
        ...(row.numeric_value !== null ? { numericValue: Number(row.numeric_value) } : {}),
        ...(row.numeric_low !== null && row.numeric_high !== null
          ? { numericRange: { low: Number(row.numeric_low), high: Number(row.numeric_high) } }
          : {}),
        ...(row.selected_option ? { selectedOption: row.selected_option } : {}),
        ...(row.daily_office_access ? { dailyOfficeAccess: row.daily_office_access } : {}),
      });
    }
  }

  const confirmedDetails =
    posting.user_confirmed_details && typeof posting.user_confirmed_details === "object"
      ? posting.user_confirmed_details
      : {};
  const preferenceRatings = applyConfirmedDetailsToCriteria(rawPrefRatings, confirmedDetails);

  const wasIncomplete = existing.outcome === "incomplete";
  const priorIncompletenessReason =
    wasIncomplete && typeof existing.score_breakdown?.incompletenessReason === "string"
      ? existing.score_breakdown.incompletenessReason
      : null;
  const priorUnseen = Array.isArray(existing.score_breakdown?.unseenBenefits)
    ? (existing.score_breakdown.unseenBenefits as unknown[]).filter((v): v is string => typeof v === "string")
    : [];

  const settings = await loadMatchingSettings(db, ownerId);
  const preferences = await loadPreferencesForScoring(db, ownerId);
  const input: PostingAssessmentInput = {
    postingIsComplete: posting.is_complete_override ? true : !wasIncomplete,
    skills,
    preferenceRatings,
    hintsAtUnstatedBenefits: posting.hints_at_unstated_benefits,
    unseenPostedBenefits: priorUnseen,
  };

  const result = evaluatePostingMatch(settings, preferences, input);
  const nextIncompletenessReason =
    result.outcome === "incomplete" ? priorIncompletenessReason : null;
  const breakdown = buildBreakdownJson(result, nextIncompletenessReason);
  const reviewSummary = buildReviewSummary(result, nextIncompletenessReason);

  await db.query(
    `UPDATE posting_assessments
     SET outcome = $3,
         skills_min = $4, skills_max = $5, skills_value = $6, skills_status = $7,
         interests_min = $8, interests_max = $9, interests_value = $10, interests_status = $11,
         practical_min = $12, practical_max = $13, practical_value = $14, practical_status = $15,
         score_breakdown = $16::jsonb,
         review_summary = $17,
         recalculated_at = CURRENT_TIMESTAMP
     WHERE posting_id = $1 AND owner_id = $2`,
    [
      postingId,
      ownerId,
      result.outcome,
      result.skills.min,
      result.skills.max,
      result.skills.value,
      result.skills.status,
      result.interests.min,
      result.interests.max,
      result.interests.value,
      result.interests.status,
      result.practicalFit.min,
      result.practicalFit.max,
      result.practicalFit.value,
      result.practicalFit.status,
      JSON.stringify(breakdown),
      reviewSummary,
    ],
  );

  return result;
}

/** Recalculates all unapplied assessed postings for an account (zero AI calls). */
export async function recalculateAllUnappliedPostings(
  db: QueryExecutor,
  ownerId: number,
): Promise<number> {
  const res = await db.query<{ posting_id: number }>(
    `SELECT pa.posting_id
     FROM posting_assessments pa
     JOIN job_postings jp ON jp.id = pa.posting_id AND jp.owner_id = pa.owner_id
     WHERE pa.owner_id = $1 AND jp.applied_at IS NULL AND jp.passed_at IS NULL
     ORDER BY pa.posting_id ASC`,
    [ownerId],
  );
  let count = 0;
  for (const row of res.rows) {
    const updated = await recalculatePostingAssessment(db, ownerId, row.posting_id);
    if (updated) count += 1;
  }
  return count;
}

/**
 * Enqueues or coalesces a single active posting_assessment job for an unapplied posting.
 * Returns the job ID or null if the posting does not exist or is already applied.
 */
export async function enqueuePostingAssessmentJob(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
  options: { debounceSeconds?: number } = {},
): Promise<number | null> {
  const postingRes = await db.query<{ applied_at: Date | null; passed_at: Date | null }>(
    `SELECT applied_at, passed_at FROM job_postings WHERE id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );
  const posting = postingRes.rows[0];
  if (!posting || posting.applied_at !== null || posting.passed_at !== null) {
    return null;
  }

  const fingerprint = await computeCurrentEvidenceFingerprint(db, ownerId, postingId);
  if (!fingerprint) return null;

  const debounceSeconds = Math.max(0, Math.floor(options.debounceSeconds ?? 0));

  const existingRes = await db.query<{ id: number; status: string }>(
    `SELECT id, status
     FROM background_jobs
     WHERE posting_id = $1 AND owner_id = $2 AND job_type = 'posting_assessment'
       AND status IN (
         'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
         'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
       )
     LIMIT 1`,
    [postingId, ownerId],
  );
  const existing = existingRes.rows[0];
  if (existing) {
    if (existing.status === "queued") {
      await db.query(
        `UPDATE background_jobs
         SET run_after = CURRENT_TIMESTAMP + make_interval(secs => $2),
             evidence_fingerprint = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [existing.id, debounceSeconds, fingerprint],
      );
    }
    return existing.id;
  }

  const inserted = await db.query<{ id: number }>(
    `INSERT INTO background_jobs (
       owner_id, job_type, posting_id, status, evidence_fingerprint, run_after
     )
     VALUES (
       $1, 'posting_assessment', $2, 'queued', $3,
       CURRENT_TIMESTAMP + make_interval(secs => $4)
     )
     ON CONFLICT (posting_id)
       WHERE job_type = 'posting_assessment'
         AND status IN (
           'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
           'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
         )
       DO NOTHING
     RETURNING id`,
    [ownerId, postingId, fingerprint, debounceSeconds],
  );
  if (inserted.rows[0]) {
    return inserted.rows[0].id;
  }
  const raced = await db.query<{ id: number }>(
    `SELECT id FROM background_jobs
     WHERE posting_id = $1 AND owner_id = $2 AND job_type = 'posting_assessment'
       AND status IN (
         'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
         'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
       )
     LIMIT 1`,
    [postingId, ownerId],
  );
  return raced.rows[0]?.id ?? null;
}

/**
 * Marks unapplied assessments stale after confirmed profile or preference evidence changes.
 * When account_ai_settings.auto_reassess_on_profile_change is enabled, also coalesces
 * one queued reassessment job per unapplied posting with a 15-second debounce.
 */
export async function handleProfileOrPreferenceEvidenceChange(
  db: QueryExecutor,
  ownerId: number,
): Promise<{ staleCount: number; queuedJobIds: number[]; autoReassessEnabled: boolean }> {
  const aiRes = await db.query<{ auto_reassess_on_profile_change: boolean }>(
    `SELECT auto_reassess_on_profile_change FROM account_ai_settings WHERE account_id = $1`,
    [ownerId],
  );
  const autoReassessEnabled = aiRes.rows[0]?.auto_reassess_on_profile_change === true;

  const updated = await db.query<{ posting_id: number }>(
    `UPDATE posting_assessments pa
     SET is_stale = true
     FROM job_postings jp
     WHERE pa.posting_id = jp.id
       AND pa.owner_id = jp.owner_id
       AND pa.owner_id = $1
       AND jp.applied_at IS NULL
       AND jp.passed_at IS NULL
     RETURNING pa.posting_id`,
    [ownerId],
  );
  const staleCount = updated.rowCount ?? 0;

  const queuedJobIds: number[] = [];
  if (autoReassessEnabled) {
    const unappliedRes = await db.query<{ id: number }>(
      `SELECT id FROM job_postings WHERE owner_id = $1 AND applied_at IS NULL AND passed_at IS NULL ORDER BY id ASC`,
      [ownerId],
    );
    for (const row of unappliedRes.rows) {
      const jobId = await enqueuePostingAssessmentJob(db, ownerId, row.id, {
        debounceSeconds: 15,
      });
      if (jobId !== null) queuedJobIds.push(jobId);
    }
  }

  return { staleCount, queuedJobIds, autoReassessEnabled };
}

/** Queues assessment jobs for all unapplied stale postings belonging to an account. */
export async function reassessStalePostings(
  db: QueryExecutor,
  ownerId: number,
): Promise<number[]> {
  const res = await db.query<{ posting_id: number }>(
    `SELECT pa.posting_id
     FROM posting_assessments pa
     JOIN job_postings jp ON jp.id = pa.posting_id AND jp.owner_id = pa.owner_id
     WHERE pa.owner_id = $1 AND pa.is_stale = true AND jp.applied_at IS NULL AND jp.passed_at IS NULL
     ORDER BY pa.posting_id ASC`,
    [ownerId],
  );
  const jobIds: number[] = [];
  for (const row of res.rows) {
    const id = await enqueuePostingAssessmentJob(db, ownerId, row.posting_id);
    if (id !== null) jobIds.push(id);
  }
  return jobIds;
}

/**
 * Validates and persists a completed AI posting-assessment response.
 * Re-checks ownership and applied_at IS NULL so in-flight updates never overwrite frozen scores.
 */
export async function applyPostingAssessmentAiResponse(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
  jobFingerprint: Buffer | null,
  rawJsonText: string,
): Promise<
  | { ok: true; skippedFrozen: boolean; outcome?: MatchOutcome }
  | { ok: false; error: string }
> {
  const parsed = parsePostingAssessmentResponse(rawJsonText);
  if (!parsed.ok) {
    return parsed;
  }

  const postingRes = await db.query<{
    applied_at: Date | null;
    passed_at: Date | null;
    is_complete_override: boolean;
    company_name: string | null;
    position_title: string | null;
    user_confirmed_details: Record<string, unknown>;
  }>(
    `SELECT applied_at, passed_at, is_complete_override, company_name, position_title, user_confirmed_details
     FROM job_postings
     WHERE id = $1 AND owner_id = $2
     FOR UPDATE`,
    [postingId, ownerId],
  );
  const posting = postingRes.rows[0];
  if (!posting) {
    return { ok: false, error: "Posting not found." };
  }
  if (posting.applied_at !== null || posting.passed_at !== null) {
    return { ok: true, skippedFrozen: true };
  }

  const data = parsed.data;
  const benefitsJson: ExtractedBenefit[] = data.benefits;

  await db.query(
    `UPDATE job_postings
     SET company_name = COALESCE(company_name, $3),
         position_title = COALESCE(position_title, $4),
         summary = $5,
         location = $6,
         work_arrangement = $7,
         salary_range = $8,
         contract_type = $9,
         publication_date = $10::date,
         application_deadline_date = $11::date,
         extracted_benefits = $12::jsonb,
         hints_at_unstated_benefits = $13
     WHERE id = $1 AND owner_id = $2`,
    [
      postingId,
      ownerId,
      data.companyName,
      data.positionTitle,
      data.summary,
      data.location,
      data.workArrangement,
      data.salaryRange,
      data.contractType,
      data.publicationDate,
      data.applicationDeadlineDate,
      JSON.stringify(benefitsJson),
      data.hintsAtUnstatedBenefits,
    ],
  );

  // Auto-link extracted company name if the posting is not yet linked to a company.
  const effectiveCompanyName = posting.company_name ?? data.companyName;
  if (effectiveCompanyName && effectiveCompanyName.trim().length > 0) {
    const compCheck = await db.query<{ company_id: number | null }>(
      `SELECT company_id FROM job_postings WHERE id = $1 AND owner_id = $2`,
      [postingId, ownerId],
    );
    if (compCheck.rows[0]?.company_id === null) {
      const { company } = await findOrCreateCompanyByName(db, ownerId, effectiveCompanyName);
      await db.query(
        `UPDATE job_postings SET company_id = $3 WHERE id = $1 AND owner_id = $2 AND company_id IS NULL`,
        [postingId, ownerId, company.id],
      );
    }
  }

  const settings = await loadMatchingSettings(db, ownerId);
  const preferences = await loadPreferencesForScoring(db, ownerId);
  const validPrefIds = new Set(preferences.map((p) => p.id));

  const confirmedDetails =
    posting.user_confirmed_details && typeof posting.user_confirmed_details === "object"
      ? posting.user_confirmed_details
      : {};

  const skillItems: SkillAssessmentItem[] = data.skills.map((s: ParsedSkillCriterion) => ({
    name: s.name,
    importance: s.importance,
    match: s.match,
  }));

  const rawPrefItems: PreferenceAssessmentItem[] = data.preferenceRatings.map(
    (p: ParsedPreferenceCriterion) => ({
      ...(p.preferenceId !== null && validPrefIds.has(p.preferenceId)
        ? { preferenceId: p.preferenceId }
        : {}),
      ...(p.pool ? { pool: p.pool } : {}),
      label: p.label,
      ...(p.criterionKey ? { criterionKey: p.criterionKey } : {}),
      ...(p.fit ? { fit: p.fit } : {}),
      ...(p.rating !== null ? { rating: p.rating } : {}),
      ...(p.numericValue !== null ? { numericValue: p.numericValue } : {}),
      ...(p.numericLow !== null && p.numericHigh !== null
        ? { numericRange: { low: p.numericLow, high: p.numericHigh } }
        : {}),
      ...(p.selectedOption ? { selectedOption: p.selectedOption } : {}),
      ...(p.dailyOfficeAccess ? { dailyOfficeAccess: p.dailyOfficeAccess } : {}),
    }),
  );

  const prefItems = applyConfirmedDetailsToCriteria(rawPrefItems, confirmedDetails);
  const result = evaluatePostingMatch(settings, preferences, {
    postingIsComplete: posting.is_complete_override ? true : data.postingIsComplete,
    skills: skillItems,
    preferenceRatings: prefItems,
    hintsAtUnstatedBenefits: data.hintsAtUnstatedBenefits,
    unseenPostedBenefits: data.unseenPostedBenefits,
  });

  const currentFingerprint = await computeCurrentEvidenceFingerprint(db, ownerId, postingId);
  const storedFingerprint = jobFingerprint ?? currentFingerprint ?? Buffer.alloc(32);
  const isStale =
    jobFingerprint !== null &&
    currentFingerprint !== null &&
    !jobFingerprint.equals(currentFingerprint);

  const incompletenessReason =
    result.outcome === "incomplete" ? data.incompletenessReason : null;
  const breakdown = buildBreakdownJson(result, incompletenessReason);
  const reviewSummary = buildReviewSummary(result, incompletenessReason);

  await db.query(
    `INSERT INTO posting_assessments (
       posting_id, owner_id, outcome,
       skills_min, skills_max, skills_value, skills_status,
       interests_min, interests_max, interests_value, interests_status,
       practical_min, practical_max, practical_value, practical_status,
       score_breakdown, review_summary, evidence_fingerprint, is_stale,
       assessed_at, recalculated_at
     )
     VALUES (
       $1, $2, $3,
       $4, $5, $6, $7,
       $8, $9, $10, $11,
       $12, $13, $14, $15,
       $16::jsonb, $17, $18, $19,
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
     )
     ON CONFLICT (posting_id) DO UPDATE SET
       outcome = EXCLUDED.outcome,
       skills_min = EXCLUDED.skills_min,
       skills_max = EXCLUDED.skills_max,
       skills_value = EXCLUDED.skills_value,
       skills_status = EXCLUDED.skills_status,
       interests_min = EXCLUDED.interests_min,
       interests_max = EXCLUDED.interests_max,
       interests_value = EXCLUDED.interests_value,
       interests_status = EXCLUDED.interests_status,
       practical_min = EXCLUDED.practical_min,
       practical_max = EXCLUDED.practical_max,
       practical_value = EXCLUDED.practical_value,
       practical_status = EXCLUDED.practical_status,
       score_breakdown = EXCLUDED.score_breakdown,
       review_summary = EXCLUDED.review_summary,
       evidence_fingerprint = EXCLUDED.evidence_fingerprint,
       is_stale = EXCLUDED.is_stale,
       assessed_at = CURRENT_TIMESTAMP,
       recalculated_at = CURRENT_TIMESTAMP`,
    [
      postingId,
      ownerId,
      result.outcome,
      result.skills.min,
      result.skills.max,
      result.skills.value,
      result.skills.status,
      result.interests.min,
      result.interests.max,
      result.interests.value,
      result.interests.status,
      result.practicalFit.min,
      result.practicalFit.max,
      result.practicalFit.value,
      result.practicalFit.status,
      JSON.stringify(breakdown),
      reviewSummary,
      storedFingerprint,
      isStale,
    ],
  );

  await db.query(
    `DELETE FROM assessment_criteria WHERE posting_id = $1 AND owner_id = $2`,
    [postingId, ownerId],
  );

  for (const s of data.skills) {
    await db.query(
      `INSERT INTO assessment_criteria (
         posting_id, owner_id, criterion_type, name,
         skill_importance, skill_match, posting_evidence, profile_evidence
       )
       VALUES ($1, $2, 'skill', $3, $4, $5, $6, $7)`,
      [
        postingId,
        ownerId,
        s.name,
        s.importance,
        s.match,
        s.postingEvidence,
        s.profileEvidence,
      ],
    );
  }

  for (const p of data.preferenceRatings) {
    const safePrefId =
      p.preferenceId !== null && validPrefIds.has(p.preferenceId) ? p.preferenceId : null;
    await db.query(
      `INSERT INTO assessment_criteria (
         posting_id, owner_id, criterion_type, name,
         preference_id, preference_pool, criterion_key, qualitative_fit,
         rating, numeric_value, numeric_low, numeric_high, numeric_unit,
         selected_option, daily_office_access, posting_evidence, profile_evidence
       )
       VALUES (
         $1, $2, 'preference', $3,
         $4, $5, $6, $7,
         $8, $9, $10, $11, $12,
         $13, $14, $15, $16
       )`,
      [
        postingId,
        ownerId,
        p.label,
        safePrefId,
        p.pool,
        p.criterionKey,
        p.fit,
        p.rating,
        p.numericValue,
        p.numericLow,
        p.numericHigh,
        p.numericUnit,
        p.selectedOption,
        p.dailyOfficeAccess,
        p.postingEvidence,
        p.profileEvidence,
      ],
    );
  }

  return { ok: true, skippedFrozen: false, outcome: result.outcome };
}

/**
 * Persists Layer 2 CV extraction results as unconfirmed career_facts and skills
 * with source = 'cv_extract', extraction_note, case-folded skill dedup, and
 * career_fact_skills links. Nothing enters matching until the user confirms it.
 */
export async function applyCvExtractAiResponse(
  db: QueryExecutor,
  ownerId: number,
  rawJsonText: string,
): Promise<
  | {
      ok: true;
      skillsCreated: number;
      skillsReused: number;
      factsCreated: number;
      linksCreated: number;
    }
  | { ok: false; error: string }
> {
  const parsed = parseCvExtractResponse(rawJsonText);
  if (!parsed.ok) {
    return parsed;
  }

  // Ensure profile row exists before inserting skills/facts.
  await db.query(
    `INSERT INTO profiles (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING`,
    [ownerId],
  );

  const skillIdByFold = new Map<string, number>();
  const existingSkillsRes = await db.query<{ id: number; name_fold: string }>(
    `SELECT id, casefold(name) AS name_fold FROM skills WHERE account_id = $1`,
    [ownerId],
  );
  for (const row of existingSkillsRes.rows) {
    skillIdByFold.set(row.name_fold, row.id);
  }

  let skillsCreated = 0;
  let skillsReused = 0;

  for (const skill of parsed.data.skills) {
    const foldRes = await db.query<{ fold: string }>(
      `SELECT casefold($1::text COLLATE pg_unicode_fast) AS fold`,
      [skill.name],
    );
    const fold = foldRes.rows[0].fold;
    const existingId = skillIdByFold.get(fold);
    if (existingId !== undefined) {
      skillsReused += 1;
      continue;
    }
    const inserted = await db.query<{ id: number }>(
      `INSERT INTO skills (
         account_id, name, category, proficiency, notes, source,
         confirmed, confirmed_at, extraction_note
       )
       VALUES ($1, $2, $3, $4, $5, 'cv_extract', false, NULL, $6)
       RETURNING id`,
      [
        ownerId,
        skill.name,
        skill.category,
        skill.proficiency,
        skill.notes,
        skill.extractionNote,
      ],
    );
    skillIdByFold.set(fold, inserted.rows[0].id);
    skillsCreated += 1;
  }

  let factsCreated = 0;
  let linksCreated = 0;

  for (const fact of parsed.data.facts) {
    const insertedFact = await db.query<{ id: number }>(
      `INSERT INTO career_facts (
         account_id, category, title, organization, organization_description,
         summary, outcomes, context, start_month, end_month, duration, recency,
         proficiency, proficiency_level, source, confirmed, confirmed_at,
         extraction_note
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10, $11, $12,
         $13, $14, 'cv_extract', false, NULL,
         $15
       )
       RETURNING id`,
      [
        ownerId,
        fact.category,
        fact.title,
        fact.organization,
        fact.organizationDescription,
        fact.summary,
        fact.outcomes,
        fact.context,
        fact.startMonth,
        fact.endMonth,
        fact.duration,
        fact.recency,
        fact.proficiency,
        fact.proficiencyLevel,
        fact.extractionNote,
      ],
    );
    const factId = insertedFact.rows[0].id;
    factsCreated += 1;

    for (const rawSkillName of fact.skillNames) {
      const foldRes = await db.query<{ fold: string }>(
        `SELECT casefold($1::text COLLATE pg_unicode_fast) AS fold`,
        [rawSkillName],
      );
      const fold = foldRes.rows[0].fold;
      let skillId = skillIdByFold.get(fold);
      if (skillId === undefined) {
        const createdSkill = await db.query<{ id: number }>(
          `INSERT INTO skills (
             account_id, name, category, source, confirmed, confirmed_at, extraction_note
           )
           VALUES ($1, $2, 'technical', 'cv_extract', false, NULL, 'Linked from extracted career fact.')
           RETURNING id`,
          [ownerId, rawSkillName],
        );
        skillId = createdSkill.rows[0].id;
        skillIdByFold.set(fold, skillId);
        skillsCreated += 1;
      }
      const linked = await db.query(
        `INSERT INTO career_fact_skills (account_id, fact_id, skill_id)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [ownerId, factId, skillId],
      );
      if ((linked.rowCount ?? 0) > 0) {
        linksCreated += 1;
      }
    }
  }

  return { ok: true, skillsCreated, skillsReused, factsCreated, linksCreated };
}
