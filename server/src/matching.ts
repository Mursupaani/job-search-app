import type { IncomingMessage, ServerResponse } from "node:http";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import { handleProfileOrPreferenceEvidenceChange, recalculateAllUnappliedPostings } from "./posting-assessments.ts";
import { type QueryExecutor, withTransaction } from "./db.ts";
import {
  isJsonContentType,
  maxBodyBytes,
  parsePositiveIntId,
  readJsonBody,
} from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";
import {
  BENEFITS_MODES,
  DEFAULT_MATCHING_SETTINGS,
  HYBRID_OFFICE_POLICIES,
  PREFERENCE_VALUES,
  SCORING_POOLS,
  VALUE_TYPES,
  formatPgNumeric,
  parseScaledDecimal,
  validatePoolWeights,
  type BenefitsMode,
  type HybridOfficePolicy,
  type MatchingSettings,
  type PreferenceRecord,
  type PreferenceScaleValue,
  type PreferenceSource,
  type PreferenceStatus,
  type PreferenceValueType,
  type ScoringPool,
  type WeightConflict,
} from "./matching-scoring.ts";

const singleLineControlPattern = /[\u0000-\u001F\u007F]/;
const multiLineControlPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const criterionKeyPattern = /^[a-z][a-z0-9_]{0,63}$/;
const draftScopes = ["full", "skills", "interests", "practical_fit", "weights"] as const;
const preferenceStatuses = ["decided", "unsure"] as const;
const preferenceSources = ["manual", "interview", "posting_followup"] as const;

type DraftScope = (typeof draftScopes)[number];

interface MatchingSettingsRow {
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
}

interface PreferenceRow {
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
}

interface InterviewDraftRow {
  interview_draft: Record<string, unknown>;
  updated_at: Date;
}

interface InterviewDraftPayload {
  draft: Record<string, unknown>;
  updatedAt: string;
}

interface MatchingSettingsInput {
  skillsMinimum: number;
  interestsMinimum: number;
  practicalFitMinimum: number;
  essentialSkillWeight: number;
  bonusSkillWeight: number;
  skillFullCredit: number;
  skillPartialCredit: number;
  skillGapCredit: number;
  interestDayToDayWeight: number;
  interestRoleWeight: number;
  interestCompanyAndTeamWeight: number;
  interestIndustryWeight: number;
  interestClearFitRating: number;
  interestPartialFitRating: number;
  interestMismatchRating: number;
  benefitsMode: BenefitsMode;
  benefitsMaxBonus: number;
  practicalCoreWeight: number;
  practicalBenefitsWeight: number;
  unclearHybridOfficePolicy: HybridOfficePolicy;
}

interface PreferenceInput {
  pool: ScoringPool;
  label: string;
  criterionKey: string | null;
  status: PreferenceStatus;
  preferenceValue: PreferenceScaleValue | null;
  multiplier: number;
  valueType: PreferenceValueType;
  targetValue: number | null;
  zeroScoreValue: number | null;
  numericUnit: string | null;
  categoryRatings: Record<string, number> | null;
  notes: string | null;
  sortOrder: number;
  source: PreferenceSource;
}

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

class ConflictError extends Error {
  readonly code: "DUPLICATE_PREFERENCE" | "WEIGHT_RULE_CONFLICT";
  readonly conflicts?: WeightConflict[];

  constructor(
    message: string,
    code: "DUPLICATE_PREFERENCE" | "WEIGHT_RULE_CONFLICT",
    conflicts?: WeightConflict[],
  ) {
    super(message);
    this.name = "ConflictError";
    this.code = code;
    this.conflicts = conflicts;
  }
}

class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultSettings(): MatchingSettings {
  return { ...DEFAULT_MATCHING_SETTINGS };
}

