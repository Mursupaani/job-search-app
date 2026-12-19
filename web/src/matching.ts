export const SCORING_POOLS = [
  "day_to_day",
  "role",
  "company_and_team",
  "industry",
  "core_practical",
  "benefits",
] as const;

export const INTEREST_POOLS = [
  "day_to_day",
  "role",
  "company_and_team",
  "industry",
] as const;

export const PRACTICAL_POOLS = ["core_practical", "benefits"] as const;
export const PREFERENCE_VALUES = [-1, -0.5, 0, 0.5, 1] as const;
export const BENEFITS_MODES = ["capped_bonus", "weighted"] as const;
export const HYBRID_OFFICE_POLICIES = ["pass", "needs_review"] as const;
export const VALUE_TYPES = ["qualitative", "numeric_range", "categorical"] as const;
export const PREFERENCE_STATUSES = ["decided", "unsure"] as const;
export const PREFERENCE_SOURCES = ["manual", "interview", "posting_followup"] as const;
export const INTERVIEW_SCOPES = ["full", "skills", "interests", "practical_fit", "weights"] as const;

export type ScoringPool = (typeof SCORING_POOLS)[number];
export type InterestPool = (typeof INTEREST_POOLS)[number];
export type PracticalPool = (typeof PRACTICAL_POOLS)[number];
export type PreferenceScaleValue = (typeof PREFERENCE_VALUES)[number];
export type BenefitsMode = (typeof BENEFITS_MODES)[number];
export type HybridOfficePolicy = (typeof HYBRID_OFFICE_POLICIES)[number];
export type PreferenceValueType = (typeof VALUE_TYPES)[number];
export type PreferenceStatus = (typeof PREFERENCE_STATUSES)[number];
export type PreferenceSource = (typeof PREFERENCE_SOURCES)[number];
export type InterviewScope = (typeof INTERVIEW_SCOPES)[number];

export type FitPresetKey = "stretch" | "solid" | "close" | "exact";

export interface FitPresetOption {
  key: FitPresetKey;
  label: string;
  minimum: number;
  summary: string;
}

export const FIT_PRESETS: readonly FitPresetOption[] = [
  {
    key: "stretch",
    label: "Open to a stretch",
    minimum: 0.5,
    summary: "Qualify roles when at least half of the weighted criteria line up.",
  },
  {
    key: "solid",
    label: "Solid match",
    minimum: 0.7,
    summary: "Recommended baseline where most criteria line up clearly.",
  },
  {
    key: "close",
    label: "Close match",
    minimum: 0.85,
    summary: "Qualify only roles that closely match your targets.",
  },
  {
    key: "exact",
    label: "Exact match",
    minimum: 1.0,
    summary: "Require full alignment across every active criterion.",
  },
] as const;

export interface PreferenceScaleOption {
  value: PreferenceScaleValue;
  label: string;
  description: string;
}

export const PREFERENCE_SCALE_OPTIONS: readonly PreferenceScaleOption[] = [
  {
    value: 1,
    label: "Strongly prefer to have",
    description: "Weight 1.0 — core priority to look for.",
  },
  {
    value: 0.5,
    label: "Nice to have",
    description: "Weight 0.5 — positive bonus, not a top demand.",
  },
  {
    value: 0,
    label: "No preference",
    description: "Weight 0.0 — left out of scoring.",
  },
  {
    value: -0.5,
    label: "Prefer to avoid",
    description: "Weight -0.5 — mild negative signal if present.",
  },
  {
    value: -1,
    label: "Strongly prefer to avoid",
    description: "Weight -1.0 — strong negative signal if present.",
  },
] as const;

export interface PoolMetadata {
  pool: ScoringPool;
  category: "interests" | "practical_fit";
  label: string;
  description: string;
  examples: string;
}

export const POOL_META: Record<ScoringPool, PoolMetadata> = {
  day_to_day: {
    pool: "day_to_day",
    category: "interests",
    label: "Day-to-day work",
    description: "Daily tasks, engineering workflows, and preferred or avoided tech stack & tools.",
    examples: "Building UI pages, writing API endpoints, debugging, automated tests, legacy maintenance",
  },
  role: {
    pool: "role",
    category: "interests",
    label: "Role",
    description: "Target role, responsibilities, autonomy, scope, and career growth.",
    examples: "Full-stack scope, clear career progression, customer-facing support rotation",
  },
  company_and_team: {
    pool: "company_and_team",
    category: "interests",
    label: "Company & team",
    description: "Mentorship, onboarding, code reviews, team vs. sole developer, company stage, and product vs. consultancy.",
    examples: "Structured onboarding, peer code reviews, product company vs. consultancy",
  },
  industry: {
    pool: "industry",
    category: "interests",
    label: "Industry",
    description: "Products, problem domains, sectors, and mission areas.",
    examples: "Healthcare, developer tools, climate/energy, fintech, gaming",
  },
  core_practical: {
    pool: "core_practical",
    category: "practical_fit",
    label: "Core practical",
    description: "Salary, location & commute, work arrangement, travel, working languages, contract type, and seniority.",
    examples: "Monthly gross salary target, remote/hybrid/on-site, commute under 45 min, English/Finnish",
  },
  benefits: {
    pool: "benefits",
    category: "practical_fit",
    label: "Benefits",
    description: "Perks and extra employment benefits.",
    examples: "Lunch voucher, gym/wellness benefit, extended healthcare, learning budget",
  },
};

export interface MatchingSettingsInput {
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

export interface MatchingSettings extends MatchingSettingsInput {
  setupCompletedAt: string | null;
  updatedAt: string | null;
}

export type MatchingSettingsEditableField = keyof MatchingSettingsInput;

export interface MatchingSettingsDraft {
  skillsMinimum: string;
  interestsMinimum: string;
  practicalFitMinimum: string;
  essentialSkillWeight: string;
  bonusSkillWeight: string;
  skillFullCredit: string;
  skillPartialCredit: string;
  skillGapCredit: string;
  interestDayToDayWeight: string;
  interestRoleWeight: string;
  interestCompanyAndTeamWeight: string;
  interestIndustryWeight: string;
  interestClearFitRating: string;
  interestPartialFitRating: string;
  interestMismatchRating: string;
  benefitsMode: BenefitsMode;
  benefitsMaxBonus: string;
  practicalCoreWeight: string;
  practicalBenefitsWeight: string;
  unclearHybridOfficePolicy: HybridOfficePolicy;
}

export interface PreferenceRecord {
  id: number;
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
  createdAt: string;
  updatedAt: string;
}

export interface PreferenceInput {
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

export interface WeightConflict {
  pool: ScoringPool;
  direction: "positive" | "negative";
  mildPreference: {
    id: number | null;
    label: string;
    multiplier: number;
  };
  strongPreference: {
    id: number | null;
    label: string;
    multiplier: number;
  };
  maxAllowedMultiplier: number;
}

export interface InterviewDraftPayload {
  draft: {
    version: 1;
    scope: InterviewScope;
    currentStep: string | number;
    answers: Record<string, unknown>;
    suggestedSettings?: Record<string, unknown>;
    suggestedPreferences?: unknown;
  };
  updatedAt: string;
}

export interface MatchingBundle {
  settings: MatchingSettings;
  preferences: PreferenceRecord[];
  interviewDraft: InterviewDraftPayload | null;
}

export interface ConfirmInterviewResponse {
  settings: MatchingSettings;
  preferences: PreferenceRecord[];
  interviewDraft: null;
}

const decimalPattern = /^-?(?:\d+)(?:\.(\d+))?$/;
const criterionKeyPattern = /^[a-z][a-z0-9_]{0,63}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isNullableIsoDateString(value: unknown): value is string | null {
  return value === null || isIsoDateString(value);
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}

export function createDefaultMatchingSettings(): MatchingSettings {
  return {
    skillsMinimum: 0.7,
    interestsMinimum: 0.7,
    practicalFitMinimum: 0.7,
    essentialSkillWeight: 2,
    bonusSkillWeight: 1,
    skillFullCredit: 1,
    skillPartialCredit: 0.5,
    skillGapCredit: 0,
    interestDayToDayWeight: 1,
    interestRoleWeight: 1,
    interestCompanyAndTeamWeight: 1,
    interestIndustryWeight: 1,
    interestClearFitRating: 1,
    interestPartialFitRating: 0.5,
    interestMismatchRating: 0,
    benefitsMode: "capped_bonus",
    benefitsMaxBonus: 0.1,
    practicalCoreWeight: 1,
    practicalBenefitsWeight: 0.25,
    unclearHybridOfficePolicy: "needs_review",
    setupCompletedAt: null,
    updatedAt: null,
  };
}

export function fitPresetToMinimum(preset: FitPresetKey): number {
  const found = FIT_PRESETS.find((option) => option.key === preset);
  return found ? found.minimum : 0.7;
}

export function minimumToFitPreset(minimum: number): FitPresetKey | null {
  const found = FIT_PRESETS.find((option) => Math.abs(option.minimum - minimum) < 0.0001);
  return found ? found.key : null;
}

export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function formatDecimalValue(value: number): string {
  return String(round4(value));
}

export function computeEssentialBonusRatio(
  essentialSkillWeight: number,
  bonusSkillWeight: number,
): number | null {
  if (!Number.isFinite(essentialSkillWeight) || !Number.isFinite(bonusSkillWeight) || bonusSkillWeight <= 0) {
    return null;
  }
  return round4(essentialSkillWeight / bonusSkillWeight);
}

export function applyEssentialBonusRatio(
  ratio: number,
  currentBonusWeight: number,
): { essentialSkillWeight: number; bonusSkillWeight: number } {
  const safeRatio = Math.max(0, Math.min(1000, round4(ratio)));
  const bonus =
    Number.isFinite(currentBonusWeight) && currentBonusWeight > 0
      ? round4(currentBonusWeight)
      : 1;
  const essential = Math.min(1000, round4(safeRatio * bonus));
  return {
    essentialSkillWeight: essential,
    bonusSkillWeight: bonus,
  };
}

export function settingsToDraft(settings: MatchingSettingsInput): MatchingSettingsDraft {
  return {
    skillsMinimum: formatDecimalValue(settings.skillsMinimum),
    interestsMinimum: formatDecimalValue(settings.interestsMinimum),
    practicalFitMinimum: formatDecimalValue(settings.practicalFitMinimum),
    essentialSkillWeight: formatDecimalValue(settings.essentialSkillWeight),
    bonusSkillWeight: formatDecimalValue(settings.bonusSkillWeight),
    skillFullCredit: formatDecimalValue(settings.skillFullCredit),
    skillPartialCredit: formatDecimalValue(settings.skillPartialCredit),
    skillGapCredit: formatDecimalValue(settings.skillGapCredit),
    interestDayToDayWeight: formatDecimalValue(settings.interestDayToDayWeight),
    interestRoleWeight: formatDecimalValue(settings.interestRoleWeight),
    interestCompanyAndTeamWeight: formatDecimalValue(settings.interestCompanyAndTeamWeight),
    interestIndustryWeight: formatDecimalValue(settings.interestIndustryWeight),
    interestClearFitRating: formatDecimalValue(settings.interestClearFitRating),
    interestPartialFitRating: formatDecimalValue(settings.interestPartialFitRating),
    interestMismatchRating: formatDecimalValue(settings.interestMismatchRating),
    benefitsMode: settings.benefitsMode,
    benefitsMaxBonus: formatDecimalValue(settings.benefitsMaxBonus),
    practicalCoreWeight: formatDecimalValue(settings.practicalCoreWeight),
    practicalBenefitsWeight: formatDecimalValue(settings.practicalBenefitsWeight),
    unclearHybridOfficePolicy: settings.unclearHybridOfficePolicy,
  };
}

export function parseDecimalInput(
  raw: string,
  options: { min: number; max: number; fieldLabel: string; maxDecimals?: number },
): { ok: true; value: number } | { ok: false; error: string } {
  const maxDecimals = options.maxDecimals ?? 4;
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, error: `${options.fieldLabel} is required.` };
  }
  const match = decimalPattern.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: `${options.fieldLabel} must be a decimal number with at most ${maxDecimals} decimal places.`,
    };
  }
  const fraction = match[1] ?? "";
  if (fraction.length > maxDecimals) {
    return {
      ok: false,
      error: `${options.fieldLabel} must have at most ${maxDecimals} decimal places.`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < options.min || parsed > options.max) {
    return {
      ok: false,
      error: `${options.fieldLabel} must be between ${options.min} and ${options.max}.`,
    };
  }
  return { ok: true, value: round4(parsed) };
}