function formatSettings(row: MatchingSettingsRow): MatchingSettings {
  return {
    skillsMinimum: formatPgNumeric(row.skills_minimum),
    interestsMinimum: formatPgNumeric(row.interests_minimum),
    practicalFitMinimum: formatPgNumeric(row.practical_fit_minimum),
    essentialSkillWeight: formatPgNumeric(row.essential_skill_weight),
    bonusSkillWeight: formatPgNumeric(row.bonus_skill_weight),
    skillFullCredit: formatPgNumeric(row.skill_full_credit),
    skillPartialCredit: formatPgNumeric(row.skill_partial_credit),
    skillGapCredit: formatPgNumeric(row.skill_gap_credit),
    interestDayToDayWeight: formatPgNumeric(row.interest_day_to_day_weight),
    interestRoleWeight: formatPgNumeric(row.interest_role_weight),
    interestCompanyAndTeamWeight: formatPgNumeric(row.interest_company_and_team_weight),
    interestIndustryWeight: formatPgNumeric(row.interest_industry_weight),
    interestClearFitRating: formatPgNumeric(row.interest_clear_fit_rating),
    interestPartialFitRating: formatPgNumeric(row.interest_partial_fit_rating),
    interestMismatchRating: formatPgNumeric(row.interest_mismatch_rating),
    benefitsMode: row.benefits_mode,
    benefitsMaxBonus: formatPgNumeric(row.benefits_max_bonus),
    practicalCoreWeight: formatPgNumeric(row.practical_core_weight),
    practicalBenefitsWeight: formatPgNumeric(row.practical_benefits_weight),
    unclearHybridOfficePolicy: row.unclear_hybrid_office_policy,
    setupCompletedAt: row.setup_completed_at ? row.setup_completed_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

function formatPreference(row: PreferenceRow): PreferenceRecord {
  return {
    id: row.id,
    pool: row.pool,
    label: row.label,
    criterionKey: row.criterion_key,
    status: row.status,
    preferenceValue: row.preference_value === null
      ? null
      : (formatPgNumeric(row.preference_value) as PreferenceScaleValue),
    multiplier: formatPgNumeric(row.multiplier),
    valueType: row.value_type,
    targetValue: row.target_value === null ? null : formatPgNumeric(row.target_value),
    zeroScoreValue: row.zero_score_value === null ? null : formatPgNumeric(row.zero_score_value),
    numericUnit: row.numeric_unit,
    categoryRatings: row.category_ratings,
    notes: row.notes,
    sortOrder: row.sort_order,
    source: row.source,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function formatInterviewDraft(row: InterviewDraftRow): InterviewDraftPayload {
  return {
    draft: row.interview_draft,
    updatedAt: row.updated_at.toISOString(),
  };
}

function parseStrictNumber(
  record: Record<string, unknown>,
  field: string,
  options: { min: number; max: number; fallback?: number },
): ParseResult<number> {
  if (!Object.hasOwn(record, field) || record[field] === undefined) {
    if (options.fallback !== undefined) {
      return { ok: true, value: options.fallback };
    }
    return { ok: false, error: `${field} is required` };
  }
  const raw = record[field];
  if (typeof raw !== "number") {
    return { ok: false, error: `${field} must be a finite number` };
  }
  const parsed = parseScaledDecimal(raw, {
    min: options.min,
    max: options.max,
    fieldName: field,
  });
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: parsed.value };
}

function parseOptionalStrictNumber(
  record: Record<string, unknown>,
  field: string,
  options: { min: number; max: number },
): ParseResult<number | null> {
  if (!Object.hasOwn(record, field) || record[field] === undefined || record[field] === null) {
    return { ok: true, value: null };
  }
  const raw = record[field];
  if (typeof raw !== "number") {
    return { ok: false, error: `${field} must be a finite number or null` };
  }
  const parsed = parseScaledDecimal(raw, {
    min: options.min,
    max: options.max,
    fieldName: field,
  });
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: parsed.value };
}

function parseEnum<T extends string>(
  record: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
  fallback?: T,
): ParseResult<T> {
  if (!Object.hasOwn(record, field) || record[field] === undefined) {
    if (fallback !== undefined) {
      return { ok: true, value: fallback };
    }
    return { ok: false, error: `${field} is required` };
  }
  const raw = record[field];
  if (typeof raw !== "string" || !allowed.includes(raw as T)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  return { ok: true, value: raw as T };
}

function parseOptionalString(
  record: Record<string, unknown>,
  field: string,
  options: { required: boolean; maxLength: number; multiLine?: boolean },
): ParseResult<string | null> {
  if (!Object.hasOwn(record, field) || record[field] === undefined || record[field] === null) {
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }
  const raw = record[field];
  const controlPattern = options.multiLine ? multiLineControlPattern : singleLineControlPattern;
  if (typeof raw !== "string" || controlPattern.test(raw)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }
  if (trimmed.length > options.maxLength) {
    return { ok: false, error: `${field} must be at most ${options.maxLength} characters` };
  }
  return { ok: true, value: trimmed };
}

const allowedSettingsKeys = new Set([
  "skillsMinimum",
  "interestsMinimum",
  "practicalFitMinimum",
  "essentialSkillWeight",
  "bonusSkillWeight",
  "skillFullCredit",
  "skillPartialCredit",
  "skillGapCredit",
  "interestDayToDayWeight",
  "interestRoleWeight",
  "interestCompanyAndTeamWeight",
  "interestIndustryWeight",
  "interestClearFitRating",
  "interestPartialFitRating",
  "interestMismatchRating",
  "benefitsMode",
  "benefitsMaxBonus",
  "practicalCoreWeight",
  "practicalBenefitsWeight",
  "unclearHybridOfficePolicy",
]);

const allowedPreferenceKeys = new Set([
  "pool",
  "label",
  "criterionKey",
  "status",
  "preferenceValue",
  "multiplier",
  "valueType",
  "targetValue",
  "zeroScoreValue",
  "numericUnit",
  "categoryRatings",
  "notes",
  "sortOrder",
  "source",
]);

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  context: string,
  extraAllowed?: string,
): string | null {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key) && key !== extraAllowed) {
      return `Unsupported ${context} field: ${key}`;
    }
  }
  return null;
}