export function validateSettingsDraft(
  draft: MatchingSettingsDraft,
):
  | { ok: true; value: MatchingSettingsInput }
  | {
      ok: false;
      error: string;
      fieldErrors: Partial<Record<MatchingSettingsEditableField, string>>;
    } {
  const fieldErrors: Partial<Record<MatchingSettingsEditableField, string>> = {};

  function parseField(
    field: MatchingSettingsEditableField,
    raw: string,
    min: number,
    max: number,
    label: string,
  ): number {
    const res = parseDecimalInput(raw, { min, max, fieldLabel: label });
    if (!res.ok) {
      fieldErrors[field] = res.error;
      return 0;
    }
    return res.value;
  }

  const skillsMinimum = parseField("skillsMinimum", draft.skillsMinimum, 0, 1, "Skills minimum");
  const interestsMinimum = parseField("interestsMinimum", draft.interestsMinimum, 0, 1, "Interests minimum");
  const practicalFitMinimum = parseField("practicalFitMinimum", draft.practicalFitMinimum, 0, 1, "Practical fit minimum");

  const essentialSkillWeight = parseField("essentialSkillWeight", draft.essentialSkillWeight, 0, 1000, "Essential skill weight");
  const bonusSkillWeight = parseField("bonusSkillWeight", draft.bonusSkillWeight, 0, 1000, "Bonus skill weight");
  if (!fieldErrors.essentialSkillWeight && !fieldErrors.bonusSkillWeight && essentialSkillWeight + bonusSkillWeight <= 0) {
    const msg = "Essential and bonus skill weights cannot both be 0.";
    fieldErrors.essentialSkillWeight = msg;
    fieldErrors.bonusSkillWeight = msg;
  }

  const skillFullCredit = parseField("skillFullCredit", draft.skillFullCredit, 0, 1, "Full match credit");
  const skillPartialCredit = parseField("skillPartialCredit", draft.skillPartialCredit, 0, 1, "Partial match credit");
  const skillGapCredit = parseField("skillGapCredit", draft.skillGapCredit, 0, 1, "Clear gap credit");
  const fullParsed = !fieldErrors.skillFullCredit;
  const partialParsed = !fieldErrors.skillPartialCredit;
  const gapParsed = !fieldErrors.skillGapCredit;
  if (fullParsed && partialParsed && skillFullCredit < skillPartialCredit) {
    fieldErrors.skillPartialCredit = "Partial match credit cannot exceed full match credit.";
  }
  if (partialParsed && gapParsed && skillPartialCredit < skillGapCredit) {
    fieldErrors.skillGapCredit = "Clear gap credit cannot exceed partial match credit.";
  }

  const interestDayToDayWeight = parseField("interestDayToDayWeight", draft.interestDayToDayWeight, 0, 1000, "Day-to-day work weight");
  const interestRoleWeight = parseField("interestRoleWeight", draft.interestRoleWeight, 0, 1000, "Role weight");
  const interestCompanyAndTeamWeight = parseField("interestCompanyAndTeamWeight", draft.interestCompanyAndTeamWeight, 0, 1000, "Company & team weight");
  const interestIndustryWeight = parseField("interestIndustryWeight", draft.interestIndustryWeight, 0, 1000, "Industry weight");

  const interestClearFitRating = parseField("interestClearFitRating", draft.interestClearFitRating, 0, 1, "Clear fit rating");
  const interestPartialFitRating = parseField("interestPartialFitRating", draft.interestPartialFitRating, 0, 1, "Partial fit rating");
  const interestMismatchRating = parseField("interestMismatchRating", draft.interestMismatchRating, 0, 1, "Mismatch rating");
  const clearParsed = !fieldErrors.interestClearFitRating;
  const partialRatingParsed = !fieldErrors.interestPartialFitRating;
  const mismatchParsed = !fieldErrors.interestMismatchRating;
  if (clearParsed && partialRatingParsed && interestClearFitRating < interestPartialFitRating) {
    fieldErrors.interestPartialFitRating = "Partial fit rating cannot exceed clear fit rating.";
  }
  if (partialRatingParsed && mismatchParsed && interestPartialFitRating < interestMismatchRating) {
    fieldErrors.interestMismatchRating = "Mismatch rating cannot exceed partial fit rating.";
  }

  const benefitsMaxBonus = parseField("benefitsMaxBonus", draft.benefitsMaxBonus, 0, 0.5, "Benefits max bonus");
  const practicalCoreWeight = parseField("practicalCoreWeight", draft.practicalCoreWeight, 0, 1000, "Core practical weight");
  const practicalBenefitsWeight = parseField("practicalBenefitsWeight", draft.practicalBenefitsWeight, 0, 1000, "Benefits sub-dimension weight");

  if (!isOneOf(draft.benefitsMode, BENEFITS_MODES)) {
    fieldErrors.benefitsMode = "Select a valid benefits mode.";
  }
  if (!isOneOf(draft.unclearHybridOfficePolicy, HYBRID_OFFICE_POLICIES)) {
    fieldErrors.unclearHybridOfficePolicy = "Select a valid hybrid office-access policy.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error: "Fix the highlighted matching settings before saving.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      skillsMinimum,
      interestsMinimum,
      practicalFitMinimum,
      essentialSkillWeight,
      bonusSkillWeight,
      skillFullCredit,
      skillPartialCredit,
      skillGapCredit,
      interestDayToDayWeight,
      interestRoleWeight,
      interestCompanyAndTeamWeight,
      interestIndustryWeight,
      interestClearFitRating,
      interestPartialFitRating,
      interestMismatchRating,
      benefitsMode: draft.benefitsMode,
      benefitsMaxBonus,
      practicalCoreWeight,
      practicalBenefitsWeight,
      unclearHybridOfficePolicy: draft.unclearHybridOfficePolicy,
    },
  };
}

export function isMatchingSettings(value: unknown): value is MatchingSettings {
  if (!isPlainObject(value)) return false;
  return (
    isFiniteInRange(value.skillsMinimum, 0, 1) &&
    isFiniteInRange(value.interestsMinimum, 0, 1) &&
    isFiniteInRange(value.practicalFitMinimum, 0, 1) &&
    isFiniteInRange(value.essentialSkillWeight, 0, 1000) &&
    isFiniteInRange(value.bonusSkillWeight, 0, 1000) &&
    value.essentialSkillWeight + value.bonusSkillWeight > 0 &&
    isFiniteInRange(value.skillFullCredit, 0, 1) &&
    isFiniteInRange(value.skillPartialCredit, 0, 1) &&
    isFiniteInRange(value.skillGapCredit, 0, 1) &&
    isFiniteInRange(value.interestDayToDayWeight, 0, 1000) &&
    isFiniteInRange(value.interestRoleWeight, 0, 1000) &&
    isFiniteInRange(value.interestCompanyAndTeamWeight, 0, 1000) &&
    isFiniteInRange(value.interestIndustryWeight, 0, 1000) &&
    isFiniteInRange(value.interestClearFitRating, 0, 1) &&
    isFiniteInRange(value.interestPartialFitRating, 0, 1) &&
    isFiniteInRange(value.interestMismatchRating, 0, 1) &&
    isOneOf(value.benefitsMode, BENEFITS_MODES) &&
    isFiniteInRange(value.benefitsMaxBonus, 0, 0.5) &&
    isFiniteInRange(value.practicalCoreWeight, 0, 1000) &&
    isFiniteInRange(value.practicalBenefitsWeight, 0, 1000) &&
    isOneOf(value.unclearHybridOfficePolicy, HYBRID_OFFICE_POLICIES) &&
    isNullableIsoDateString(value.setupCompletedAt) &&
    isNullableIsoDateString(value.updatedAt)
  );
}

export function isPreferenceRecord(value: unknown): value is PreferenceRecord {
  if (!isPlainObject(value)) return false;
  if (
    typeof value.id !== "number" ||
    !Number.isInteger(value.id) ||
    value.id <= 0 ||
    !isOneOf(value.pool, SCORING_POOLS) ||
    typeof value.label !== "string" ||
    value.label.trim() === "" ||
    (value.criterionKey !== null && typeof value.criterionKey !== "string") ||
    !isOneOf(value.status, PREFERENCE_STATUSES) ||
    !isFiniteInRange(value.multiplier, 0, 1000) ||
    !isOneOf(value.valueType, VALUE_TYPES) ||
    (value.targetValue !== null && !isFiniteInRange(value.targetValue, 0, 1_000_000_000)) ||
    (value.zeroScoreValue !== null && !isFiniteInRange(value.zeroScoreValue, 0, 1_000_000_000)) ||
    (value.numericUnit !== null && typeof value.numericUnit !== "string") ||
    (value.notes !== null && typeof value.notes !== "string") ||
    typeof value.sortOrder !== "number" ||
    !Number.isInteger(value.sortOrder) ||
    !isOneOf(value.source, PREFERENCE_SOURCES) ||
    !isIsoDateString(value.createdAt) ||
    !isIsoDateString(value.updatedAt)
  ) {
    return false;
  }

  if (value.status === "unsure") {
    if (value.preferenceValue !== null) return false;
  } else {
    if (
      typeof value.preferenceValue !== "number" ||
      !PREFERENCE_VALUES.includes(value.preferenceValue as PreferenceScaleValue)
    ) {
      return false;
    }
  }

  if (value.categoryRatings !== null) {
    if (!isPlainObject(value.categoryRatings)) return false;
    for (const [k, v] of Object.entries(value.categoryRatings)) {
      if (!criterionKeyPattern.test(k) || !isFiniteInRange(v, 0, 1)) {
        return false;
      }
    }
  }

  return true;
}

export function isWeightConflict(value: unknown): value is WeightConflict {
  if (!isPlainObject(value)) return false;
  if (
    !isOneOf(value.pool, SCORING_POOLS) ||
    (value.direction !== "positive" && value.direction !== "negative") ||
    !isFiniteInRange(value.maxAllowedMultiplier, 0, 1000)
  ) {
    return false;
  }
  const mild = value.mildPreference;
  const strong = value.strongPreference;
  if (!isPlainObject(mild) || !isPlainObject(strong)) return false;
  return (
    (mild.id === null || (typeof mild.id === "number" && Number.isInteger(mild.id))) &&
    typeof mild.label === "string" &&
    isFiniteInRange(mild.multiplier, 0, 1000) &&
    (strong.id === null || (typeof strong.id === "number" && Number.isInteger(strong.id))) &&
    typeof strong.label === "string" &&
    isFiniteInRange(strong.multiplier, 0, 1000)
  );
}

export function isInterviewDraftPayload(value: unknown): value is InterviewDraftPayload {
  if (!isPlainObject(value)) return false;
  if (!isIsoDateString(value.updatedAt) || !isPlainObject(value.draft)) {
    return false;
  }
  const d = value.draft;
  return (
    d.version === 1 &&
    isOneOf(d.scope, INTERVIEW_SCOPES) &&
    (typeof d.currentStep === "string" ||
      (typeof d.currentStep === "number" && Number.isInteger(d.currentStep))) &&
    isPlainObject(d.answers)
  );
}

export function isMatchingBundle(value: unknown): value is MatchingBundle {
  if (!isPlainObject(value)) return false;
  if (
    !isMatchingSettings(value.settings) ||
    !Array.isArray(value.preferences) ||
    !value.preferences.every(isPreferenceRecord)
  ) {
    return false;
  }
  return value.interviewDraft === null || isInterviewDraftPayload(value.interviewDraft);
}

export function isConfirmInterviewResponse(value: unknown): value is ConfirmInterviewResponse {
  if (!isPlainObject(value)) return false;
  return (
    isMatchingSettings(value.settings) &&
    Array.isArray(value.preferences) &&
    value.preferences.every(isPreferenceRecord) &&
    value.interviewDraft === null
  );
}

export interface CategoryRatingRow {
  key: string;
  rating: string;
}

export interface PreferenceDraft {
  pool: ScoringPool;
  label: string;
  criterionKey: string;
  status: PreferenceStatus;
  preferenceValue: string;
  multiplier: string;
  valueType: PreferenceValueType;
  targetValue: string;
  zeroScoreValue: string;
  numericUnit: string;
  categoryRatingRows: CategoryRatingRow[];
  notes: string;
  sortOrder: number;
  source: PreferenceSource;
}

export type PreferenceDraftField =
  | "pool"
  | "label"
  | "criterionKey"
  | "preferenceValue"
  | "multiplier"
  | "valueType"
  | "targetValue"
  | "zeroScoreValue"
  | "numericUnit"
  | "categoryRatings"
  | "notes";

const singleLineControlPattern = /[\u0000-\u001F\u007F]/;
const multiLineControlPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function createDefaultPreferenceDraft(pool: ScoringPool = "day_to_day"): PreferenceDraft {
  return {
    pool,
    label: "",
    criterionKey: "",
    status: "decided",
    preferenceValue: "1",
    multiplier: "1",
    valueType: "qualitative",
    targetValue: "",
    zeroScoreValue: "",
    numericUnit: "",
    categoryRatingRows: [
      { key: "remote", rating: "1" },
      { key: "hybrid", rating: "0.5" },
      { key: "on_site", rating: "0" },
    ],
    notes: "",
    sortOrder: 0,
    source: "manual",
  };
}

export function preferenceToDraft(pref: PreferenceRecord): PreferenceDraft {
  const rows: CategoryRatingRow[] = pref.categoryRatings
    ? Object.entries(pref.categoryRatings).map(([key, rating]) => ({
        key,
        rating: formatDecimalValue(rating),
      }))
    : [{ key: "option_a", rating: "1" }];

  return {
    pool: pref.pool,
    label: pref.label,
    criterionKey: pref.criterionKey ?? "",
    status: pref.status,
    preferenceValue: pref.preferenceValue === null ? "0" : String(pref.preferenceValue),
    multiplier: formatDecimalValue(pref.multiplier),
    valueType: pref.valueType,
    targetValue: pref.targetValue === null ? "" : formatDecimalValue(pref.targetValue),
    zeroScoreValue: pref.zeroScoreValue === null ? "" : formatDecimalValue(pref.zeroScoreValue),
    numericUnit: pref.numericUnit ?? "",
    categoryRatingRows: rows,
    notes: pref.notes ?? "",
    sortOrder: pref.sortOrder,
    source: pref.source,
  };
}

export function formatPreferenceScaleLabel(
  status: PreferenceStatus,
  value: PreferenceScaleValue | null,
): string {
  if (status === "unsure") {
    return "I'm not sure yet";
  }
  const found = PREFERENCE_SCALE_OPTIONS.find((opt) => opt.value === value);
  return found ? `${found.label} (${formatDecimalValue(found.value)})` : "Unknown";
}

export function validatePreferenceDraft(
  draft: PreferenceDraft,
):
  | { ok: true; value: PreferenceInput }
  | { ok: false; error: string; fieldErrors: Partial<Record<PreferenceDraftField, string>> } {
  const fieldErrors: Partial<Record<PreferenceDraftField, string>> = {};

  if (!isOneOf(draft.pool, SCORING_POOLS)) {
    fieldErrors.pool = "Select one of the six scoring pools.";
  }

  const trimmedLabel = draft.label.trim();
  if (trimmedLabel === "") {
    fieldErrors.label = "Label is required.";
  } else if (singleLineControlPattern.test(draft.label)) {
    fieldErrors.label = "Label cannot contain control characters or newlines.";
  } else if (trimmedLabel.length > 160) {
    fieldErrors.label = "Label must be at most 160 characters.";
  }

  const trimmedKey = draft.criterionKey.trim();
  let criterionKey: string | null = null;
  if (trimmedKey !== "") {
    if (!criterionKeyPattern.test(trimmedKey)) {
      fieldErrors.criterionKey = "Key must start with a lowercase letter and use only a-z, 0-9, or _.";
    } else {
      criterionKey = trimmedKey;
    }
  }

  let preferenceValue: PreferenceScaleValue | null = null;
  if (draft.status === "decided") {
    const parsedVal = Number(draft.preferenceValue);
    if (
      draft.preferenceValue.trim() === "" ||
      !Number.isFinite(parsedVal) ||
      !PREFERENCE_VALUES.includes(parsedVal as PreferenceScaleValue)
    ) {
      fieldErrors.preferenceValue = "Select a preference level (-1.0 to 1.0).";
    } else {
      preferenceValue = parsedVal as PreferenceScaleValue;
    }
  }

  const multResult = parseDecimalInput(draft.multiplier, {
    min: 0,
    max: 1000,
    fieldLabel: "Multiplier",
  });
  if (!multResult.ok) {
    fieldErrors.multiplier = multResult.error;
  }

  if (!isOneOf(draft.valueType, VALUE_TYPES)) {
    fieldErrors.valueType = "Select a valid value type.";
  } else if (
    draft.pool !== "core_practical" &&
    draft.pool !== "benefits" &&
    draft.valueType !== "qualitative"
  ) {
    fieldErrors.valueType = "Interests pools only support qualitative preferences.";
  }

  let targetValue: number | null = null;
  let zeroScoreValue: number | null = null;
  let numericUnit: string | null = null;
  let categoryRatings: Record<string, number> | null = null;

  if (draft.valueType === "numeric_range") {
    const rawTarget = draft.targetValue.trim();
    const rawZero = draft.zeroScoreValue.trim();
    const hasTarget = rawTarget !== "";
    const hasZero = rawZero !== "";

    if (hasTarget !== hasZero) {
      if (!hasTarget) fieldErrors.targetValue = "Enter a preferred target or leave both numeric fields blank.";
      if (!hasZero) fieldErrors.zeroScoreValue = "Enter a zero-score cutoff or leave both numeric fields blank.";
    } else if (draft.status === "decided" && preferenceValue !== 0 && !hasTarget) {
      fieldErrors.targetValue = "Active numeric preferences require a preferred target.";
      fieldErrors.zeroScoreValue = "Active numeric preferences require a zero-score cutoff.";
    } else if (hasTarget && hasZero) {
      const parsedTarget = parseDecimalInput(rawTarget, {
        min: 0,
        max: 1_000_000_000,
        fieldLabel: "Preferred target",
      });
      const parsedZero = parseDecimalInput(rawZero, {
        min: 0,
        max: 1_000_000_000,
        fieldLabel: "Zero-score cutoff",
      });
      if (!parsedTarget.ok) fieldErrors.targetValue = parsedTarget.error;
      if (!parsedZero.ok) fieldErrors.zeroScoreValue = parsedZero.error;
      if (parsedTarget.ok && parsedZero.ok) {
        if (parsedTarget.value === parsedZero.value) {
          fieldErrors.zeroScoreValue = "Zero-score cutoff must differ from preferred target.";
        } else {
          targetValue = parsedTarget.value;
          zeroScoreValue = parsedZero.value;
        }
      }
    }

    const trimmedUnit = draft.numericUnit.trim();
    if (trimmedUnit !== "") {
      if (singleLineControlPattern.test(draft.numericUnit)) {
        fieldErrors.numericUnit = "Unit cannot contain control characters.";
      } else if (trimmedUnit.length > 40) {
        fieldErrors.numericUnit = "Unit must be at most 40 characters.";
      } else {
        numericUnit = trimmedUnit;
      }
    }
  } else if (draft.valueType === "categorical") {
    if (draft.categoryRatingRows.length === 0 || draft.categoryRatingRows.length > 32) {
      fieldErrors.categoryRatings = "Add between 1 and 32 option ratings.";
    } else {
      const ratings: Record<string, number> = {};
      for (const row of draft.categoryRatingRows) {
        const key = row.key.trim();
        if (!criterionKeyPattern.test(key)) {
          fieldErrors.categoryRatings =
            `Option key "${row.key}" must start with a lowercase letter and use only a-z, 0-9, or _.`;
          break;
        }
        if (Object.hasOwn(ratings, key)) {
          fieldErrors.categoryRatings = `Duplicate option key "${key}".`;
          break;
        }
        const parsedRating = parseDecimalInput(row.rating, {
          min: 0,
          max: 1,
          fieldLabel: `Rating for "${key}"`,
        });
        if (!parsedRating.ok) {
          fieldErrors.categoryRatings = parsedRating.error;
          break;
        }
        ratings[key] = parsedRating.value;
      }
      if (!fieldErrors.categoryRatings) {
        if (JSON.stringify(ratings).length > 4096) {
          fieldErrors.categoryRatings = "Option ratings exceed maximum size.";
        } else {
          categoryRatings = ratings;
        }
      }
    }
  }

  const trimmedNotes = draft.notes.trim();
  let notes: string | null = null;
  if (trimmedNotes !== "") {
    if (multiLineControlPattern.test(draft.notes)) {
      fieldErrors.notes = "Notes contain disallowed control characters.";
    } else if (trimmedNotes.length > 500) {
      fieldErrors.notes = "Notes must be at most 500 characters.";
    } else {
      notes = trimmedNotes;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error: "Fix the highlighted preference fields before saving.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      pool: draft.pool,
      label: trimmedLabel,
      criterionKey,
      status: draft.status,
      preferenceValue,
      multiplier: multResult.ok ? multResult.value : 1,
      valueType: draft.valueType,
      targetValue,
      zeroScoreValue,
      numericUnit,
      categoryRatings,
      notes,
      sortOrder: Number.isInteger(draft.sortOrder) ? draft.sortOrder : 0,
      source: draft.source,
    },
  };
}

export function formatWeightConflictMessage(conflict: WeightConflict): string {
  const poolLabel = POOL_META[conflict.pool].label;
  const dirLabel = conflict.direction === "positive" ? "positive (to have)" : "negative (to avoid)";
  return (
    `${poolLabel} (${dirLabel}): "${conflict.mildPreference.label}" (multiplier ${formatDecimalValue(conflict.mildPreference.multiplier)}) ` +
    `cannot outweigh strong preference "${conflict.strongPreference.label}" (multiplier ${formatDecimalValue(conflict.strongPreference.multiplier)}). ` +
    `Max allowed multiplier: ${formatDecimalValue(conflict.maxAllowedMultiplier)}.`
  );
}

export function formatWeightConflictsSummary(conflicts: readonly WeightConflict[]): string {
  if (conflicts.length === 0) {
    return "Weight rule conflict.";
  }
  return conflicts.map(formatWeightConflictMessage).join(" ");
}

/**
 * Matches a 409 pool weight conflict's mildPreference to an editable interview suggestion.
 * Checks existingId first, then falls back to (pool, case-insensitive label) for new
 * preferences because PostgreSQL assigns a rolled-back sequence ID during confirm validation.
 */
export function findConflictingSuggestedPreference(
  suggestedPreferences: readonly SuggestedPreferenceItem[],
  conflict: WeightConflict,
): SuggestedPreferenceItem | undefined {
  if (conflict.mildPreference.id !== null) {
    const byId = suggestedPreferences.find((item) => item.existingId === conflict.mildPreference.id);
    if (byId) {
      return byId;
    }
  }
  const normalizedLabel = conflict.mildPreference.label.trim().toLowerCase();
  return suggestedPreferences.find(
    (item) =>
      item.existingId === null &&
      item.input.pool === conflict.pool &&
      item.input.label.trim().toLowerCase() === normalizedLabel,
  );
}

export type InterviewStepId = "interests" | "practical_fit" | "weights" | "skills" | "review";
export type InterviewSectionId = Exclude<InterviewStepId, "review">;
export type InterviewQuestionKind = "intro" | "question" | "review";

export const INTERVIEW_SCOPE_LABELS: Record<InterviewScope, string> = {
  full: "Full setup interview",
  interests: "Interests",
  practical_fit: "Practical fit",
  weights: "Weights & thresholds",
  skills: "Skills weights",
};

export interface InterviewSectionIntroMeta {
  section: InterviewSectionId;
  title: string;
  eyebrow: string;
  configures: string;
  affectsMatching: string;
  topics: readonly string[];
}

export const INTERVIEW_SECTION_INTROS: Record<InterviewSectionId, InterviewSectionIntroMeta> = {
  interests: {
    section: "interests",
    title: "Interests",
    eyebrow: "Preferences",
    configures:
      "What excites you or drains you across daily engineering tasks, role growth, team culture, and product domains.",
    affectsMatching:
      "Each answered question saves a preference into its scoring pool and shapes your Interests score. Skipped items stay out of scoring.",
    topics: ["Day-to-day work", "Role & growth", "Company & team", "Industry"],
  },
  practical_fit: {
    section: "practical_fit",
    title: "Practical fit",
    eyebrow: "Preferences",
    configures:
      "Your real-world job terms: base salary range, remote/hybrid setup, commute, working languages, contract type, seniority, travel, and perks.",
    affectsMatching:
      "Saves your core practical and benefits criteria. Numeric targets like salary and commute score smoothly from 1.0 at target down to 0.0 at your cutoff.",
    topics: ["Salary & commute", "Remote / hybrid", "Languages & contract", "Perks & benefits"],
  },
  weights: {
    section: "weights",
    title: "Weights & thresholds",
    eyebrow: "Scoring rules",
    configures:
      "Passing minimums for Skills, Interests, and Practical fit, essential-vs-bonus skill balance, partial skill credit, interest dimension weights, and benefits mode.",
    affectsMatching:
      "Sets the score bar a posting must clear to qualify automatically and controls how strongly each dimension pulls the final score.",
    topics: ["Category minimums", "Essential vs. bonus ratio", "Dimension weights", "Benefits mode"],
  },
  skills: {
    section: "skills",
    title: "Skills weights & threshold",
    eyebrow: "Scoring rules",
    configures:
      "Your Skills passing threshold, essential-to-bonus skill weight ratio, and partial credit for transferable skills.",
    affectsMatching:
      "Controls how strictly employer skill requirements are scored against your confirmed Career profile facts.",
    topics: ["Skills minimum", "Essential vs. bonus ratio", "Partial skill credit"],
  },
};