function parseSettingsInput(
  body: Record<string, unknown>,
  base: MatchingSettings = DEFAULT_MATCHING_SETTINGS,
): ParseResult<MatchingSettingsInput> {
  const unknownKeyError = rejectUnknownKeys(body, allowedSettingsKeys, "settings");
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }
  const skillsMinimum = parseStrictNumber(body, "skillsMinimum", { min: 0, max: 1, fallback: base.skillsMinimum });
  if (!skillsMinimum.ok) return skillsMinimum;
  const interestsMinimum = parseStrictNumber(body, "interestsMinimum", { min: 0, max: 1, fallback: base.interestsMinimum });
  if (!interestsMinimum.ok) return interestsMinimum;
  const practicalFitMinimum = parseStrictNumber(body, "practicalFitMinimum", { min: 0, max: 1, fallback: base.practicalFitMinimum });
  if (!practicalFitMinimum.ok) return practicalFitMinimum;

  const essentialSkillWeight = parseStrictNumber(body, "essentialSkillWeight", { min: 0, max: 1000, fallback: base.essentialSkillWeight });
  if (!essentialSkillWeight.ok) return essentialSkillWeight;
  const bonusSkillWeight = parseStrictNumber(body, "bonusSkillWeight", { min: 0, max: 1000, fallback: base.bonusSkillWeight });
  if (!bonusSkillWeight.ok) return bonusSkillWeight;
  if (essentialSkillWeight.value + bonusSkillWeight.value <= 0) {
    return { ok: false, error: "essentialSkillWeight + bonusSkillWeight must be greater than 0" };
  }

  const skillFullCredit = parseStrictNumber(body, "skillFullCredit", { min: 0, max: 1, fallback: base.skillFullCredit });
  if (!skillFullCredit.ok) return skillFullCredit;
  const skillPartialCredit = parseStrictNumber(body, "skillPartialCredit", { min: 0, max: 1, fallback: base.skillPartialCredit });
  if (!skillPartialCredit.ok) return skillPartialCredit;
  const skillGapCredit = parseStrictNumber(body, "skillGapCredit", { min: 0, max: 1, fallback: base.skillGapCredit });
  if (!skillGapCredit.ok) return skillGapCredit;
  if (skillFullCredit.value < skillPartialCredit.value || skillPartialCredit.value < skillGapCredit.value) {
    return { ok: false, error: "Skill credits must satisfy full >= partial >= gap" };
  }

  const interestDayToDayWeight = parseStrictNumber(body, "interestDayToDayWeight", { min: 0, max: 1000, fallback: base.interestDayToDayWeight });
  if (!interestDayToDayWeight.ok) return interestDayToDayWeight;
  const interestRoleWeight = parseStrictNumber(body, "interestRoleWeight", { min: 0, max: 1000, fallback: base.interestRoleWeight });
  if (!interestRoleWeight.ok) return interestRoleWeight;
  const interestCompanyAndTeamWeight = parseStrictNumber(body, "interestCompanyAndTeamWeight", { min: 0, max: 1000, fallback: base.interestCompanyAndTeamWeight });
  if (!interestCompanyAndTeamWeight.ok) return interestCompanyAndTeamWeight;
  const interestIndustryWeight = parseStrictNumber(body, "interestIndustryWeight", { min: 0, max: 1000, fallback: base.interestIndustryWeight });
  if (!interestIndustryWeight.ok) return interestIndustryWeight;

  const interestClearFitRating = parseStrictNumber(body, "interestClearFitRating", { min: 0, max: 1, fallback: base.interestClearFitRating });
  if (!interestClearFitRating.ok) return interestClearFitRating;
  const interestPartialFitRating = parseStrictNumber(body, "interestPartialFitRating", { min: 0, max: 1, fallback: base.interestPartialFitRating });
  if (!interestPartialFitRating.ok) return interestPartialFitRating;
  const interestMismatchRating = parseStrictNumber(body, "interestMismatchRating", { min: 0, max: 1, fallback: base.interestMismatchRating });
  if (!interestMismatchRating.ok) return interestMismatchRating;
  if (interestClearFitRating.value < interestPartialFitRating.value || interestPartialFitRating.value < interestMismatchRating.value) {
    return { ok: false, error: "Interest ratings must satisfy clear >= partial >= mismatch" };
  }

  const benefitsMode = parseEnum(body, "benefitsMode", BENEFITS_MODES, base.benefitsMode);
  if (!benefitsMode.ok) return benefitsMode;
  const benefitsMaxBonus = parseStrictNumber(body, "benefitsMaxBonus", { min: 0, max: 0.5, fallback: base.benefitsMaxBonus });
  if (!benefitsMaxBonus.ok) return benefitsMaxBonus;
  const practicalCoreWeight = parseStrictNumber(body, "practicalCoreWeight", { min: 0, max: 1000, fallback: base.practicalCoreWeight });
  if (!practicalCoreWeight.ok) return practicalCoreWeight;
  const practicalBenefitsWeight = parseStrictNumber(body, "practicalBenefitsWeight", { min: 0, max: 1000, fallback: base.practicalBenefitsWeight });
  if (!practicalBenefitsWeight.ok) return practicalBenefitsWeight;
  const unclearHybridOfficePolicy = parseEnum(body, "unclearHybridOfficePolicy", HYBRID_OFFICE_POLICIES, base.unclearHybridOfficePolicy);
  if (!unclearHybridOfficePolicy.ok) return unclearHybridOfficePolicy;

  return {
    ok: true,
    value: {
      skillsMinimum: skillsMinimum.value,
      interestsMinimum: interestsMinimum.value,
      practicalFitMinimum: practicalFitMinimum.value,
      essentialSkillWeight: essentialSkillWeight.value,
      bonusSkillWeight: bonusSkillWeight.value,
      skillFullCredit: skillFullCredit.value,
      skillPartialCredit: skillPartialCredit.value,
      skillGapCredit: skillGapCredit.value,
      interestDayToDayWeight: interestDayToDayWeight.value,
      interestRoleWeight: interestRoleWeight.value,
      interestCompanyAndTeamWeight: interestCompanyAndTeamWeight.value,
      interestIndustryWeight: interestIndustryWeight.value,
      interestClearFitRating: interestClearFitRating.value,
      interestPartialFitRating: interestPartialFitRating.value,
      interestMismatchRating: interestMismatchRating.value,
      benefitsMode: benefitsMode.value,
      benefitsMaxBonus: benefitsMaxBonus.value,
      practicalCoreWeight: practicalCoreWeight.value,
      practicalBenefitsWeight: practicalBenefitsWeight.value,
      unclearHybridOfficePolicy: unclearHybridOfficePolicy.value,
    },
  };
}

function parseCategoryRatings(raw: unknown): ParseResult<Record<string, number>> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "categoryRatings must be a JSON object" };
  }
  const entries = Object.entries(raw);
  if (entries.length === 0 || entries.length > 32) {
    return { ok: false, error: "categoryRatings must contain between 1 and 32 entries" };
  }
  const cleaned: Record<string, number> = {};
  for (const [key, val] of entries) {
    if (!criterionKeyPattern.test(key)) {
      return { ok: false, error: `Invalid categoryRatings key: ${key}` };
    }
    if (typeof val !== "number") {
      return { ok: false, error: `categoryRatings.${key} must be a finite number` };
    }
    const parsed = parseScaledDecimal(val, { min: 0, max: 1, fieldName: `categoryRatings.${key}` });
    if (!parsed.ok) return parsed;
    cleaned[key] = parsed.value;
  }
  if (Buffer.byteLength(JSON.stringify(cleaned), "utf8") > 4096) {
    return { ok: false, error: "categoryRatings exceeds 4096 bytes" };
  }
  return { ok: true, value: cleaned };
}