export type WeightHelpKey =
  | "skillsMinimum"
  | "interestsMinimum"
  | "practicalFitMinimum"
  | "essentialBonusRatio"
  | "essentialSkillWeight"
  | "bonusSkillWeight"
  | "skillFullCredit"
  | "skillPartialCredit"
  | "skillGapCredit"
  | "interestDayToDayWeight"
  | "interestRoleWeight"
  | "interestCompanyAndTeamWeight"
  | "interestIndustryWeight"
  | "interestClearFitRating"
  | "interestPartialFitRating"
  | "interestMismatchRating"
  | "benefitsMode"
  | "benefitsMaxBonus"
  | "practicalCoreWeight"
  | "practicalBenefitsWeight";

export interface WeightHelpContent {
  label: string;
  summary: string;
  details: string;
  example: string;
}

export const WEIGHT_HELP: Record<WeightHelpKey, WeightHelpContent> = {
  skillsMinimum: {
    label: "Skills minimum",
    summary: "Minimum skills score (0.0–1.0) required to qualify automatically.",
    details:
      "Postings scoring below this cutoff on Skills move to Needs review when other categories pass, or Below minimums when multiple categories fall short.",
    example:
      "At 0.70, a 0.75 skills score passes automatically; raising the minimum to 0.80 moves that same 0.75 role to Needs review.",
  },
  interestsMinimum: {
    label: "Interests minimum",
    summary: "Minimum interests score (0.0–1.0) required to qualify automatically.",
    details:
      "Compared against the weighted average of your active interest dimensions. Skipped automatically if no interest dimension is active.",
    example:
      "Use 0.50 (Open to a stretch) to explore broader roles, or 0.85 (Close match) to qualify only your favorite work.",
  },
  practicalFitMinimum: {
    label: "Practical fit minimum",
    summary: "Minimum practical fit score (0.0–1.0) required to qualify automatically.",
    details:
      "Applies to your active core practical terms (salary, work arrangement, commute, languages, contract, seniority, travel) plus benefits.",
    example:
      "At 0.70, strong salary and remote fit can offset a minor travel mismatch; at 0.85, nearly all practical targets must align.",
  },
  essentialBonusRatio: {
    label: "Essential vs. bonus ratio",
    summary: "Sets how many times more an essential skill counts than a bonus skill.",
    details:
      "Scales Essential skill weight relative to Bonus skill weight. Higher ratios concentrate your skills score on must-have requirements.",
    example:
      "At 2.0 : 1, meeting 1 essential and missing 1 bonus gives 2 / 3 = 0.67. Raising to 3.0 : 1 lifts that same posting to 3 / 4 = 0.75.",
  },
  essentialSkillWeight: {
    label: "Essential skill weight",
    summary: "Points each required (must-have) skill contributes to the skills score.",
    details:
      "Each essential requirement in a posting adds this weight to the denominator; earned points depend on full, partial, or gap credit.",
    example:
      "With essential at 2.0 and bonus at 1.0, meeting 2 of 2 essentials and missing 1 bonus earns 4.0 / 5.0 = 0.80.",
  },
  bonusSkillWeight: {
    label: "Bonus skill weight",
    summary: "Points each optional (nice-to-have) skill contributes to the skills score.",
    details:
      "Controls how much listed bonus skills lift or lower your skills score. Set to 0 to score only essential requirements.",
    example:
      "Lowering bonus weight from 1.0 to 0.5 means missing a bonus tool barely affects a role where you meet every essential skill.",
  },
  skillFullCredit: {
    label: "Full match credit",
    summary: "Share of a skill's weight earned when confirmed facts fully meet it.",
    details:
      "Multiplied by a skill's weight when your approved profile clearly demonstrates the requirement. Usually kept at 1.0 (100%).",
    example:
      "For a 2.0-weight essential skill, a 1.0 full credit awards the full 2.0 points.",
  },
  skillPartialCredit: {
    label: "Partial match credit",
    summary: "Share of a skill's weight earned for adjacent or partial experience.",
    details:
      "Rewards transferable or shorter experience instead of counting it as a full gap. Must stay between full credit and clear gap credit.",
    example:
      "At 0.50, partial match on a 2.0 essential skill earns 1.0 point; at 0.70 (generous), it earns 1.4 points.",
  },
  skillGapCredit: {
    label: "Clear gap credit",
    summary: "Share of a skill's weight earned when you have no confirmed experience.",
    details:
      "Normally 0.0 so unconfirmed requirements earn zero points. Raising it slightly softens the penalty for unfamiliar skills.",
    example:
      "At 0.0, missing an essential requirement earns 0 out of 2.0 possible points.",
  },
  interestDayToDayWeight: {
    label: "Day-to-day weight",
    summary: "How strongly daily tasks, workflows, and tools pull the Interests score.",
    details:
      "Multiplies the Day-to-day work pool in the weighted average of the 4 interest dimensions. Set to 0 to exclude this dimension.",
    example:
      "At 1.5 with the other three dimensions at 1.0, Day-to-day accounts for 1.5 / 4.5 = 33% of your Interests score.",
  },
  interestRoleWeight: {
    label: "Role weight",
    summary: "How strongly target role, scope, and career growth pull the Interests score.",
    details:
      "Weighs role-level preferences (full-stack scope, progression, on-call avoidance) against the other interest pools. Set to 0 to exclude.",
    example:
      "Setting Role to 1.5 and Industry to 0.5 makes role growth count 3× as much as the company's sector.",
  },
  interestCompanyAndTeamWeight: {
    label: "Company & team weight",
    summary: "How strongly mentorship, code reviews, and team setup pull Interests.",
    details:
      "Controls how much onboarding, peer reviews, solo-dev avoidance, and product-vs-consultancy preferences affect Interests. Set 0 to exclude.",
    example:
      "Raising Company & team to 1.5 pushes teams with structured mentorship and code reviews higher in your matches.",
  },
  interestIndustryWeight: {
    label: "Industry weight",
    summary: "How strongly the product domain and sector pull the Interests score.",
    details:
      "Controls how much sector preferences (e.g., healthcare, devtools, avoided industries) affect Interests. Set 0 if sector does not matter.",
    example:
      "Lowering Industry to 0.5 lets great engineering teams still qualify even when the business domain is unfamiliar.",
  },
  interestClearFitRating: {
    label: "Clear fit rating",
    summary: "Base score (0.0–1.0) when a posting clearly aligns with an interest.",
    details:
      "Assigned to a qualitative interest criterion when posting evidence strongly supports your preferred direction. Default is 1.0.",
    example:
      "If you strongly prefer peer code reviews and the posting highlights PR reviews, that criterion receives 1.0.",
  },
  interestPartialFitRating: {
    label: "Partial fit rating",
    summary: "Base score (0.0–1.0) when a posting only partly matches an interest.",
    details:
      "Used when posting details mix preferred and non-preferred elements for a criterion. Default is 0.5.",
    example:
      "A role splitting time evenly between new features and legacy upkeep scores 0.50 on a greenfield preference.",
  },
  interestMismatchRating: {
    label: "Clear mismatch rating",
    summary: "Base score (0.0–1.0) when a posting conflicts with an interest.",
    details:
      "Used when posting evidence contradicts a preferred criterion or includes an avoided one. Default is 0.0.",
    example:
      "If you prefer to avoid on-call duty and the role requires weekend incident rotation, that criterion receives 0.0.",
  },
  benefitsMode: {
    label: "Benefits mode",
    summary: "Choose whether perks add an optional bonus or share core practical weight.",
    details:
      "Capped bonus only adds upside when perks are mentioned (unmentioned perks never trigger Needs review). Weighted mode blends benefits directly with core practical terms.",
    example:
      "In Capped bonus (max 0.10), a 0.70 core score with great perks becomes 0.80; if no perks are listed, it stays 0.70.",
  },
  benefitsMaxBonus: {
    label: "Benefits max bonus",
    summary: "Maximum boost (0.0–0.5) perks can add on top of core practical fit.",
    details:
      "Used in Capped bonus mode: practical = min(1.0, core + benefits_score × max_bonus). Higher caps let strong perks lift borderline roles.",
    example:
      "With max bonus 0.10 and a 0.80 benefits score, perks add +0.08 to your core practical score (capped at 1.0).",
  },
  practicalCoreWeight: {
    label: "Core practical weight",
    summary: "Weight of salary, remote/hybrid, commute, and contract in Weighted mode.",
    details:
      "Used only when Benefits mode is Weighted. Balances core practical criteria against Benefits weight in the weighted average.",
    example:
      "At Core 1.0 and Benefits 0.25, core practical criteria carry 80% of Practical fit and perks carry 20%.",
  },
  practicalBenefitsWeight: {
    label: "Benefits weight",
    summary: "Weight of employment perks relative to core criteria in Weighted mode.",
    details:
      "Used only when Benefits mode is Weighted. Set to 0 to keep perks out of Practical fit even in weighted mode.",
    example:
      "Raising Benefits weight from 0.25 to 0.50 (with Core 1.0) raises perks from 20% to 33% of Practical fit.",
  },
};

export interface EnterKeyAdvanceCheck {
  key: string;
  repeat: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  disabled: boolean;
  isReview: boolean;
  targetTagName: string | null;
  targetRole: string | null;
  targetInputType: string | null;
  isOpenSelect: boolean;
  isContentEditable: boolean;
  insideActionElement: boolean;
  insideInterviewOrBody: boolean;
}

/** Returns true when pressing Enter during the guided interview should advance to the next step. */
export function shouldAdvanceInterviewOnEnter(check: EnterKeyAdvanceCheck): boolean {
  if (
    check.key !== "Enter" ||
    check.repeat ||
    check.shiftKey ||
    check.ctrlKey ||
    check.altKey ||
    check.metaKey ||
    check.isComposing ||
    check.defaultPrevented ||
    check.disabled ||
    check.isReview ||
    !check.insideInterviewOrBody ||
    check.isContentEditable ||
    check.insideActionElement
  ) {
    return false;
  }

  const tag = check.targetTagName?.toUpperCase() ?? "";
  if (tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") {
    return false;
  }
  if (tag === "SELECT" && check.isOpenSelect) {
    return false;
  }

  const role = check.targetRole?.toLowerCase() ?? "";
  if (role === "button" || role === "link" || role === "listbox" || role === "combobox" || role === "option") {
    return false;
  }

  if (tag === "INPUT") {
    const inputType = check.targetInputType?.toLowerCase() ?? "text";
    if (inputType === "button" || inputType === "submit" || inputType === "reset" || inputType === "checkbox") {
      return false;
    }
  }

  return true;
}
export type InterviewScaleAnswer = "unanswered" | "unsure" | "1" | "0.5" | "0" | "-0.5" | "-1";
export type InterviewPresetAnswer = FitPresetKey | "unsure";
export type DimensionImportance = "high" | "medium" | "low" | "skip";
export type SkillsStrictnessFollowup = "balanced" | "must_haves" | "flexible";
export type SkillsPartialFollowup = "half" | "generous" | "strict";
export type WorkArrangementChoice = "unanswered" | "remote_first" | "hybrid_flexible" | "onsite_preferred" | "unsure";
export type ContractChoice = "unanswered" | "permanent" | "either" | "unsure";
export type SeniorityChoice = "unanswered" | "junior_entry" | "mid_level" | "any" | "unsure";

export interface InterviewQuestionDefinition {
  key: string;
  pool: ScoringPool;
  label: string;
  criterionKey: string | null;
  prompt: string;
  examples: string;
  unsureFollowup: string;
}

export const INTERVIEW_INTEREST_QUESTIONS: readonly InterviewQuestionDefinition[] = [
  {
    key: "ui_pages",
    pool: "day_to_day",
    label: "Building user interfaces and web pages",
    criterionKey: null,
    prompt: "How do you feel about building interactive user interfaces, forms, and layouts?",
    examples: "Examples: crafting React components, styling responsive layouts, wiring form validation, and improving accessibility.",
    unsureFollowup: "Think about whether seeing immediate visual changes on screen energizes you, or if you'd rather focus on behind-the-scenes logic.",
  },
  {
    key: "backend_apis",
    pool: "day_to_day",
    label: "Writing back-end APIs and request-handling logic",
    criterionKey: null,
    prompt: "How do you feel about designing API endpoints, business rules, and database queries?",
    examples: "Examples: validating incoming requests, writing PostgreSQL queries, handling authentication, and structuring server services.",
    unsureFollowup: "Most entry-level back-end tasks start with well-scoped endpoints and data validation rather than complex distributed systems.",
  },
  {
    key: "debugging_investigations",
    pool: "day_to_day",
    label: "Investigating bugs and troubleshooting issues",
    criterionKey: null,
    prompt: "How much do you enjoy tracking down bugs, reading logs, and isolating root causes?",
    examples: "Examples: reproducing a failing test case, tracing why an API call returns the wrong status, and writing a regression test.",
    unsureFollowup: "Troubleshooting is part of every developer job, though some support-heavy roles spend half their week on bug triage.",
  },
  {
    key: "automated_tests",
    pool: "day_to_day",
    label: "Writing automated tests and CI checks",
    criterionKey: null,
    prompt: "How important is a culture of automated testing and continuous integration?",
    examples: "Examples: writing unit and integration tests alongside features and running automated checks before merging.",
    unsureFollowup: "Teams with automated test suites make it safer for newer developers to ship changes without breaking production.",
  },
  {
    key: "legacy_maintenance",
    pool: "day_to_day",
    label: "Maintaining older codebases with limited documentation",
    criterionKey: null,
    prompt: "How do you feel about working mainly in older codebases with sparse documentation?",
    examples: "Examples: patching legacy modules without tests, deciphering undocumented scripts, or keeping older systems running.",
    unsureFollowup: "You can mark 'Prefer to avoid' if you want at least some modern tooling or documentation, or 'No preference' if you're adaptable.",
  },
  {
    key: "fullstack_scope",
    pool: "role",
    label: "Full-stack feature ownership",
    criterionKey: null,
    prompt: "Do you want to work across both front-end UI and back-end server logic?",
    examples: "Examples: owning a small feature from database table and API route all the way to the browser form.",
    unsureFollowup: "Full-stack roles let you explore both sides early in your career before specializing later.",
  },
  {
    key: "growth_path",
    pool: "role",
    label: "Clear learning and career progression path",
    criterionKey: null,
    prompt: "How important is structured skill growth, feedback, and a clear path from junior to mid-level?",
    examples: "Examples: regular 1-on-1 feedback, learning goals, and gradually taking on larger technical decisions.",
    unsureFollowup: "Even in small companies, ask whether someone tracks your growth or if everyone works purely independently.",
  },
  {
    key: "customer_oncall",
    pool: "role",
    label: "Frequent customer support or on-call rotation",
    criterionKey: null,
    prompt: "How do you feel about roles that mix software development with customer support or on-call shifts?",
    examples: "Examples: answering live customer tickets, rotating weekend incident duty, or running client workshops.",
    unsureFollowup: "If on-call pressure or frequent context-switching sounds draining, choose 'Prefer to avoid'.",
  },
  {
    key: "mentorship",
    pool: "company_and_team",
    label: "Structured onboarding and active mentorship",
    criterionKey: null,
    prompt: "How important are structured onboarding and regular mentorship from experienced developers?",
    examples: "Examples: a guided first-month plan, pair programming, and an assigned mentor to answer architecture questions.",
    unsureFollowup: "For a first software developer role, active mentorship often speeds up confidence and avoids getting stuck alone.",
  },
  {
    key: "code_reviews",
    pool: "company_and_team",
    label: "Regular peer code reviews",
    criterionKey: null,
    prompt: "How much do you value regular, constructive pull request reviews from teammates?",
    examples: "Examples: getting feedback on readability, edge cases, and naming before code merges to main.",
    unsureFollowup: "Code reviews are one of the fastest ways to learn team conventions and catch subtle bugs early.",
  },
  {
    key: "sole_dev",
    pool: "company_and_team",
    label: "Being the only developer on a team",
    criterionKey: null,
    prompt: "How would you feel about being the sole developer on a team or company?",
    examples: "Examples: building and maintaining an internal tool alone without another software engineer to review your work.",
    unsureFollowup: "Working as the sole developer offers high autonomy, while multi-developer teams provide peer support and shared learning.",
  },
  {
    key: "product_vs_consultancy",
    pool: "company_and_team",
    label: "Product company building its own software",
    criterionKey: null,
    prompt: "Do you prefer a product company (long-term ownership of one product) over client-project consulting?",
    examples: "Examples: iterating on one SaaS product for years vs. switching between short client projects at a consultancy.",
    unsureFollowup: "Product companies let you deepen domain knowledge; consultancies expose you to varied tech stacks.",
  },
  {
    key: "impact_domains",
    pool: "industry",
    label: "Healthcare, climate, education, or public-service impact",
    criterionKey: null,
    prompt: "Are you drawn to mission-driven sectors like healthcare, climate/energy, education, or public services?",
    examples: "Examples: patient portals, grid optimization software, learning platforms, or civic digital services.",
    unsureFollowup: "Choose 'No preference' if the engineering team and daily work matter much more to you than the sector.",
  },
  {
    key: "devtools_saas",
    pool: "industry",
    label: "Developer tools, infrastructure, or B2B software",
    criterionKey: null,
    prompt: "How interested are you in building developer tools, cloud infrastructure, or B2B SaaS products?",
    examples: "Examples: CI/CD tools, analytics dashboards, API platforms, or workflow automation.",
    unsureFollowup: "B2B SaaS and tooling teams often emphasize clean APIs, reliability, and automated testing.",
  },
  {
    key: "avoid_industries",
    pool: "industry",
    label: "Gambling, defense, or aggressive ad-tech",
    criterionKey: null,
    prompt: "Would you prefer to avoid industries such as online gambling, defense/weapons, or invasive ad-tech?",
    examples: "Examples: betting platforms, military contracting, or high-frequency ad tracking.",
    unsureFollowup: "Picking 'Prefer to avoid' or 'Strongly prefer to avoid' reduces the score of matching postings without hiding them completely.",
  },
] as const;

export const INTERVIEW_BENEFIT_QUESTIONS: readonly InterviewQuestionDefinition[] = [
  {
    key: "benefit_lunch",
    pool: "benefits",
    label: "Lunch or meal benefit",
    criterionKey: null,
    prompt: "Lunch voucher or subsidized workplace meals",
    examples: "Examples: Edenred/Epassi lunch benefit or subsidized office dining.",
    unsureFollowup: "Often worth a small monthly net gain if you work near restaurants or on-site.",
  },
  {
    key: "benefit_wellness",
    pool: "benefits",
    label: "Sports, culture, or wellness allowance",
    criterionKey: null,
    prompt: "Annual sports, gym, or culture benefit",
    examples: "Examples: €200–€400/year wellness budget or gym membership.",
    unsureFollowup: "Leave as 'No preference' if you only care about base pay.",
  },
  {
    key: "benefit_learning",
    pool: "benefits",
    label: "Dedicated learning budget and study time",
    criterionKey: null,
    prompt: "Conference, course, or certification budget + paid learning hours",
    examples: "Examples: €1,000/year training budget or 4 hours/month for courses.",
    unsureFollowup: "Especially helpful early in a developer career for picking up cloud or framework skills.",
  },
  {
    key: "benefit_healthcare",
    pool: "benefits",
    label: "Extended occupational healthcare",
    criterionKey: null,
    prompt: "Extended private healthcare or dental coverage beyond statutory minimums",
    examples: "Examples: comprehensive private medical coverage and dental care.",
    unsureFollowup: "Mark 'Nice to have' if you value extra medical coverage.",
  },
] as const;

export interface InterviewAnswers {
  skillsPreset: InterviewPresetAnswer;
  skillsFollowupStrictness: SkillsStrictnessFollowup;
  skillsFollowupPartial: SkillsPartialFollowup;
  skillsRatio: number;

  interestsPreset: InterviewPresetAnswer;
  interestsFollowupOpenness: "broad" | "balanced" | "focused";
  dimensionDayToDay: DimensionImportance;
  dimensionRole: DimensionImportance;
  dimensionCompany: DimensionImportance;
  dimensionIndustry: DimensionImportance;

  practicalPreset: InterviewPresetAnswer;
  practicalFollowupOpenness: "flexible" | "balanced" | "strict";
  salaryScale: InterviewScaleAnswer;
  salaryTarget: string;
  salaryZero: string;
  salaryUnit: string;
  workArrangementScale: InterviewScaleAnswer;
  workArrangementChoice: WorkArrangementChoice;
  unclearHybridOfficePolicy: HybridOfficePolicy;
  commuteScale: InterviewScaleAnswer;
  commuteTarget: string;
  commuteZero: string;
  languagesScale: InterviewScaleAnswer;
  languagesNotes: string;
  contractScale: InterviewScaleAnswer;
  contractChoice: ContractChoice;
  seniorityScale: InterviewScaleAnswer;
  seniorityChoice: SeniorityChoice;
  travelScale: InterviewScaleAnswer;
  benefitsMode: BenefitsMode;
  benefitsMaxBonus: string;
  practicalCoreWeight: string;
  practicalBenefitsWeight: string;

  scaleResponses: Record<string, InterviewScaleAnswer>;
}

export interface SuggestedPreferenceItem {
  key: string;
  existingId: number | null;
  reason: string;
  input: PreferenceInput;
}

export interface InterviewSuggestionsResult {
  suggestedSettings: Partial<MatchingSettingsInput>;
  explanations: Partial<Record<MatchingSettingsEditableField, string>>;
  suggestedPreferences: SuggestedPreferenceItem[];
}

export interface SettingsDiffRow {
  field: MatchingSettingsEditableField;
  label: string;
  currentValue: number | string;
  suggestedValue: number | string;
  currentDisplay: string;
  suggestedDisplay: string;
  changed: boolean;
  explanation: string;
}

export interface PreferenceDiffRow {
  key: string;
  pool: ScoringPool;
  label: string;
  existingId: number | null;
  changeType: "new" | "update" | "unchanged";
  currentSummary: string;
  suggestedSummary: string;
  reason: string;
  item: SuggestedPreferenceItem;
}

export function getStepsForScope(scope: InterviewScope): InterviewStepId[] {
  if (scope === "skills") return ["skills", "review"];
  if (scope === "interests") return ["interests", "review"];
  if (scope === "practical_fit") return ["practical_fit", "review"];
  if (scope === "weights") return ["weights", "review"];
  return ["interests", "practical_fit", "weights", "review"];
}

export interface InterviewQuestionDescriptor {
  id: string;
  section: InterviewStepId;
  kind: InterviewQuestionKind;
  title: string;
  subtitle?: string;
}