function parsePreferenceInput(
  body: Record<string, unknown>,
  options: { allowId?: boolean } = {},
): ParseResult<PreferenceInput> {
  const unknownKeyError = rejectUnknownKeys(
    body,
    allowedPreferenceKeys,
    "preference",
    options.allowId ? "id" : undefined,
  );
  if (unknownKeyError) {
    return { ok: false, error: unknownKeyError };
  }
  const pool = parseEnum(body, "pool", SCORING_POOLS);
  if (!pool.ok) return pool;

  const label = parseOptionalString(body, "label", { required: true, maxLength: 160 });
  if (!label.ok || label.value === null) {
    return label.ok ? { ok: false, error: "label is required" } : label;
  }

  let criterionKey: string | null = null;
  if (Object.hasOwn(body, "criterionKey") && body.criterionKey !== undefined && body.criterionKey !== null) {
    if (typeof body.criterionKey !== "string" || !criterionKeyPattern.test(body.criterionKey)) {
      return { ok: false, error: "Invalid criterionKey" };
    }
    criterionKey = body.criterionKey;
  }

  const status = parseEnum(body, "status", preferenceStatuses, "decided");
  if (!status.ok) return status;

  let preferenceValue: PreferenceScaleValue | null = null;
  if (status.value === "decided") {
    const rawVal = body.preferenceValue;
    if (
      typeof rawVal !== "number" ||
      !Number.isFinite(rawVal) ||
      !PREFERENCE_VALUES.includes(rawVal as PreferenceScaleValue)
    ) {
      return { ok: false, error: "preferenceValue must be -1, -0.5, 0, 0.5, or 1 when status is decided" };
    }
    preferenceValue = rawVal as PreferenceScaleValue;
  } else if (
    Object.hasOwn(body, "preferenceValue") &&
    body.preferenceValue !== undefined &&
    body.preferenceValue !== null
  ) {
    return { ok: false, error: "preferenceValue must be null when status is unsure" };
  }

  const multiplier = parseStrictNumber(body, "multiplier", { min: 0, max: 1000, fallback: 1 });
  if (!multiplier.ok) return multiplier;

  const valueType = parseEnum(body, "valueType", VALUE_TYPES, "qualitative");
  if (!valueType.ok) return valueType;

  if (pool.value !== "core_practical" && pool.value !== "benefits" && valueType.value !== "qualitative") {
    return { ok: false, error: "Interest pools only support qualitative preferences" };
  }

  let targetValue: number | null = null;
  let zeroScoreValue: number | null = null;
  let numericUnit: string | null = null;
  let categoryRatings: Record<string, number> | null = null;

  if (valueType.value === "numeric_range") {
    if (Object.hasOwn(body, "categoryRatings") && body.categoryRatings !== undefined && body.categoryRatings !== null) {
      return { ok: false, error: "categoryRatings is only valid for categorical preferences" };
    }
    const targetRes = parseOptionalStrictNumber(body, "targetValue", { min: 0, max: 1_000_000_000 });
    if (!targetRes.ok) return targetRes;
    const zeroRes = parseOptionalStrictNumber(body, "zeroScoreValue", { min: 0, max: 1_000_000_000 });
    if (!zeroRes.ok) return zeroRes;
    if ((targetRes.value === null) !== (zeroRes.value === null)) {
      return { ok: false, error: "targetValue and zeroScoreValue must both be set or both be null" };
    }
    if (targetRes.value !== null && targetRes.value === zeroRes.value) {
      return { ok: false, error: "targetValue and zeroScoreValue must differ" };
    }
    if (status.value === "decided" && preferenceValue !== 0 && targetRes.value === null) {
      return { ok: false, error: "Active numeric_range preferences require targetValue and zeroScoreValue" };
    }
    const unitRes = parseOptionalString(body, "numericUnit", { required: false, maxLength: 40 });
    if (!unitRes.ok) return unitRes;
    targetValue = targetRes.value;
    zeroScoreValue = zeroRes.value;
    numericUnit = unitRes.value;
  } else if (valueType.value === "categorical") {
    if (
      (Object.hasOwn(body, "targetValue") && body.targetValue !== undefined && body.targetValue !== null) ||
      (Object.hasOwn(body, "zeroScoreValue") && body.zeroScoreValue !== undefined && body.zeroScoreValue !== null) ||
      (Object.hasOwn(body, "numericUnit") && body.numericUnit !== undefined && body.numericUnit !== null)
    ) {
      return { ok: false, error: "Numeric fields are only valid for numeric_range preferences" };
    }
    const ratingsRes = parseCategoryRatings(body.categoryRatings);
    if (!ratingsRes.ok) return ratingsRes;
    categoryRatings = ratingsRes.value;
  } else {
    if (
      (Object.hasOwn(body, "targetValue") && body.targetValue !== undefined && body.targetValue !== null) ||
      (Object.hasOwn(body, "zeroScoreValue") && body.zeroScoreValue !== undefined && body.zeroScoreValue !== null) ||
      (Object.hasOwn(body, "numericUnit") && body.numericUnit !== undefined && body.numericUnit !== null) ||
      (Object.hasOwn(body, "categoryRatings") && body.categoryRatings !== undefined && body.categoryRatings !== null)
    ) {
      return { ok: false, error: "Qualitative preferences cannot include numeric_range or categorical fields" };
    }
  }

  const notes = parseOptionalString(body, "notes", { required: false, maxLength: 500, multiLine: true });
  if (!notes.ok) return notes;

  let sortOrder = 0;
  if (Object.hasOwn(body, "sortOrder") && body.sortOrder !== undefined) {
    if (
      typeof body.sortOrder !== "number" ||
      !Number.isInteger(body.sortOrder) ||
      body.sortOrder < -1_000_000 ||
      body.sortOrder > 1_000_000
    ) {
      return { ok: false, error: "sortOrder must be an integer between -1000000 and 1000000" };
    }
    sortOrder = body.sortOrder;
  }

  const source = parseEnum(body, "source", preferenceSources, "manual");
  if (!source.ok) return source;

  return {
    ok: true,
    value: {
      pool: pool.value,
      label: label.value,
      criterionKey,
      status: status.value,
      preferenceValue,
      multiplier: multiplier.value,
      valueType: valueType.value,
      targetValue,
      zeroScoreValue,
      numericUnit,
      categoryRatings,
      notes: notes.value,
      sortOrder,
      source: source.value,
    },
  };
}

function validateJsonValueDepthAndChars(value: unknown, depth: number): string | null {
  if (depth > 6) {
    return "Interview draft exceeds maximum nesting depth";
  }
  if (value === null || typeof value === "boolean") {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? null : "Interview draft contains non-finite number";
  }
  if (typeof value === "string") {
    return multiLineControlPattern.test(value)
      ? "Interview draft contains disallowed control characters"
      : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const err = validateJsonValueDepthAndChars(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (singleLineControlPattern.test(k)) {
        return "Interview draft contains invalid key";
      }
      const err = validateJsonValueDepthAndChars(v, depth + 1);
      if (err) return err;
    }
    return null;
  }
  return "Interview draft contains unsupported value";
}