/** Builds the dynamic flat 1-question-at-a-time sequence for the active interview scope and answers. */
export function getInterviewQuestions(
  scope: InterviewScope,
  answers: InterviewAnswers,
): InterviewQuestionDescriptor[] {
  const questions: InterviewQuestionDescriptor[] = [];
  const steps = getStepsForScope(scope);

  if (steps.includes("interests")) {
    questions.push({
      id: "intro:interests",
      section: "interests",
      kind: "intro",
      title: INTERVIEW_SECTION_INTROS.interests.title,
      subtitle: INTERVIEW_SECTION_INTROS.interests.eyebrow,
    });
    for (const q of INTERVIEW_INTEREST_QUESTIONS) {
      questions.push({
        id: `interest_q:${q.key}`,
        section: "interests",
        kind: "question",
        title: q.prompt,
        subtitle: POOL_META[q.pool].label,
      });
    }
  }

  if (steps.includes("practical_fit")) {
    questions.push({
      id: "intro:practical_fit",
      section: "practical_fit",
      kind: "intro",
      title: INTERVIEW_SECTION_INTROS.practical_fit.title,
      subtitle: INTERVIEW_SECTION_INTROS.practical_fit.eyebrow,
    });
    questions.push({
      id: "practical_salary",
      section: "practical_fit",
      kind: "question",
      title: "Base salary target",
      subtitle: "How important is meeting your target compensation?",
    });
    questions.push({
      id: "practical_work_arrangement",
      section: "practical_fit",
      kind: "question",
      title: "Work arrangement",
      subtitle: "Choose your preference for remote, hybrid, or on-site work.",
    });
    questions.push({
      id: "practical_commute",
      section: "practical_fit",
      kind: "question",
      title: "Location & commute time",
      subtitle: "How important is keeping your commute short?",
    });
    questions.push({
      id: "practical_languages",
      section: "practical_fit",
      kind: "question",
      title: "Working languages",
      subtitle: "How important is matching your preferred team language(s)?",
    });
    questions.push({
      id: "practical_contract",
      section: "practical_fit",
      kind: "question",
      title: "Contract type",
      subtitle: "Permanent role preference vs. open to fixed-term contracts.",
    });
    questions.push({
      id: "practical_seniority",
      section: "practical_fit",
      kind: "question",
      title: "Target seniority",
      subtitle: "Which role seniority levels are you targeting?",
    });
    questions.push({
      id: "practical_travel",
      section: "practical_fit",
      kind: "question",
      title: "Business travel",
      subtitle: "Do you prefer roles with minimal work travel?",
    });
    for (const q of INTERVIEW_BENEFIT_QUESTIONS) {
      questions.push({
        id: `benefit_q:${q.key}`,
        section: "practical_fit",
        kind: "question",
        title: q.prompt,
        subtitle: "Benefits & perks",
      });
    }
  }

  if (steps.includes("weights")) {
    questions.push({
      id: "intro:weights",
      section: "weights",
      kind: "intro",
      title: INTERVIEW_SECTION_INTROS.weights.title,
      subtitle: INTERVIEW_SECTION_INTROS.weights.eyebrow,
    });
    questions.push({
      id: "skills_preset",
      section: "weights",
      kind: "question",
      title: "Skills match threshold",
      subtitle: "How closely should a job's skills match your approved profile to qualify automatically?",
    });
    questions.push({
      id: "skills_tuning",
      section: "weights",
      kind: "question",
      title:
        answers.skillsPreset === "unsure"
          ? "Clarify skills threshold & weights"
          : "Essential vs. bonus skill weights",
      subtitle: "Fine-tune partial credit and how heavily essential requirements weigh compared to bonus skills.",
    });
    questions.push({
      id: "interests_preset",
      section: "weights",
      kind: "question",
      title: "Interests match threshold",
      subtitle: "How closely should a role align with your day-to-day, role, team, and industry interests?",
    });
    if (answers.interestsPreset === "unsure") {
      questions.push({
        id: "interests_unsure_followup",
        section: "weights",
        kind: "question",
        title: "Selectivity for Interests",
        subtitle: "Pick the approach that best matches your current job search.",
      });
    }
    questions.push({
      id: "interests_dimensions",
      section: "weights",
      kind: "question",
      title: "Interests dimension weights",
      subtitle: "Choose how strongly each of the 4 interest dimensions contributes to the Interests score.",
    });
    questions.push({
      id: "practical_preset",
      section: "weights",
      kind: "question",
      title: "Practical fit threshold",
      subtitle: "How closely must pay, location, work arrangement, language, and contract terms match?",
    });
    if (answers.practicalPreset === "unsure") {
      questions.push({
        id: "practical_unsure_followup",
        section: "weights",
        kind: "question",
        title: "Practical flexibility",
        subtitle: "Help us suggest a starting minimum for Practical fit.",
      });
    }
    questions.push({
      id: "practical_benefits_mode",
      section: "weights",
      kind: "question",
      title: "Benefits & perks scoring mode",
      subtitle: "Choose whether perks act as a capped bonus or share weight with core practical criteria.",
    });
  }

  if (steps.includes("skills")) {
    questions.push({
      id: "intro:skills",
      section: "skills",
      kind: "intro",
      title: INTERVIEW_SECTION_INTROS.skills.title,
      subtitle: INTERVIEW_SECTION_INTROS.skills.eyebrow,
    });
    questions.push({
      id: "skills_preset",
      section: "skills",
      kind: "question",
      title: "Skills match threshold",
      subtitle: "How closely should a job's skills match your approved profile to qualify automatically?",
    });
    questions.push({
      id: "skills_tuning",
      section: "skills",
      kind: "question",
      title:
        answers.skillsPreset === "unsure"
          ? "Clarify skills threshold & weights"
          : "Essential vs. bonus skill weights",
      subtitle: "Fine-tune partial credit and how heavily essential requirements weigh compared to bonus skills.",
    });
  }

  questions.push({
    id: "review",
    section: "review",
    kind: "review",
    title: "Review & confirm suggestions",
    subtitle: "Compare every suggested change against your current saved settings before applying.",
  });

  return questions;
}

/** Resolves a saved question ID against the active sequence, falling back to the first question of currentStep. */
export function resolveInterviewQuestionId(
  scope: InterviewScope,
  currentStep: InterviewStepId,
  answers: InterviewAnswers,
  rawQuestionId: unknown,
): string {
  const questions = getInterviewQuestions(scope, answers);
  if (typeof rawQuestionId === "string" && rawQuestionId.trim() !== "") {
    const match = questions.find((q) => q.id === rawQuestionId.trim());
    if (match) {
      return match.id;
    }
  }
  const firstInStep = questions.find((q) => q.section === currentStep);
  return firstInStep ? firstInStep.id : questions[0].id;
}

export function createInitialInterviewAnswers(_scope: InterviewScope): InterviewAnswers {
  const scaleResponses: Record<string, InterviewScaleAnswer> = {};
  for (const q of [...INTERVIEW_INTEREST_QUESTIONS, ...INTERVIEW_BENEFIT_QUESTIONS]) {
    scaleResponses[q.key] = "unanswered";
  }
  return {
    skillsPreset: "solid",
    skillsFollowupStrictness: "balanced",
    skillsFollowupPartial: "half",
    skillsRatio: 2,

    interestsPreset: "solid",
    interestsFollowupOpenness: "balanced",
    dimensionDayToDay: "medium",
    dimensionRole: "medium",
    dimensionCompany: "medium",
    dimensionIndustry: "medium",

    practicalPreset: "solid",
    practicalFollowupOpenness: "balanced",
    salaryScale: "unanswered",
    salaryTarget: "4200",
    salaryZero: "3000",
    salaryUnit: "EUR/month",
    workArrangementScale: "unanswered",
    workArrangementChoice: "unanswered",
    unclearHybridOfficePolicy: "needs_review",
    commuteScale: "unanswered",
    commuteTarget: "25",
    commuteZero: "75",
    languagesScale: "unanswered",
    languagesNotes: "English or Finnish",
    contractScale: "unanswered",
    contractChoice: "unanswered",
    seniorityScale: "unanswered",
    seniorityChoice: "unanswered",
    travelScale: "unanswered",
    benefitsMode: "capped_bonus",
    benefitsMaxBonus: "0.1",
    practicalCoreWeight: "1",
    practicalBenefitsWeight: "0.25",

    scaleResponses,
  };
}

function resolveMinimumFromPreset(
  preset: InterviewPresetAnswer,
  followup: "flexible" | "balanced" | "strict",
): { minimum: number; explanation: string } {
  if (preset !== "unsure") {
    const presetMeta = FIT_PRESETS.find((p) => p.key === preset);
    const val = fitPresetToMinimum(preset);
    return {
      minimum: val,
      explanation: `Mapped "${presetMeta?.label ?? preset}" preset to ${formatDecimalValue(val)}.`,
    };
  }
  if (followup === "flexible") {
    return {
      minimum: 0.55,
      explanation: "Selected unsure with a flexible follow-up preference -> suggested 0.55.",
    };
  }
  if (followup === "strict") {
    return {
      minimum: 0.8,
      explanation: "Selected unsure with a stricter follow-up preference -> suggested 0.8.",
    };
  }
  return {
    minimum: 0.7,
    explanation: "Selected unsure with a balanced follow-up preference -> suggested baseline 0.7.",
  };
}

function importanceToWeight(importance: DimensionImportance): number {
  if (importance === "high") return 1.5;
  if (importance === "low") return 0.5;
  if (importance === "skip") return 0;
  return 1;
}

function findExistingPreference(
  currentPreferences: readonly PreferenceRecord[],
  pool: ScoringPool,
  label: string,
  criterionKey: string | null,
): PreferenceRecord | undefined {
  if (criterionKey) {
    const byKey = currentPreferences.find((p) => p.criterionKey === criterionKey);
    if (byKey) return byKey;
  }
  const normalized = label.trim().toLowerCase();
  return currentPreferences.find(
    (p) => p.pool === pool && p.label.trim().toLowerCase() === normalized,
  );
}

function parseScaleAnswer(
  answer: InterviewScaleAnswer,
): { status: PreferenceStatus; preferenceValue: PreferenceScaleValue | null } | null {
  if (answer === "unanswered") return null;
  if (answer === "unsure") return { status: "unsure", preferenceValue: null };
  const num = Number(answer);
  if (!PREFERENCE_VALUES.includes(num as PreferenceScaleValue)) return null;
  return { status: "decided", preferenceValue: num as PreferenceScaleValue };
}

function resolveNumericRangeBounds(
  rawTarget: string,
  rawZero: string,
  targetLabel: string,
  zeroLabel: string,
  existing: PreferenceRecord | undefined,
): { targetValue: number | null; zeroScoreValue: number | null } {
  const targetParsed = parseDecimalInput(rawTarget, {
    min: 0,
    max: 1_000_000_000,
    fieldLabel: targetLabel,
  });
  const zeroParsed = parseDecimalInput(rawZero, {
    min: 0,
    max: 1_000_000_000,
    fieldLabel: zeroLabel,
  });
  if (targetParsed.ok && zeroParsed.ok && targetParsed.value !== zeroParsed.value) {
    return { targetValue: targetParsed.value, zeroScoreValue: zeroParsed.value };
  }
  if (
    existing &&
    existing.targetValue !== null &&
    existing.zeroScoreValue !== null &&
    existing.targetValue !== existing.zeroScoreValue
  ) {
    return { targetValue: existing.targetValue, zeroScoreValue: existing.zeroScoreValue };
  }
  return { targetValue: null, zeroScoreValue: null };
}

export function buildInterviewSuggestions(
  answers: InterviewAnswers,
  scope: InterviewScope,
  currentSettings: MatchingSettings,
  currentPreferences: readonly PreferenceRecord[],
): InterviewSuggestionsResult {
  const suggestedSettings: Partial<MatchingSettingsInput> = {};
  const explanations: Partial<Record<MatchingSettingsEditableField, string>> = {};
  const suggestedPreferences: SuggestedPreferenceItem[] = [];

  const includeWeights = scope === "full" || scope === "weights";
  const includeSkillsSettings = includeWeights || scope === "skills";
  const includeInterestsPreferences = scope === "full" || scope === "interests";
  const includePracticalPreferences = scope === "full" || scope === "practical_fit";

  if (includeSkillsSettings) {
    const strictnessMap: Record<SkillsStrictnessFollowup, "flexible" | "balanced" | "strict"> = {
      flexible: "flexible",
      balanced: "balanced",
      must_haves: "strict",
    };
    const minChoice = resolveMinimumFromPreset(
      answers.skillsPreset,
      strictnessMap[answers.skillsFollowupStrictness],
    );
    suggestedSettings.skillsMinimum = minChoice.minimum;
    explanations.skillsMinimum = minChoice.explanation;

    const ratioApplied = applyEssentialBonusRatio(answers.skillsRatio, 1);
    suggestedSettings.essentialSkillWeight = ratioApplied.essentialSkillWeight;
    suggestedSettings.bonusSkillWeight = ratioApplied.bonusSkillWeight;
    explanations.essentialSkillWeight = `Essential-to-bonus ratio ${formatDecimalValue(answers.skillsRatio)}:1.`;

    const partialCredit =
      answers.skillsFollowupPartial === "generous"
        ? 0.7
        : answers.skillsFollowupPartial === "strict"
          ? 0.25
          : 0.5;
    suggestedSettings.skillPartialCredit = partialCredit;
    explanations.skillPartialCredit =
      answers.skillsFollowupPartial === "generous"
        ? "Generous partial credit (0.7) for adjacent or transferable skills."
        : answers.skillsFollowupPartial === "strict"
          ? "Conservative partial credit (0.25) when experience is only partial."
          : "Standard half credit (0.5) for partially matched skills.";
  }

  if (includeWeights) {
    const interestsOpennessMap: Record<
      InterviewAnswers["interestsFollowupOpenness"],
      "flexible" | "balanced" | "strict"
    > = {
      broad: "flexible",
      balanced: "balanced",
      focused: "strict",
    };
    const interestsMinChoice = resolveMinimumFromPreset(
      answers.interestsPreset,
      interestsOpennessMap[answers.interestsFollowupOpenness],
    );
    suggestedSettings.interestsMinimum = interestsMinChoice.minimum;
    explanations.interestsMinimum = interestsMinChoice.explanation;

    suggestedSettings.interestDayToDayWeight = importanceToWeight(answers.dimensionDayToDay);
    explanations.interestDayToDayWeight = `Day-to-day importance set to ${answers.dimensionDayToDay}.`;

    suggestedSettings.interestRoleWeight = importanceToWeight(answers.dimensionRole);
    explanations.interestRoleWeight = `Role importance set to ${answers.dimensionRole}.`;

    suggestedSettings.interestCompanyAndTeamWeight = importanceToWeight(answers.dimensionCompany);
    explanations.interestCompanyAndTeamWeight = `Company & team importance set to ${answers.dimensionCompany}.`;

    suggestedSettings.interestIndustryWeight = importanceToWeight(answers.dimensionIndustry);
    explanations.interestIndustryWeight = `Industry importance set to ${answers.dimensionIndustry}.`;

    const practicalOpennessMap: Record<
      InterviewAnswers["practicalFollowupOpenness"],
      "flexible" | "balanced" | "strict"
    > = {
      flexible: "flexible",
      balanced: "balanced",
      strict: "strict",
    };
    const practicalMinChoice = resolveMinimumFromPreset(
      answers.practicalPreset,
      practicalOpennessMap[answers.practicalFollowupOpenness],
    );
    suggestedSettings.practicalFitMinimum = practicalMinChoice.minimum;
    explanations.practicalFitMinimum = practicalMinChoice.explanation;

    suggestedSettings.benefitsMode = answers.benefitsMode;
    explanations.benefitsMode =
      answers.benefitsMode === "capped_bonus"
        ? "Perks add an optional bonus on top of core practical fit."
        : "Perks are weighted directly alongside core practical criteria.";

    const parsedBonus = parseDecimalInput(answers.benefitsMaxBonus, {
      min: 0,
      max: 0.5,
      fieldLabel: "Benefits max bonus",
    });
    suggestedSettings.benefitsMaxBonus = parsedBonus.ok
      ? parsedBonus.value
      : currentSettings.benefitsMaxBonus;
    explanations.benefitsMaxBonus = "Maximum boost perks can add in capped-bonus mode.";

    if (answers.benefitsMode === "weighted") {
      const parsedCore = parseDecimalInput(answers.practicalCoreWeight, {
        min: 0,
        max: 1000,
        fieldLabel: "Core practical weight",
      });
      const parsedBenefits = parseDecimalInput(answers.practicalBenefitsWeight, {
        min: 0,
        max: 1000,
        fieldLabel: "Benefits sub-dimension weight",
      });
      suggestedSettings.practicalCoreWeight = parsedCore.ok
        ? parsedCore.value
        : currentSettings.practicalCoreWeight;
      explanations.practicalCoreWeight =
        "Weight of core practical criteria (salary, remote, commute, contract) in weighted mode.";
      suggestedSettings.practicalBenefitsWeight = parsedBenefits.ok
        ? parsedBenefits.value
        : currentSettings.practicalBenefitsWeight;
      explanations.practicalBenefitsWeight =
        "Weight of employment benefits relative to core practical criteria in weighted mode.";
    }
  }

  if (includeInterestsPreferences) {
    for (const q of INTERVIEW_INTEREST_QUESTIONS) {
      const parsed = parseScaleAnswer(answers.scaleResponses[q.key] ?? "unanswered");
      if (!parsed) continue;
      const existing = findExistingPreference(currentPreferences, q.pool, q.label, q.criterionKey);
      suggestedPreferences.push({
        key: q.key,
        existingId: existing ? existing.id : null,
        reason: `From Interests question "${q.label}".`,
        input: {
          pool: q.pool,
          label: q.label,
          criterionKey: q.criterionKey,
          status: parsed.status,
          preferenceValue: parsed.preferenceValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "qualitative",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: null,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 0,
          source: "interview",
        },
      });
    }
  }

  if (includePracticalPreferences) {
    if (answers.workArrangementChoice === "onsite_preferred") {
      suggestedSettings.unclearHybridOfficePolicy = answers.unclearHybridOfficePolicy;
      explanations.unclearHybridOfficePolicy =
        answers.unclearHybridOfficePolicy === "needs_review"
          ? "Flag unclear hybrid postings for review to verify daily office access."
          : "Assume daily office access on unclear hybrid postings.";
    }

    // 1. Salary
    const salaryScale = parseScaleAnswer(answers.salaryScale);
    if (salaryScale) {
      const existing = findExistingPreference(currentPreferences, "core_practical", "Base salary", "salary");
      const bounds = resolveNumericRangeBounds(
        answers.salaryTarget,
        answers.salaryZero,
        "Salary target",
        "Salary floor",
        existing,
      );
      const hasBounds = bounds.targetValue !== null && bounds.zeroScoreValue !== null;
      const effectiveStatus =
        salaryScale.status === "decided" && salaryScale.preferenceValue !== 0 && !hasBounds
          ? "unsure"
          : salaryScale.status;
      const effectiveValue = effectiveStatus === "unsure" ? null : salaryScale.preferenceValue;
      const unitTrimmed = answers.salaryUnit.trim();

      suggestedPreferences.push({
        key: "salary",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit salary question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Base salary",
          criterionKey: "salary",
          status: effectiveStatus,
          preferenceValue: effectiveValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "numeric_range",
          targetValue: bounds.targetValue,
          zeroScoreValue: bounds.zeroScoreValue,
          numericUnit: unitTrimmed !== "" ? unitTrimmed.slice(0, 40) : null,
          categoryRatings: null,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 0,
          source: "interview",
        },
      });
    }

    // 2. Work arrangement
    const workScale = parseScaleAnswer(answers.workArrangementScale);
    if (workScale || (answers.workArrangementChoice !== "unanswered")) {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Work arrangement",
        "work_arrangement",
      );
      const isUnsure =
        workScale?.status === "unsure" || answers.workArrangementChoice === "unsure";
      const resolvedStatus: PreferenceStatus = isUnsure ? "unsure" : "decided";
      const resolvedValue: PreferenceScaleValue | null = isUnsure
        ? null
        : (workScale?.preferenceValue ?? 1);
      const ratings: Record<string, number> =
        answers.workArrangementChoice === "remote_first"
          ? { remote: 1, hybrid: 0.6, on_site: 0.1 }
          : answers.workArrangementChoice === "onsite_preferred"
            ? { remote: 0.2, hybrid: 0.7, on_site: 1 }
            : { remote: 0.9, hybrid: 1, on_site: 0.4 };

      suggestedPreferences.push({
        key: "work_arrangement",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit work arrangement question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Work arrangement",
          criterionKey: "work_arrangement",
          status: resolvedStatus,
          preferenceValue: resolvedValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "categorical",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: ratings,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 1,
          source: "interview",
        },
      });
    }

    // 3. Location & commute
    const commuteScale = parseScaleAnswer(answers.commuteScale);
    if (commuteScale) {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Commute time",
        "location_commute",
      );
      const bounds = resolveNumericRangeBounds(
        answers.commuteTarget,
        answers.commuteZero,
        "Preferred commute",
        "Max commute",
        existing,
      );
      const hasBounds = bounds.targetValue !== null && bounds.zeroScoreValue !== null;
      const effectiveStatus =
        commuteScale.status === "decided" && commuteScale.preferenceValue !== 0 && !hasBounds
          ? "unsure"
          : commuteScale.status;
      const effectiveValue = effectiveStatus === "unsure" ? null : commuteScale.preferenceValue;

      suggestedPreferences.push({
        key: "location_commute",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit commute question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Commute time",
          criterionKey: "location_commute",
          status: effectiveStatus,
          preferenceValue: effectiveValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "numeric_range",
          targetValue: bounds.targetValue,
          zeroScoreValue: bounds.zeroScoreValue,
          numericUnit: "minutes",
          categoryRatings: null,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 2,
          source: "interview",
        },
      });
    }

    // 4. Working languages
    const langScale = parseScaleAnswer(answers.languagesScale);
    if (langScale) {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Working languages",
        "working_languages",
      );
      const trimmedNotes = answers.languagesNotes.trim();
      suggestedPreferences.push({
        key: "working_languages",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit working language question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Working languages",
          criterionKey: "working_languages",
          status: langScale.status,
          preferenceValue: langScale.preferenceValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "qualitative",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: null,
          notes: trimmedNotes !== "" ? trimmedNotes.slice(0, 500) : null,
          sortOrder: existing ? existing.sortOrder : 3,
          source: "interview",
        },
      });
    }

    // 5. Contract type
    const contractScale = parseScaleAnswer(answers.contractScale);
    if (contractScale || answers.contractChoice !== "unanswered") {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Contract type",
        "contract_type",
      );
      const isUnsure = contractScale?.status === "unsure" || answers.contractChoice === "unsure";
      const ratings: Record<string, number> =
        answers.contractChoice === "permanent"
          ? { permanent: 1, fixed_term: 0.4 }
          : { permanent: 1, fixed_term: 0.9 };
      suggestedPreferences.push({
        key: "contract_type",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit contract type question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Contract type",
          criterionKey: "contract_type",
          status: isUnsure ? "unsure" : "decided",
          preferenceValue: isUnsure ? null : (contractScale?.preferenceValue ?? 0.5),
          multiplier: existing ? existing.multiplier : 1,
          valueType: "categorical",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: ratings,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 4,
          source: "interview",
        },
      });
    }

    // 6. Seniority
    const seniorityScale = parseScaleAnswer(answers.seniorityScale);
    if (seniorityScale || answers.seniorityChoice !== "unanswered") {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Seniority level",
        "seniority",
      );
      const isUnsure = seniorityScale?.status === "unsure" || answers.seniorityChoice === "unsure";
      const ratings: Record<string, number> =
        answers.seniorityChoice === "junior_entry"
          ? { junior: 1, mid: 0.5, senior: 0.1 }
          : answers.seniorityChoice === "mid_level"
            ? { junior: 0.5, mid: 1, senior: 0.6 }
            : { junior: 1, mid: 1, senior: 0.8 };
      suggestedPreferences.push({
        key: "seniority",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit seniority question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Seniority level",
          criterionKey: "seniority",
          status: isUnsure ? "unsure" : "decided",
          preferenceValue: isUnsure ? null : (seniorityScale?.preferenceValue ?? 0.5),
          multiplier: existing ? existing.multiplier : 1,
          valueType: "categorical",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: ratings,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 5,
          source: "interview",
        },
      });
    }

    // 7. Travel
    const travelScale = parseScaleAnswer(answers.travelScale);
    if (travelScale) {
      const existing = findExistingPreference(
        currentPreferences,
        "core_practical",
        "Low business travel",
        "travel",
      );
      suggestedPreferences.push({
        key: "travel",
        existingId: existing ? existing.id : null,
        reason: "From Practical fit travel question.",
        input: {
          pool: "core_practical",
          label: existing ? existing.label : "Low business travel",
          criterionKey: "travel",
          status: travelScale.status,
          preferenceValue: travelScale.preferenceValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "qualitative",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: null,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 6,
          source: "interview",
        },
      });
    }

    // 8. Benefits
    for (const q of INTERVIEW_BENEFIT_QUESTIONS) {
      const parsed = parseScaleAnswer(answers.scaleResponses[q.key] ?? "unanswered");
      if (!parsed) continue;
      const existing = findExistingPreference(currentPreferences, q.pool, q.label, q.criterionKey);
      suggestedPreferences.push({
        key: q.key,
        existingId: existing ? existing.id : null,
        reason: `From Benefits question "${q.label}".`,
        input: {
          pool: q.pool,
          label: q.label,
          criterionKey: q.criterionKey,
          status: parsed.status,
          preferenceValue: parsed.preferenceValue,
          multiplier: existing ? existing.multiplier : 1,
          valueType: "qualitative",
          targetValue: null,
          zeroScoreValue: null,
          numericUnit: null,
          categoryRatings: null,
          notes: existing ? existing.notes : null,
          sortOrder: existing ? existing.sortOrder : 0,
          source: "interview",
        },
      });
    }
  }

  return { suggestedSettings, explanations, suggestedPreferences };
}

const SETTING_LABELS: Record<MatchingSettingsEditableField, string> = {
  skillsMinimum: "Skills minimum",
  interestsMinimum: "Interests minimum",
  practicalFitMinimum: "Practical fit minimum",
  essentialSkillWeight: "Essential skill weight",
  bonusSkillWeight: "Bonus skill weight",
  skillFullCredit: "Full skill match credit",
  skillPartialCredit: "Partial skill match credit",
  skillGapCredit: "Skill gap credit",
  interestDayToDayWeight: "Day-to-day work dimension weight",
  interestRoleWeight: "Role dimension weight",
  interestCompanyAndTeamWeight: "Company & team dimension weight",
  interestIndustryWeight: "Industry dimension weight",
  interestClearFitRating: "Interest clear fit rating",
  interestPartialFitRating: "Interest partial fit rating",
  interestMismatchRating: "Interest mismatch rating",
  benefitsMode: "Benefits mode",
  benefitsMaxBonus: "Benefits max bonus",
  practicalCoreWeight: "Core practical weight",
  practicalBenefitsWeight: "Benefits sub-dimension weight",
  unclearHybridOfficePolicy: "Unclear hybrid office access policy",
};

function formatSettingDiffValue(value: number | string): string {
  if (typeof value === "number") {
    return formatDecimalValue(value);
  }
  if (value === "capped_bonus") return "Capped bonus";
  if (value === "weighted") return "Weighted";
  if (value === "needs_review") return "Needs review";
  if (value === "pass") return "Pass (assume access)";
  return value;
}

export function buildSettingsDiffRows(
  currentSettings: MatchingSettings,
  suggestedSettings: Partial<MatchingSettingsInput>,
  explanations: Partial<Record<MatchingSettingsEditableField, string>>,
): SettingsDiffRow[] {
  const rows: SettingsDiffRow[] = [];
  const fields = Object.keys(suggestedSettings) as MatchingSettingsEditableField[];
  for (const field of fields) {
    const suggestedValue = suggestedSettings[field];
    if (suggestedValue === undefined) continue;
    const currentValue = currentSettings[field];
    rows.push({
      field,
      label: SETTING_LABELS[field],
      currentValue,
      suggestedValue,
      currentDisplay: formatSettingDiffValue(currentValue),
      suggestedDisplay: formatSettingDiffValue(suggestedValue),
      changed: currentValue !== suggestedValue,
      explanation: explanations[field] ?? "",
    });
  }
  return rows;
}