function parseInterviewDraftInput(body: Record<string, unknown>): ParseResult<Record<string, unknown>> {
  const allowedTopKeys = new Set([
    "version",
    "scope",
    "currentStep",
    "answers",
    "suggestedSettings",
    "suggestedPreferences",
  ]);
  for (const key of Object.keys(body)) {
    if (!allowedTopKeys.has(key)) {
      return { ok: false, error: `Unsupported interview draft field: ${key}` };
    }
  }
  if (body.version !== 1) {
    return { ok: false, error: "Interview draft version must be 1" };
  }
  const scope = parseEnum(body, "scope", draftScopes);
  if (!scope.ok) return scope;

  const rawStep = body.currentStep;
  const validStep =
    (typeof rawStep === "number" && Number.isInteger(rawStep) && rawStep >= 0 && rawStep <= 100) ||
    (typeof rawStep === "string" &&
      !singleLineControlPattern.test(rawStep) &&
      rawStep.trim().length >= 1 &&
      rawStep.trim().length <= 80);
  if (!validStep) {
    return { ok: false, error: "Invalid currentStep" };
  }
  const currentStep = typeof rawStep === "string" ? rawStep.trim() : rawStep;

  if (!isPlainObject(body.answers)) {
    return { ok: false, error: "answers must be a JSON object" };
  }
  if (
    Object.hasOwn(body, "suggestedSettings") &&
    body.suggestedSettings !== undefined &&
    body.suggestedSettings !== null &&
    !isPlainObject(body.suggestedSettings)
  ) {
    return { ok: false, error: "suggestedSettings must be a JSON object" };
  }
  if (
    Object.hasOwn(body, "suggestedPreferences") &&
    body.suggestedPreferences !== undefined &&
    body.suggestedPreferences !== null &&
    !Array.isArray(body.suggestedPreferences) &&
    !isPlainObject(body.suggestedPreferences)
  ) {
    return { ok: false, error: "suggestedPreferences must be an array or JSON object" };
  }

  const draft: Record<string, unknown> = {
    version: 1,
    scope: scope.value,
    currentStep,
    answers: body.answers,
  };
  if (body.suggestedSettings !== undefined && body.suggestedSettings !== null) {
    draft.suggestedSettings = body.suggestedSettings;
  }
  if (body.suggestedPreferences !== undefined && body.suggestedPreferences !== null) {
    draft.suggestedPreferences = body.suggestedPreferences;
  }

  const depthError = validateJsonValueDepthAndChars(draft, 1);
  if (depthError) {
    return { ok: false, error: depthError };
  }
  if (Buffer.byteLength(JSON.stringify(draft), "utf8") > maxBodyBytes) {
    return { ok: false, error: "Interview draft exceeds maximum size" };
  }

  return { ok: true, value: draft };
}

function checkMutationAuthAndOrigin(
  request: IncomingMessage,
  response: ServerResponse,
): boolean {
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return false;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return false;
  }
  return true;
}

async function authenticateMutationBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Record<string, unknown> | null> {
  if (!checkMutationAuthAndOrigin(request, response)) {
    return null;
  }
  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Expected application/json" });
    return null;
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) {
    sendJson(
      response,
      bodyResult.status,
      { error: bodyResult.error },
      bodyResult.status === 413 ? { Connection: "close" } : undefined,
    );
    return null;
  }

  if (!isPlainObject(bodyResult.body)) {
    sendJson(response, 400, { error: "Expected a JSON object" });
    return null;
  }

  return bodyResult.body;
}

function send204(response: ServerResponse): void {
  applySecurityHeaders(response);
  response.writeHead(204).end();
}

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

function isPgCheckViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23514"
  );
}

function handleMatchingError(
  response: ServerResponse,
  route: string,
  error: unknown,
  fallbackMessage: string,
): void {
  if (error instanceof ValidationError) {
    sendJson(response, 400, { error: error.message });
    return;
  }
  if (error instanceof NotFoundError) {
    sendJson(response, 404, { error: error.message });
    return;
  }
  if (error instanceof ConflictError) {
    sendJson(response, 409, {
      error: error.message,
      code: error.code,
      ...(error.conflicts ? { conflicts: error.conflicts } : {}),
    });
    return;
  }
  logServerError(route, 500, error);
  if (!response.destroyed && !response.headersSent) {
    sendJson(response, 500, { error: fallbackMessage });
  }
}

async function selectSettings(client: QueryExecutor, accountId: number): Promise<MatchingSettings> {
  const result = await client.query<MatchingSettingsRow>(
    `SELECT skills_minimum, interests_minimum, practical_fit_minimum,
            essential_skill_weight, bonus_skill_weight,
            skill_full_credit, skill_partial_credit, skill_gap_credit,
            interest_day_to_day_weight, interest_role_weight,
            interest_company_and_team_weight, interest_industry_weight,
            interest_clear_fit_rating, interest_partial_fit_rating, interest_mismatch_rating,
            benefits_mode, benefits_max_bonus,
            practical_core_weight, practical_benefits_weight,
            unclear_hybrid_office_policy, setup_completed_at, updated_at
     FROM matching_settings
     WHERE account_id = $1`,
    [accountId],
  );
  return result.rows[0] ? formatSettings(result.rows[0]) : defaultSettings();
}

async function selectPreferences(
  client: QueryExecutor,
  accountId: number,
  poolFilter: ScoringPool | null = null,
): Promise<PreferenceRecord[]> {
  const result = await client.query<PreferenceRow>(
    `SELECT id, pool, label, criterion_key, status, preference_value, multiplier,
            value_type, target_value, zero_score_value, numeric_unit, category_ratings,
            notes, sort_order, source, created_at, updated_at
     FROM preferences
     WHERE account_id = $1
       AND ($2::text IS NULL OR pool = $2)
     ORDER BY pool ASC, sort_order ASC, id ASC`,
    [accountId, poolFilter],
  );
  return result.rows.map(formatPreference);
}

async function selectInterviewDraft(
  client: QueryExecutor,
  accountId: number,
): Promise<InterviewDraftPayload | null> {
  const result = await client.query<InterviewDraftRow>(
    `SELECT interview_draft, updated_at
     FROM matching_interview_drafts
     WHERE account_id = $1`,
    [accountId],
  );
  return result.rows[0] ? formatInterviewDraft(result.rows[0]) : null;
}