export function summarizePreferenceInput(pref: {
  status: PreferenceStatus;
  preferenceValue: PreferenceScaleValue | null;
  multiplier: number;
  valueType: PreferenceValueType;
  targetValue: number | null;
  zeroScoreValue: number | null;
  numericUnit: string | null;
  categoryRatings: Record<string, number> | null;
}): string {
  const parts = [formatPreferenceScaleLabel(pref.status, pref.preferenceValue)];
  if (pref.multiplier !== 1) {
    parts.push(`x${formatDecimalValue(pref.multiplier)}`);
  }
  if (pref.valueType === "numeric_range" && pref.targetValue !== null && pref.zeroScoreValue !== null) {
    const unit = pref.numericUnit ? ` ${pref.numericUnit}` : "";
    parts.push(`target ${formatDecimalValue(pref.targetValue)} / zero ${formatDecimalValue(pref.zeroScoreValue)}${unit}`);
  } else if (pref.valueType === "categorical" && pref.categoryRatings) {
    const entries = Object.entries(pref.categoryRatings)
      .map(([k, v]) => `${k}: ${formatDecimalValue(v)}`)
      .join(", ");
    parts.push(`(${entries})`);
  }
  return parts.join(" · ");
}

export function buildPreferenceDiffRows(
  currentPreferences: readonly PreferenceRecord[],
  suggestedPreferences: readonly SuggestedPreferenceItem[],
): PreferenceDiffRow[] {
  return suggestedPreferences.map((item) => {
    const existing = item.existingId !== null
      ? currentPreferences.find((p) => p.id === item.existingId)
      : undefined;
    const suggestedSummary = summarizePreferenceInput(item.input);
    if (!existing) {
      return {
        key: item.key,
        pool: item.input.pool,
        label: item.input.label,
        existingId: null,
        changeType: "new",
        currentSummary: "Not set yet",
        suggestedSummary,
        reason: item.reason,
        item,
      };
    }
    const currentSummary = summarizePreferenceInput(existing);
    return {
      key: item.key,
      pool: item.input.pool,
      label: item.input.label,
      existingId: existing.id,
      changeType: currentSummary === suggestedSummary ? "unchanged" : "update",
      currentSummary,
      suggestedSummary,
      reason: item.reason,
      item,
    };
  });
}

export interface ConfirmInterviewRequestBody {
  settings?: Partial<MatchingSettingsInput>;
  preferences?: {
    deleteIds?: number[];
    upsert: Array<PreferenceInput & { id?: number }>;
  };
}

export function buildConfirmPayload(
  selectedSettingFields: ReadonlySet<MatchingSettingsEditableField>,
  editedSettings: Partial<MatchingSettingsInput>,
  selectedPreferenceKeys: ReadonlySet<string>,
  editedPreferences: readonly SuggestedPreferenceItem[],
): ConfirmInterviewRequestBody {
  const settings: Partial<MatchingSettingsInput> = {};
  for (const field of selectedSettingFields) {
    const val = editedSettings[field];
    if (val !== undefined) {
      (settings as Record<string, unknown>)[field] = val;
    }
  }

  const upsert: Array<PreferenceInput & { id?: number }> = [];
  for (const item of editedPreferences) {
    if (!selectedPreferenceKeys.has(item.key)) continue;
    upsert.push(
      item.existingId !== null
        ? { id: item.existingId, ...item.input }
        : { ...item.input },
    );
  }

  const body: ConfirmInterviewRequestBody = {};
  if (Object.keys(settings).length > 0) {
    body.settings = settings;
  }
  if (upsert.length > 0) {
    body.preferences = { upsert };
  }
  return body;
}

function sanitizeSingleLineText(raw: string): string {
  return raw.replace(singleLineControlPattern, " ").trim();
}

export interface InterviewDraftRequestBody {
  version: 1;
  scope: InterviewScope;
  currentStep: InterviewStepId;
  answers: Record<string, unknown>;
}

export function toInterviewDraftBody(
  scope: InterviewScope,
  currentStep: InterviewStepId,
  answers: InterviewAnswers,
  currentQuestionId?: string,
): InterviewDraftRequestBody {
  // Keep draft JSON shallow (depth <= 3) and strip any control characters.
  const sanitizedScales: Record<string, InterviewScaleAnswer> = {};
  for (const [k, v] of Object.entries(answers.scaleResponses)) {
    sanitizedScales[sanitizeSingleLineText(k)] = v;
  }
  const answerPayload: Record<string, unknown> = {
    skillsPreset: answers.skillsPreset,
    skillsFollowupStrictness: answers.skillsFollowupStrictness,
    skillsFollowupPartial: answers.skillsFollowupPartial,
    skillsRatio: answers.skillsRatio,
    interestsPreset: answers.interestsPreset,
    interestsFollowupOpenness: answers.interestsFollowupOpenness,
    dimensionDayToDay: answers.dimensionDayToDay,
    dimensionRole: answers.dimensionRole,
    dimensionCompany: answers.dimensionCompany,
    dimensionIndustry: answers.dimensionIndustry,
    practicalPreset: answers.practicalPreset,
    practicalFollowupOpenness: answers.practicalFollowupOpenness,
    salaryScale: answers.salaryScale,
    salaryTarget: sanitizeSingleLineText(answers.salaryTarget),
    salaryZero: sanitizeSingleLineText(answers.salaryZero),
    salaryUnit: sanitizeSingleLineText(answers.salaryUnit),
    workArrangementScale: answers.workArrangementScale,
    workArrangementChoice: answers.workArrangementChoice,
    unclearHybridOfficePolicy: answers.unclearHybridOfficePolicy,
    commuteScale: answers.commuteScale,
    commuteTarget: sanitizeSingleLineText(answers.commuteTarget),
    commuteZero: sanitizeSingleLineText(answers.commuteZero),
    languagesScale: answers.languagesScale,
    languagesNotes: sanitizeSingleLineText(answers.languagesNotes),
    contractScale: answers.contractScale,
    contractChoice: answers.contractChoice,
    seniorityScale: answers.seniorityScale,
    seniorityChoice: answers.seniorityChoice,
    travelScale: answers.travelScale,
    benefitsMode: answers.benefitsMode,
    benefitsMaxBonus: sanitizeSingleLineText(answers.benefitsMaxBonus),
    practicalCoreWeight: sanitizeSingleLineText(answers.practicalCoreWeight),
    practicalBenefitsWeight: sanitizeSingleLineText(answers.practicalBenefitsWeight),
    scaleResponses: sanitizedScales,
  };
  if (typeof currentQuestionId === "string" && currentQuestionId.trim() !== "") {
    answerPayload.currentQuestionId = sanitizeSingleLineText(currentQuestionId);
  }
  return {
    version: 1,
    scope,
    currentStep,
    answers: answerPayload,
  };
}

export function fromInterviewDraftPayload(payload: InterviewDraftPayload): {
  scope: InterviewScope;
  currentStep: InterviewStepId;
  currentQuestionId: string;
  answers: InterviewAnswers;
} {
  const scope = payload.draft.scope;
  const validSteps = getStepsForScope(scope);
  const rawStep = String(payload.draft.currentStep);
  const currentStep = validSteps.includes(rawStep as InterviewStepId)
    ? (rawStep as InterviewStepId)
    : validSteps[0];

  const base = createInitialInterviewAnswers(scope);
  const raw = payload.draft.answers;

  const readStr = (key: string, fallback: string): string =>
    typeof raw[key] === "string" ? raw[key] : fallback;
  const readEnum = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
    typeof raw[key] === "string" && allowed.includes(raw[key] as T) ? (raw[key] as T) : fallback;

  const scaleChoices = ["unanswered", "unsure", "1", "0.5", "0", "-0.5", "-1"] as const;
  const presetChoices = ["stretch", "solid", "close", "exact", "unsure"] as const;
  const dimChoices = ["high", "medium", "low", "skip"] as const;

  const mergedScales: Record<string, InterviewScaleAnswer> = { ...base.scaleResponses };
  if (isPlainObject(raw.scaleResponses)) {
    for (const [k, v] of Object.entries(raw.scaleResponses)) {
      if (typeof v === "string" && scaleChoices.includes(v as InterviewScaleAnswer)) {
        mergedScales[k] = v as InterviewScaleAnswer;
      }
    }
  }

  const answers: InterviewAnswers = {
    skillsPreset: readEnum("skillsPreset", presetChoices, base.skillsPreset),
    skillsFollowupStrictness: readEnum(
      "skillsFollowupStrictness",
      ["balanced", "must_haves", "flexible"] as const,
      base.skillsFollowupStrictness,
    ),
    skillsFollowupPartial: readEnum(
      "skillsFollowupPartial",
      ["half", "generous", "strict"] as const,
      base.skillsFollowupPartial,
    ),
    skillsRatio:
      typeof raw.skillsRatio === "number" && Number.isFinite(raw.skillsRatio)
        ? raw.skillsRatio
        : base.skillsRatio,

    interestsPreset: readEnum("interestsPreset", presetChoices, base.interestsPreset),
    interestsFollowupOpenness: readEnum(
      "interestsFollowupOpenness",
      ["broad", "balanced", "focused"] as const,
      base.interestsFollowupOpenness,
    ),
    dimensionDayToDay: readEnum("dimensionDayToDay", dimChoices, base.dimensionDayToDay),
    dimensionRole: readEnum("dimensionRole", dimChoices, base.dimensionRole),
    dimensionCompany: readEnum("dimensionCompany", dimChoices, base.dimensionCompany),
    dimensionIndustry: readEnum("dimensionIndustry", dimChoices, base.dimensionIndustry),

    practicalPreset: readEnum("practicalPreset", presetChoices, base.practicalPreset),
    practicalFollowupOpenness: readEnum(
      "practicalFollowupOpenness",
      ["flexible", "balanced", "strict"] as const,
      base.practicalFollowupOpenness,
    ),
    salaryScale: readEnum("salaryScale", scaleChoices, base.salaryScale),
    salaryTarget: readStr("salaryTarget", base.salaryTarget),
    salaryZero: readStr("salaryZero", base.salaryZero),
    salaryUnit: readStr("salaryUnit", base.salaryUnit),
    workArrangementScale: readEnum("workArrangementScale", scaleChoices, base.workArrangementScale),
    workArrangementChoice: readEnum(
      "workArrangementChoice",
      ["unanswered", "remote_first", "hybrid_flexible", "onsite_preferred", "unsure"] as const,
      base.workArrangementChoice,
    ),
    unclearHybridOfficePolicy: readEnum(
      "unclearHybridOfficePolicy",
      HYBRID_OFFICE_POLICIES,
      base.unclearHybridOfficePolicy,
    ),
    commuteScale: readEnum("commuteScale", scaleChoices, base.commuteScale),
    commuteTarget: readStr("commuteTarget", base.commuteTarget),
    commuteZero: readStr("commuteZero", base.commuteZero),
    languagesScale: readEnum("languagesScale", scaleChoices, base.languagesScale),
    languagesNotes: readStr("languagesNotes", base.languagesNotes),
    contractScale: readEnum("contractScale", scaleChoices, base.contractScale),
    contractChoice: readEnum(
      "contractChoice",
      ["unanswered", "permanent", "either", "unsure"] as const,
      base.contractChoice,
    ),
    seniorityScale: readEnum("seniorityScale", scaleChoices, base.seniorityScale),
    seniorityChoice: readEnum(
      "seniorityChoice",
      ["unanswered", "junior_entry", "mid_level", "any", "unsure"] as const,
      base.seniorityChoice,
    ),
    travelScale: readEnum("travelScale", scaleChoices, base.travelScale),
    benefitsMode: readEnum("benefitsMode", BENEFITS_MODES, base.benefitsMode),
    benefitsMaxBonus: readStr("benefitsMaxBonus", base.benefitsMaxBonus),
    practicalCoreWeight: readStr("practicalCoreWeight", base.practicalCoreWeight),
    practicalBenefitsWeight: readStr("practicalBenefitsWeight", base.practicalBenefitsWeight),
    scaleResponses: mergedScales,
  };

  const currentQuestionId = resolveInterviewQuestionId(
    scope,
    currentStep,
    answers,
    raw.currentQuestionId,
  );
  const resolvedQuestion = getInterviewQuestions(scope, answers).find(
    (q) => q.id === currentQuestionId,
  );

  return {
    scope,
    currentStep: resolvedQuestion ? resolvedQuestion.section : currentStep,
    currentQuestionId,
    answers,
  };
}