async function upsertSettingsRow(
  client: QueryExecutor,
  accountId: number,
  v: MatchingSettingsInput,
  markSetupCompleted: boolean,
): Promise<MatchingSettings> {
  const result = await client.query<MatchingSettingsRow>(
    `INSERT INTO matching_settings (
       account_id, skills_minimum, interests_minimum, practical_fit_minimum,
       essential_skill_weight, bonus_skill_weight,
       skill_full_credit, skill_partial_credit, skill_gap_credit,
       interest_day_to_day_weight, interest_role_weight,
       interest_company_and_team_weight, interest_industry_weight,
       interest_clear_fit_rating, interest_partial_fit_rating, interest_mismatch_rating,
       benefits_mode, benefits_max_bonus,
       practical_core_weight, practical_benefits_weight,
       unclear_hybrid_office_policy, setup_completed_at
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
       $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
       CASE WHEN $22 THEN CURRENT_TIMESTAMP ELSE NULL END
     )
     ON CONFLICT (account_id) DO UPDATE SET
       skills_minimum = EXCLUDED.skills_minimum,
       interests_minimum = EXCLUDED.interests_minimum,
       practical_fit_minimum = EXCLUDED.practical_fit_minimum,
       essential_skill_weight = EXCLUDED.essential_skill_weight,
       bonus_skill_weight = EXCLUDED.bonus_skill_weight,
       skill_full_credit = EXCLUDED.skill_full_credit,
       skill_partial_credit = EXCLUDED.skill_partial_credit,
       skill_gap_credit = EXCLUDED.skill_gap_credit,
       interest_day_to_day_weight = EXCLUDED.interest_day_to_day_weight,
       interest_role_weight = EXCLUDED.interest_role_weight,
       interest_company_and_team_weight = EXCLUDED.interest_company_and_team_weight,
       interest_industry_weight = EXCLUDED.interest_industry_weight,
       interest_clear_fit_rating = EXCLUDED.interest_clear_fit_rating,
       interest_partial_fit_rating = EXCLUDED.interest_partial_fit_rating,
       interest_mismatch_rating = EXCLUDED.interest_mismatch_rating,
       benefits_mode = EXCLUDED.benefits_mode,
       benefits_max_bonus = EXCLUDED.benefits_max_bonus,
       practical_core_weight = EXCLUDED.practical_core_weight,
       practical_benefits_weight = EXCLUDED.practical_benefits_weight,
       unclear_hybrid_office_policy = EXCLUDED.unclear_hybrid_office_policy,
       setup_completed_at = CASE
         WHEN $22 THEN COALESCE(matching_settings.setup_completed_at, CURRENT_TIMESTAMP)
         ELSE matching_settings.setup_completed_at
       END,
       updated_at = CURRENT_TIMESTAMP
     RETURNING skills_minimum, interests_minimum, practical_fit_minimum,
               essential_skill_weight, bonus_skill_weight,
               skill_full_credit, skill_partial_credit, skill_gap_credit,
               interest_day_to_day_weight, interest_role_weight,
               interest_company_and_team_weight, interest_industry_weight,
               interest_clear_fit_rating, interest_partial_fit_rating, interest_mismatch_rating,
               benefits_mode, benefits_max_bonus,
               practical_core_weight, practical_benefits_weight,
               unclear_hybrid_office_policy, setup_completed_at, updated_at`,
    [
      accountId,
      v.skillsMinimum,
      v.interestsMinimum,
      v.practicalFitMinimum,
      v.essentialSkillWeight,
      v.bonusSkillWeight,
      v.skillFullCredit,
      v.skillPartialCredit,
      v.skillGapCredit,
      v.interestDayToDayWeight,
      v.interestRoleWeight,
      v.interestCompanyAndTeamWeight,
      v.interestIndustryWeight,
      v.interestClearFitRating,
      v.interestPartialFitRating,
      v.interestMismatchRating,
      v.benefitsMode,
      v.benefitsMaxBonus,
      v.practicalCoreWeight,
      v.practicalBenefitsWeight,
      v.unclearHybridOfficePolicy,
      markSetupCompleted,
    ],
  );
  return formatSettings(result.rows[0]);
}

async function lockAccount(client: QueryExecutor, accountId: number): Promise<void> {
  await client.query(`SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE`, [accountId]);
}

async function assertPoolWeightsValid(client: QueryExecutor, accountId: number): Promise<PreferenceRecord[]> {
  const all = await selectPreferences(client, accountId);
  const check = validatePoolWeights(all);
  if (!check.valid) {
    throw new ConflictError(
      "Mild preference weight cannot exceed strong preference weight in the same pool and direction",
      "WEIGHT_RULE_CONFLICT",
      check.conflicts,
    );
  }
  return all;
}

async function insertPreferenceRow(
  client: QueryExecutor,
  accountId: number,
  v: PreferenceInput,
): Promise<PreferenceRecord> {
  try {
    const result = await client.query<PreferenceRow>(
      `INSERT INTO preferences (
         account_id, pool, label, criterion_key, status, preference_value,
         multiplier, value_type, target_value, zero_score_value, numeric_unit,
         category_ratings, notes, sort_order, source
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)
       RETURNING id, pool, label, criterion_key, status, preference_value, multiplier,
                 value_type, target_value, zero_score_value, numeric_unit, category_ratings,
                 notes, sort_order, source, created_at, updated_at`,
      [
        accountId,
        v.pool,
        v.label,
        v.criterionKey,
        v.status,
        v.preferenceValue,
        v.multiplier,
        v.valueType,
        v.targetValue,
        v.zeroScoreValue,
        v.numericUnit,
        v.categoryRatings ? JSON.stringify(v.categoryRatings) : null,
        v.notes,
        v.sortOrder,
        v.source,
      ],
    );
    return formatPreference(result.rows[0]);
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new ConflictError(
        "A preference with that label or criterion key already exists in this pool",
        "DUPLICATE_PREFERENCE",
      );
    }
    throw error;
  }
}

async function updatePreferenceRow(
  client: QueryExecutor,
  accountId: number,
  preferenceId: number,
  v: PreferenceInput,
): Promise<PreferenceRecord | null> {
  try {
    const result = await client.query<PreferenceRow>(
      `UPDATE preferences
       SET pool = $3,
           label = $4,
           criterion_key = $5,
           status = $6,
           preference_value = $7,
           multiplier = $8,
           value_type = $9,
           target_value = $10,
           zero_score_value = $11,
           numeric_unit = $12,
           category_ratings = $13::jsonb,
           notes = $14,
           sort_order = $15,
           source = $16,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND account_id = $2
       RETURNING id, pool, label, criterion_key, status, preference_value, multiplier,
                 value_type, target_value, zero_score_value, numeric_unit, category_ratings,
                 notes, sort_order, source, created_at, updated_at`,
      [
        preferenceId,
        accountId,
        v.pool,
        v.label,
        v.criterionKey,
        v.status,
        v.preferenceValue,
        v.multiplier,
        v.valueType,
        v.targetValue,
        v.zeroScoreValue,
        v.numericUnit,
        v.categoryRatings ? JSON.stringify(v.categoryRatings) : null,
        v.notes,
        v.sortOrder,
        v.source,
      ],
    );
    return result.rows[0] ? formatPreference(result.rows[0]) : null;
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new ConflictError(
        "A preference with that label or criterion key already exists in this pool",
        "DUPLICATE_PREFERENCE",
      );
    }
    throw error;
  }
}

async function getMatchingBundle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, async (client, accountId) => {
      const settings = await selectSettings(client, accountId);
      const preferences = await selectPreferences(client, accountId);
      const interviewDraft = await selectInterviewDraft(client, accountId);
      return { settings, preferences, interviewDraft };
    });
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, session.result);
  } catch (error) {
    handleMatchingError(response, "GET /api/matching", error, "Could not load matching settings");
  }
}

async function putMatchingSettings(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseSettingsInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (client, accountId) =>
      withTransaction(async (tx) => {
        const settings = await upsertSettingsRow(tx, accountId, input.value, false);
        await recalculateAllUnappliedPostings(tx, accountId);
        return settings;
      }),
    );
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { settings: session.result });
  } catch (error) {
    handleMatchingError(response, "PUT /api/matching/settings", error, "Could not save matching settings");
  }
}

async function listPreferences(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, (client, accountId) => {
      const url = new URL(request.url ?? "/api/matching/preferences", "https://127.0.0.1:3000");
      const rawPool = url.searchParams.get("pool");
      let poolFilter: ScoringPool | null = null;
      if (rawPool !== null) {
        if (!SCORING_POOLS.includes(rawPool as ScoringPool)) {
          throw new ValidationError("Invalid pool filter");
        }
        poolFilter = rawPool as ScoringPool;
      }
      return selectPreferences(client, accountId, poolFilter);
    });
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { preferences: session.result });
  } catch (error) {
    handleMatchingError(response, "GET /api/matching/preferences", error, "Could not load preferences");
  }
}

async function createPreference(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parsePreferenceInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (_client, accountId) =>
      withTransaction(async (tx) => {
        await lockAccount(tx, accountId);
        const created = await insertPreferenceRow(tx, accountId, input.value);
        await assertPoolWeightsValid(tx, accountId);
        await recalculateAllUnappliedPostings(tx, accountId);
        const evidence = await handleProfileOrPreferenceEvidenceChange(tx, accountId);
        return { created, wake: evidence.queuedJobIds.length > 0 };
      }),
    );
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(
      response,
      201,
      { preference: session.result.created },
      { Location: `/api/matching/preferences/${session.result.created.id}` },
    );
  } catch (error) {
    handleMatchingError(response, "POST /api/matching/preferences", error, "Could not create preference");
  }
}

async function updatePreferenceById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const preferenceId = parsePositiveIntId(rawId);
    const input = parsePreferenceInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (_client, accountId) => {
      if (preferenceId === null) {
        return Promise.resolve(null);
      }
      return withTransaction(async (tx) => {
        await lockAccount(tx, accountId);
        const prevRes = await tx.query<{ label: string }>(
          "SELECT label FROM preferences WHERE id = $1 AND account_id = $2",
          [preferenceId, accountId],
        );
        const prevLabel = prevRes.rows[0]?.label;
        const updated = await updatePreferenceRow(tx, accountId, preferenceId, input.value);
        if (!updated) {
          throw new NotFoundError("Preference not found");
        }
        await assertPoolWeightsValid(tx, accountId);
        await recalculateAllUnappliedPostings(tx, accountId);
        let wake = false;
        if (prevLabel !== undefined && prevLabel !== updated.label) {
          const evidence = await handleProfileOrPreferenceEvidenceChange(tx, accountId);
          wake = evidence.queuedJobIds.length > 0;
        }
        return { updated, wake };
      });
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (session.result === null) {
      sendJson(response, 404, { error: "Preference not found" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, { preference: session.result.updated });
  } catch (error) {
    handleMatchingError(response, "PUT /api/matching/preferences/:id", error, "Could not update preference");
  }
}

async function deletePreferenceById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    if (!checkMutationAuthAndOrigin(request, response)) {
      return;
    }

    const preferenceId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (preferenceId === null) {
        return false;
      }
      const deleted = await client.query(
        `DELETE FROM preferences WHERE id = $1 AND account_id = $2`,
        [preferenceId, accountId],
      );
      if ((deleted.rowCount ?? 0) > 0) {
        await recalculateAllUnappliedPostings(client, accountId);
        return true;
      }
      return false;
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Preference not found" });
      return;
    }
    send204(response);
  } catch (error) {
    handleMatchingError(response, "DELETE /api/matching/preferences/:id", error, "Could not delete preference");
  }
}

async function getInterviewDraft(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, (client, accountId) =>
      selectInterviewDraft(client, accountId),
    );
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { interviewDraft: session.result });
  } catch (error) {
    handleMatchingError(response, "GET /api/matching/interview-draft", error, "Could not load interview draft");
  }
}

async function putInterviewDraft(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const draft = parseInterviewDraftInput(body);
    if (!draft.ok) {
      sendJson(response, 400, { error: draft.error });
      return;
    }

    const session = await runWithSession(request, async (client, accountId) => {
      try {
        const result = await client.query<InterviewDraftRow>(
          `INSERT INTO matching_interview_drafts (account_id, interview_draft)
           VALUES ($1, $2::jsonb)
           ON CONFLICT (account_id) DO UPDATE SET
             interview_draft = EXCLUDED.interview_draft,
             updated_at = CURRENT_TIMESTAMP
           RETURNING interview_draft, updated_at`,
          [accountId, JSON.stringify(draft.value)],
        );
        return formatInterviewDraft(result.rows[0]);
      } catch (error) {
        if (isPgCheckViolation(error)) {
          throw new ValidationError("Interview draft exceeds maximum stored size");
        }
        throw error;
      }
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { interviewDraft: session.result });
  } catch (error) {
    handleMatchingError(response, "PUT /api/matching/interview-draft", error, "Could not save interview draft");
  }
}

async function deleteInterviewDraft(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    if (!checkMutationAuthAndOrigin(request, response)) {
      return;
    }

    const session = await runWithSession(request, async (client, accountId) => {
      await client.query(`DELETE FROM matching_interview_drafts WHERE account_id = $1`, [accountId]);
      return true;
    });
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    send204(response);
  } catch (error) {
    handleMatchingError(response, "DELETE /api/matching/interview-draft", error, "Could not discard interview draft");
  }
}

interface ConfirmInterviewPayload {
  settingsPatch: Record<string, unknown> | null;
  deleteIds: number[];
  upsert: Array<{ id: number | null; input: PreferenceInput }>;
}

function parseConfirmPayload(body: Record<string, unknown>): ParseResult<ConfirmInterviewPayload> {
  const unknownTop = rejectUnknownKeys(body, new Set(["settings", "preferences"]), "confirm");
  if (unknownTop) {
    return { ok: false, error: unknownTop };
  }

  let settingsPatch: Record<string, unknown> | null = null;
  if (Object.hasOwn(body, "settings") && body.settings !== undefined && body.settings !== null) {
    if (!isPlainObject(body.settings)) {
      return { ok: false, error: "settings must be a JSON object" };
    }
    settingsPatch = body.settings;
  }

  const deleteIds: number[] = [];
  const upsert: Array<{ id: number | null; input: PreferenceInput }> = [];

  if (Object.hasOwn(body, "preferences") && body.preferences !== undefined && body.preferences !== null) {
    if (!isPlainObject(body.preferences)) {
      return { ok: false, error: "preferences must be a JSON object" };
    }
    const prefsBlock = body.preferences;
    const unknownPrefs = rejectUnknownKeys(
      prefsBlock,
      new Set(["deleteIds", "upsert"]),
      "confirm.preferences",
    );
    if (unknownPrefs) {
      return { ok: false, error: unknownPrefs };
    }

    if (Object.hasOwn(prefsBlock, "deleteIds") && prefsBlock.deleteIds !== undefined) {
      if (!Array.isArray(prefsBlock.deleteIds)) {
        return { ok: false, error: "preferences.deleteIds must be an array" };
      }
      const seen = new Set<number>();
      for (const rawId of prefsBlock.deleteIds) {
        if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0 || rawId > 2_147_483_647) {
          return { ok: false, error: "Invalid preference ID in preferences.deleteIds" };
        }
        if (seen.has(rawId)) {
          return { ok: false, error: "Duplicate preference ID in preferences.deleteIds" };
        }
        seen.add(rawId);
        deleteIds.push(rawId);
      }
    }

    if (Object.hasOwn(prefsBlock, "upsert") && prefsBlock.upsert !== undefined) {
      if (!Array.isArray(prefsBlock.upsert)) {
        return { ok: false, error: "preferences.upsert must be an array" };
      }
      for (const entry of prefsBlock.upsert) {
        if (!isPlainObject(entry)) {
          return { ok: false, error: "Each item in preferences.upsert must be a JSON object" };
        }
        let id: number | null = null;
        if (Object.hasOwn(entry, "id") && entry.id !== undefined && entry.id !== null) {
          if (typeof entry.id !== "number" || !Number.isInteger(entry.id) || entry.id <= 0 || entry.id > 2_147_483_647) {
            return { ok: false, error: "Invalid preference id in preferences.upsert" };
          }
          id = entry.id;
        }
        const parsedPref = parsePreferenceInput(entry, { allowId: true });
        if (!parsedPref.ok) return parsedPref;
        upsert.push({ id, input: parsedPref.value });
      }
    }
  }

  return { ok: true, value: { settingsPatch, deleteIds, upsert } };
}

async function confirmInterview(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const payload = parseConfirmPayload(body);
    if (!payload.ok) {
      sendJson(response, 400, { error: payload.error });
      return;
    }

    const session = await runWithSession(request, (_client, accountId) =>
      withTransaction(async (tx) => {
        await lockAccount(tx, accountId);

        const currentSettings = await selectSettings(tx, accountId);
        const mergedInput = parseSettingsInput(payload.value.settingsPatch ?? {}, currentSettings);
        if (!mergedInput.ok) {
          throw new ValidationError(mergedInput.error);
        }

        if (payload.value.deleteIds.length > 0) {
          const deleted = await tx.query<{ id: number }>(
            `DELETE FROM preferences
             WHERE account_id = $1 AND id = ANY($2::integer[])
             RETURNING id`,
            [accountId, payload.value.deleteIds],
          );
          if ((deleted.rowCount ?? 0) !== payload.value.deleteIds.length) {
            throw new ValidationError("One or more preference IDs in deleteIds were not found");
          }
        }

        for (const item of payload.value.upsert) {
          if (item.id !== null) {
            const updated = await updatePreferenceRow(tx, accountId, item.id, item.input);
            if (!updated) {
              throw new ValidationError("One or more preference IDs in upsert were not found");
            }
          } else {
            await insertPreferenceRow(tx, accountId, item.input);
          }
        }

        const preferences = await assertPoolWeightsValid(tx, accountId);
        const settings = await upsertSettingsRow(tx, accountId, mergedInput.value, true);
        await tx.query(`DELETE FROM matching_interview_drafts WHERE account_id = $1`, [accountId]);
        await recalculateAllUnappliedPostings(tx, accountId);
        const evidence = payload.value.upsert.some((u) => u.id === null)
          ? await handleProfileOrPreferenceEvidenceChange(tx, accountId)
          : { queuedJobIds: [] as number[] };

        return { settings, preferences, interviewDraft: null, wake: evidence.queuedJobIds.length > 0 };
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, {
      settings: session.result.settings,
      preferences: session.result.preferences,
      interviewDraft: null,
    });
  } catch (error) {
    handleMatchingError(response, "POST /api/matching/interview/confirm", error, "Could not confirm interview settings");
  }
}

/** Handles all /api/matching* authenticated routes. */
export async function handleMatchingRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);

  if (path === "/api/matching") {
    if (request.method === "GET") {
      await getMatchingBundle(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
    return;
  }

  if (path === "/api/matching/settings") {
    if (request.method === "PUT") {
      await putMatchingSettings(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use PUT" }, { Allow: "PUT" });
    return;
  }

  if (path === "/api/matching/preferences") {
    if (request.method === "GET") {
      await listPreferences(request, response);
      return;
    }
    if (request.method === "POST") {
      await createPreference(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
    return;
  }

  const prefMatch = /^\/api\/matching\/preferences\/([^/]+)$/.exec(path);
  if (prefMatch) {
    if (request.method === "PUT") {
      await updatePreferenceById(request, response, prefMatch[1]);
      return;
    }
    if (request.method === "DELETE") {
      await deletePreferenceById(request, response, prefMatch[1]);
      return;
    }
    sendJson(response, 405, { error: "Use PUT or DELETE" }, { Allow: "PUT, DELETE" });
    return;
  }

  if (path === "/api/matching/interview-draft") {
    if (request.method === "GET") {
      await getInterviewDraft(request, response);
      return;
    }
    if (request.method === "PUT") {
      await putInterviewDraft(request, response);
      return;
    }
    if (request.method === "DELETE") {
      await deleteInterviewDraft(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET, PUT, or DELETE" }, { Allow: "GET, PUT, DELETE" });
    return;
  }

  if (path === "/api/matching/interview/confirm") {
    if (request.method === "POST") {
      await confirmInterview(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }

  sendJson(response, 404, { error: "Not found" });
}
