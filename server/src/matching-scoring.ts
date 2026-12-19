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

export type ScoringPool = (typeof SCORING_POOLS)[number];
export type InterestPool = (typeof INTEREST_POOLS)[number];
export type PracticalPool = (typeof PRACTICAL_POOLS)[number];
export type PreferenceScaleValue = (typeof PREFERENCE_VALUES)[number];
export type BenefitsMode = (typeof BENEFITS_MODES)[number];
export type HybridOfficePolicy = (typeof HYBRID_OFFICE_POLICIES)[number];
export type PreferenceValueType = (typeof VALUE_TYPES)[number];
export type PreferenceStatus = "decided" | "unsure";
export type PreferenceSource = "manual" | "interview" | "posting_followup";

export interface MatchingSettings {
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
  setupCompletedAt: string | null;
  updatedAt: string | null;
}

export const DEFAULT_MATCHING_SETTINGS: Readonly<MatchingSettings> = Object.freeze({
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
});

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

export interface PreferenceForWeightCheck {
  id: number | null;
  pool: ScoringPool;
  label: string;
  status: PreferenceStatus;
  preferenceValue: PreferenceScaleValue | null;
  multiplier: number;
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

export interface WeightValidationResult {
  valid: boolean;
  conflicts: WeightConflict[];
}

export interface ParsedScaledDecimal {
  ok: true;
  scaled: bigint;
  numericString: string;
  value: number;
}

export type ParseScaledDecimalResult =
  | ParsedScaledDecimal
  | { ok: false; error: string };

const SCALE_DIGITS = 4;
const SCALE_FACTOR = 10_000n;
const MAX_MULTIPLIER_SCALED = 1000n * SCALE_FACTOR;
const CANONICAL_DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Converts a scaled BigInt (10^-4) to a canonical 4-decimal string. */
export function scaledToNumericString(scaled: bigint): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const whole = abs / SCALE_FACTOR;
  const frac = (abs % SCALE_FACTOR).toString().padStart(SCALE_DIGITS, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

/** Converts a scaled BigInt (10^-4) to a finite JavaScript number. */
export function scaledToNumber(scaled: bigint): number {
  return Number(scaledToNumericString(scaled));
}

/** Parses a number or canonical decimal string into an exact 10^-4 scaled BigInt. */
export function parseScaledDecimal(
  raw: unknown,
  options: { min: number; max: number; maxFractionDigits?: number; fieldName?: string },
): ParseScaledDecimalResult {
  const maxFractionDigits = options.maxFractionDigits ?? SCALE_DIGITS;
  const label = options.fieldName ?? "value";

  let text: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { ok: false, error: `${label} must be a finite number` };
    }
    text = Object.is(raw, -0) ? "0" : String(raw);
  } else if (typeof raw === "string") {
    text = raw.trim();
  } else {
    return { ok: false, error: `${label} must be a finite number` };
  }

  const match = CANONICAL_DECIMAL_PATTERN.exec(text);
  if (!match) {
    return { ok: false, error: `${label} must have at most ${maxFractionDigits} decimal places` };
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const wholePart = match[2];
  const fracPart = match[3] ?? "";
  if (fracPart.length > maxFractionDigits) {
    return { ok: false, error: `${label} must have at most ${maxFractionDigits} decimal places` };
  }

  const paddedFrac = fracPart.padEnd(SCALE_DIGITS, "0");
  const absScaled = BigInt(wholePart) * SCALE_FACTOR + BigInt(paddedFrac);
  const scaled = absScaled === 0n ? 0n : sign * absScaled;

  const minScaled = parseBoundScaled(options.min);
  const maxScaled = parseBoundScaled(options.max);
  if (scaled < minScaled || scaled > maxScaled) {
    return { ok: false, error: `${label} must be between ${options.min} and ${options.max}` };
  }

  return {
    ok: true,
    scaled,
    numericString: scaledToNumericString(scaled),
    value: scaledToNumber(scaled),
  };
}

function parseBoundScaled(bound: number): bigint {
  const match = CANONICAL_DECIMAL_PATTERN.exec(String(bound));
  if (!match) {
    throw new Error(`Invalid numeric bound: ${bound}`);
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = BigInt(match[2]);
  const frac = (match[3] ?? "").padEnd(SCALE_DIGITS, "0").slice(0, SCALE_DIGITS);
  const abs = whole * SCALE_FACTOR + BigInt(frac);
  return abs === 0n ? 0n : sign * abs;
}

/** Parses a PostgreSQL NUMERIC string into a JavaScript number. */
export function formatPgNumeric(raw: string): number {
  const parsed = parseScaledDecimal(raw, { min: -1_000_000_000, max: 1_000_000_000 });
  if (!parsed.ok) {
    throw new Error(`Unexpected PostgreSQL numeric value: ${raw}`);
  }
  return parsed.value;
}

/** Enforces the mild-vs-strong weight rule independently per pool and direction. */
export function validatePoolWeights(
  preferences: readonly PreferenceForWeightCheck[],
): WeightValidationResult {
  const conflicts: WeightConflict[] = [];

  for (const pool of SCORING_POOLS) {
    for (const direction of ["positive", "negative"] as const) {
      const strongVal = direction === "positive" ? 1 : -1;
      const mildVal = direction === "positive" ? 0.5 : -0.5;

      const active = preferences.filter(
        (pref) =>
          pref.pool === pool &&
          pref.status === "decided" &&
          pref.multiplier > 0 &&
          (pref.preferenceValue === strongVal || pref.preferenceValue === mildVal),
      );

      const strongs: Array<{ pref: PreferenceForWeightCheck; multScaled: bigint }> = [];
      const milds: Array<{ pref: PreferenceForWeightCheck; multScaled: bigint }> = [];

      for (const pref of active) {
        const parsed = parseScaledDecimal(pref.multiplier, { min: 0, max: 1000 });
        if (!parsed.ok || parsed.scaled <= 0n) {
          continue;
        }
        if (pref.preferenceValue === strongVal) {
          strongs.push({ pref, multScaled: parsed.scaled });
        } else {
          milds.push({ pref, multScaled: parsed.scaled });
        }
      }

      if (strongs.length === 0 || milds.length === 0) {
        continue;
      }

      let constraining = strongs[0];
      for (let i = 1; i < strongs.length; i += 1) {
        if (strongs[i].multScaled < constraining.multScaled) {
          constraining = strongs[i];
        }
      }

      const maxAllowedScaled = constraining.multScaled * 2n <= MAX_MULTIPLIER_SCALED
        ? constraining.multScaled * 2n
        : MAX_MULTIPLIER_SCALED;

      for (const mild of milds) {
        if (5n * mild.multScaled > 10n * constraining.multScaled) {
          conflicts.push({
            pool,
            direction,
            mildPreference: {
              id: mild.pref.id,
              label: mild.pref.label,
              multiplier: scaledToNumber(mild.multScaled),
            },
            strongPreference: {
              id: constraining.pref.id,
              label: constraining.pref.label,
              multiplier: scaledToNumber(constraining.multScaled),
            },
            maxAllowedMultiplier: scaledToNumber(maxAllowedScaled),
          });
        }
      }
    }
  }

  return { valid: conflicts.length === 0, conflicts };
}

export type SkillMatchLevel = "full" | "partial" | "gap" | "unknown";
export type SkillImportance = "essential" | "bonus";
export type QualitativeFit = "clear_fit" | "partial_fit" | "mismatch" | "unknown";
export type CategoryStatus = "pass" | "fail" | "uncertain" | "not_applicable";
export type MatchOutcome = "match" | "needs_review" | "below_minimums" | "incomplete";

export interface SkillAssessmentItem {
  name: string;
  importance: SkillImportance;
  match: SkillMatchLevel;
}

export interface PreferenceAssessmentItem {
  preferenceId?: number;
  pool?: ScoringPool;
  label?: string;
  criterionKey?: string;
  fit?: QualitativeFit;
  rating?: number | null;
  numericValue?: number | null;
  numericRange?: { low: number; high: number } | null;
  selectedOption?: string | null;
  dailyOfficeAccess?: "confirmed" | "unclear" | "not_applicable";
}

export interface PostingAssessmentInput {
  postingIsComplete?: boolean;
  skills: readonly SkillAssessmentItem[];
  preferenceRatings?: readonly PreferenceAssessmentItem[];
  hintsAtUnstatedBenefits?: boolean;
  unseenPostedBenefits?: readonly string[];
}

export interface CategoryScoreResult {
  min: number | null;
  max: number | null;
  value: number | null;
  status: CategoryStatus;
  isUnknown: boolean;
  explanations: string[];
}

export interface StrongPreferenceMismatch {
  preferenceId: number;
  pool: ScoringPool;
  label: string;
  preferenceValue: -1 | 1;
  minRating: number;
  maxRating: number;
}

export interface PostingMatchResult {
  outcome: MatchOutcome;
  skills: CategoryScoreResult;
  interests: CategoryScoreResult & {
    dimensions: Record<InterestPool, CategoryScoreResult>;
  };
  practicalFit: CategoryScoreResult & {
    corePractical: CategoryScoreResult;
    benefits: CategoryScoreResult;
  };
  strongMismatches: StrongPreferenceMismatch[];
  unseenBenefits: string[];
  reviewReasons: string[];
}

interface Rational {
  num: bigint;
  den: bigint;
}

const RAT_ZERO: Rational = { num: 0n, den: 1n };
const RAT_ONE: Rational = { num: 1n, den: 1n };

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function makeRat(num: bigint, den: bigint): Rational {
  if (den === 0n) {
    throw new Error("Division by zero in rational arithmetic");
  }
  if (num === 0n) {
    return RAT_ZERO;
  }
  const sign = den < 0n ? -1n : 1n;
  const n = num * sign;
  const d = den * sign;
  const g = gcdBigInt(n, d);
  return { num: n / g, den: d / g };
}

function ratFromScaled(scaled: bigint): Rational {
  return makeRat(scaled, SCALE_FACTOR);
}

function ratFromNumber(value: number, fieldName: string): Rational {
  const parsed = parseScaledDecimal(value, { min: -1_000_000_000, max: 1_000_000_000, fieldName });
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return ratFromScaled(parsed.scaled);
}

function ratAdd(a: Rational, b: Rational): Rational {
  return makeRat(a.num * b.den + b.num * a.den, a.den * b.den);
}

function ratSub(a: Rational, b: Rational): Rational {
  return makeRat(a.num * b.den - b.num * a.den, a.den * b.den);
}

function ratMul(a: Rational, b: Rational): Rational {
  return makeRat(a.num * b.num, a.den * b.den);
}

function ratDiv(a: Rational, b: Rational): Rational {
  return makeRat(a.num * b.den, a.den * b.num);
}

function ratCmp(a: Rational, b: Rational): number {
  const diff = a.num * b.den - b.num * a.den;
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

function ratMin(a: Rational, b: Rational): Rational {
  return ratCmp(a, b) <= 0 ? a : b;
}

function ratMax(a: Rational, b: Rational): Rational {
  return ratCmp(a, b) >= 0 ? a : b;
}

function ratClamp01(r: Rational): Rational {
  if (ratCmp(r, RAT_ZERO) <= 0) return RAT_ZERO;
  if (ratCmp(r, RAT_ONE) >= 0) return RAT_ONE;
  return r;
}

/** Rounds a non-negative rational half-away-from-zero to 4 decimal places. */
function roundRatTo4(r: Rational): number {
  const nonNeg = r.num < 0n ? -r.num : r.num;
  const scaled = (nonNeg * 2n * SCALE_FACTOR + r.den) / (2n * r.den);
  const signed = r.num < 0n ? -scaled : scaled;
  return scaledToNumber(signed);
}

interface InternalRange {
  applicable: boolean;
  isUnknown: boolean;
  min: Rational;
  max: Rational;
  explanations: string[];
}

function evaluateCategoryStatus(range: InternalRange, minimum: Rational): CategoryStatus {
  if (!range.applicable) return "not_applicable";
  if (range.isUnknown) return "uncertain";
  if (ratCmp(range.min, minimum) >= 0) return "pass";
  if (ratCmp(range.max, minimum) < 0) return "fail";
  return "uncertain";
}

function toCategoryResult(range: InternalRange, status: CategoryStatus): CategoryScoreResult {
  if (!range.applicable) {
    return {
      min: null,
      max: null,
      value: null,
      status,
      isUnknown: false,
      explanations: range.explanations,
    };
  }
  const minVal = roundRatTo4(range.min);
  const maxVal = roundRatTo4(range.max);
  return {
    min: minVal,
    max: maxVal,
    value: minVal === maxVal ? minVal : null,
    status,
    isUnknown: range.isUnknown,
    explanations: range.explanations,
  };
}

function evaluateSkills(
  settings: MatchingSettings,
  rawSkills: readonly SkillAssessmentItem[],
  postingIsComplete: boolean,
): { range: InternalRange; mandatoryUnknown: boolean } {
  const seen = new Set<string>();
  const deduped: SkillAssessmentItem[] = [];
  for (const item of rawSkills) {
    const key = item.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const essentialWeight = ratFromNumber(settings.essentialSkillWeight, "essentialSkillWeight");
  const bonusWeight = ratFromNumber(settings.bonusSkillWeight, "bonusSkillWeight");
  const fullCredit = ratFromNumber(settings.skillFullCredit, "skillFullCredit");
  const partialCredit = ratFromNumber(settings.skillPartialCredit, "skillPartialCredit");
  const gapCredit = ratFromNumber(settings.skillGapCredit, "skillGapCredit");

  let earnedMin = RAT_ZERO;
  let earnedMax = RAT_ZERO;
  let totalWeight = RAT_ZERO;
  const explanations: string[] = [];

  for (const item of deduped) {
    const weight = item.importance === "essential" ? essentialWeight : bonusWeight;
    if (ratCmp(weight, RAT_ZERO) <= 0) continue;
    totalWeight = ratAdd(totalWeight, weight);
    if (item.match === "full") {
      earnedMin = ratAdd(earnedMin, ratMul(weight, fullCredit));
      earnedMax = ratAdd(earnedMax, ratMul(weight, fullCredit));
      explanations.push(`${item.name.trim()} (${item.importance}): full match`);
    } else if (item.match === "partial") {
      earnedMin = ratAdd(earnedMin, ratMul(weight, partialCredit));
      earnedMax = ratAdd(earnedMax, ratMul(weight, partialCredit));
      explanations.push(`${item.name.trim()} (${item.importance}): partial match`);
    } else if (item.match === "gap") {
      earnedMin = ratAdd(earnedMin, ratMul(weight, gapCredit));
      earnedMax = ratAdd(earnedMax, ratMul(weight, gapCredit));
      explanations.push(`${item.name.trim()} (${item.importance}): gap`);
    } else {
      earnedMin = ratAdd(earnedMin, ratMul(weight, gapCredit));
      earnedMax = ratAdd(earnedMax, ratMul(weight, fullCredit));
      explanations.push(`${item.name.trim()} (${item.importance}): unknown`);
    }
  }

  if (ratCmp(totalWeight, RAT_ZERO) === 0) {
    return {
      range: {
        applicable: true,
        isUnknown: true,
        min: RAT_ZERO,
        max: RAT_ONE,
        explanations: postingIsComplete
          ? ["Posting lists no assessable skill requirements."]
          : [],
      },
      mandatoryUnknown: postingIsComplete,
    };
  }

  return {
    range: {
      applicable: true,
      isUnknown: false,
      min: ratClamp01(ratDiv(earnedMin, totalWeight)),
      max: ratClamp01(ratDiv(earnedMax, totalWeight)),
      explanations,
    },
    mandatoryUnknown: false,
  };
}

interface RatedPreferenceItem {
  weightMin: Rational;
  weightMax: Rational;
  ratingMin: Rational;
  ratingMax: Rational;
  isUnsure: boolean;
}

function findRatingItem(
  pref: PreferenceRecord,
  items: readonly PreferenceAssessmentItem[],
): PreferenceAssessmentItem | undefined {
  const byId = items.find((item) => item.preferenceId === pref.id);
  if (byId) return byId;
  if (pref.criterionKey !== null) {
    const byKey = items.find((item) => item.criterionKey === pref.criterionKey);
    if (byKey) return byKey;
  }
  const normalizedLabel = pref.label.trim().toLowerCase();
  return items.find(
    (item) =>
      (item.pool === undefined || item.pool === pref.pool) &&
      item.label !== undefined &&
      item.label.trim().toLowerCase() === normalizedLabel,
  );
}

function aggregateWeightedPool(items: readonly RatedPreferenceItem[]): {
  applicable: boolean;
  onlyUnsure: boolean;
  min: Rational;
  max: Rational;
} {
  let decidedWeight = RAT_ZERO;
  let decidedMinSum = RAT_ZERO;
  let decidedMaxSum = RAT_ZERO;
  let unsureMaxWeight = RAT_ZERO;
  let hasDecided = false;
  let hasUnsure = false;

  for (const item of items) {
    if (item.isUnsure) {
      hasUnsure = true;
      unsureMaxWeight = ratAdd(unsureMaxWeight, item.weightMax);
    } else {
      hasDecided = true;
      decidedWeight = ratAdd(decidedWeight, item.weightMin);
      decidedMinSum = ratAdd(decidedMinSum, ratMul(item.weightMin, item.ratingMin));
      decidedMaxSum = ratAdd(decidedMaxSum, ratMul(item.weightMin, item.ratingMax));
    }
  }

  if (!hasDecided && !hasUnsure) {
    return { applicable: false, onlyUnsure: false, min: RAT_ZERO, max: RAT_ZERO };
  }
  if (!hasDecided && hasUnsure) {
    return { applicable: true, onlyUnsure: true, min: RAT_ZERO, max: RAT_ONE };
  }

  const totalMaxWeight = ratAdd(decidedWeight, unsureMaxWeight);
  return {
    applicable: true,
    onlyUnsure: false,
    min: ratClamp01(ratDiv(decidedMinSum, totalMaxWeight)),
    max: ratClamp01(ratDiv(ratAdd(decidedMaxSum, unsureMaxWeight), totalMaxWeight)),
  };
}

function maybeRecordStrongMismatch(
  strongMismatches: StrongPreferenceMismatch[],
  pref: PreferenceRecord,
  resolved: { min: Rational; max: Rational; isUnknown: boolean },
  half: Rational,
): void {
  if (
    (pref.preferenceValue === 1 || pref.preferenceValue === -1) &&
    !resolved.isUnknown &&
    ratCmp(resolved.max, half) < 0
  ) {
    strongMismatches.push({
      preferenceId: pref.id,
      pool: pref.pool,
      label: pref.label,
      preferenceValue: pref.preferenceValue,
      minRating: roundRatTo4(resolved.min),
      maxRating: roundRatTo4(resolved.max),
    });
  }
}

function resolveQualitativeRating(
  item: PreferenceAssessmentItem | undefined,
  clearFit: Rational,
  partialFit: Rational,
  mismatch: Rational,
): { min: Rational; max: Rational; isUnknown: boolean; note: string } {
  if (!item) {
    return { min: mismatch, max: clearFit, isUnknown: true, note: "unknown" };
  }
  if (typeof item.rating === "number") {
    const r = ratClamp01(ratFromNumber(item.rating, "rating"));
    return { min: r, max: r, isUnknown: false, note: `rating ${roundRatTo4(r)}` };
  }
  if (item.fit === "clear_fit") {
    return { min: clearFit, max: clearFit, isUnknown: false, note: "clear fit" };
  }
  if (item.fit === "partial_fit") {
    return { min: partialFit, max: partialFit, isUnknown: false, note: "partial fit" };
  }
  if (item.fit === "mismatch") {
    return { min: mismatch, max: mismatch, isUnknown: false, note: "mismatch" };
  }
  return { min: mismatch, max: clearFit, isUnknown: true, note: "unknown" };
}

function evaluateInterests(
  settings: MatchingSettings,
  preferences: readonly PreferenceRecord[],
  ratingItems: readonly PreferenceAssessmentItem[],
  interestsMinRat: Rational,
  strongMismatches: StrongPreferenceMismatch[],
): {
  range: InternalRange;
  dimensions: Record<InterestPool, CategoryScoreResult>;
} {
  const clearFit = ratFromNumber(settings.interestClearFitRating, "interestClearFitRating");
  const partialFit = ratFromNumber(settings.interestPartialFitRating, "interestPartialFitRating");
  const mismatch = ratFromNumber(settings.interestMismatchRating, "interestMismatchRating");
  const half = makeRat(1n, 2n);

  const dimWeights: Record<InterestPool, Rational> = {
    day_to_day: ratFromNumber(settings.interestDayToDayWeight, "interestDayToDayWeight"),
    role: ratFromNumber(settings.interestRoleWeight, "interestRoleWeight"),
    company_and_team: ratFromNumber(
      settings.interestCompanyAndTeamWeight,
      "interestCompanyAndTeamWeight",
    ),
    industry: ratFromNumber(settings.interestIndustryWeight, "interestIndustryWeight"),
  };

  const dimensions = {} as Record<InterestPool, CategoryScoreResult>;
  let totalWeight = RAT_ZERO;
  let minWeightedSum = RAT_ZERO;
  let maxWeightedSum = RAT_ZERO;
  const overallExplanations: string[] = [];

  for (const pool of INTEREST_POOLS) {
    const dimWeight = dimWeights[pool];
    const poolPrefs = preferences.filter((p) => p.pool === pool);

    if (ratCmp(dimWeight, RAT_ZERO) <= 0) {
      const range: InternalRange = {
        applicable: false,
        isUnknown: false,
        min: RAT_ZERO,
        max: RAT_ZERO,
        explanations: ["Excluded (dimension weight is 0)."],
      };
      dimensions[pool] = toCategoryResult(range, "not_applicable");
      continue;
    }

    const items: RatedPreferenceItem[] = [];
    const explanations: string[] = [];

    for (const pref of poolPrefs) {
      const mult = ratFromNumber(pref.multiplier, "multiplier");
      if (ratCmp(mult, RAT_ZERO) <= 0) continue;

      if (pref.status === "unsure") {
        items.push({
          weightMin: RAT_ZERO,
          weightMax: mult,
          ratingMin: RAT_ZERO,
          ratingMax: RAT_ONE,
          isUnsure: true,
        });
        explanations.push(`${pref.label}: unsure preference`);
        continue;
      }

      if (pref.preferenceValue === null || pref.preferenceValue === 0) {
        continue;
      }

      const absPref = ratFromNumber(Math.abs(pref.preferenceValue), "preferenceValue");
      const weight = ratMul(absPref, mult);
      const matched = findRatingItem(pref, ratingItems);
      const resolved = resolveQualitativeRating(matched, clearFit, partialFit, mismatch);
      items.push({
        weightMin: weight,
        weightMax: weight,
        ratingMin: resolved.min,
        ratingMax: resolved.max,
        isUnsure: false,
      });
      explanations.push(`${pref.label}: ${resolved.note}`);
      maybeRecordStrongMismatch(strongMismatches, pref, resolved, half);
    }

    const agg = aggregateWeightedPool(items);
    if (!agg.applicable) {
      const range: InternalRange = {
        applicable: false,
        isUnknown: false,
        min: RAT_ZERO,
        max: RAT_ZERO,
        explanations,
      };
      dimensions[pool] = toCategoryResult(range, "not_applicable");
      continue;
    }

    const dimRange: InternalRange = {
      applicable: true,
      isUnknown: agg.onlyUnsure,
      min: agg.min,
      max: agg.max,
      explanations,
    };
    const dimStatus = evaluateCategoryStatus(dimRange, interestsMinRat);
    dimensions[pool] = toCategoryResult(dimRange, dimStatus);

    totalWeight = ratAdd(totalWeight, dimWeight);
    minWeightedSum = ratAdd(minWeightedSum, ratMul(dimWeight, agg.min));
    maxWeightedSum = ratAdd(maxWeightedSum, ratMul(dimWeight, agg.max));
    overallExplanations.push(...explanations);
  }

  if (ratCmp(totalWeight, RAT_ZERO) === 0) {
    return {
      range: {
        applicable: false,
        isUnknown: false,
        min: RAT_ZERO,
        max: RAT_ZERO,
        explanations: overallExplanations,
      },
      dimensions,
    };
  }

  const allDimsOnlyUnsure = INTEREST_POOLS.every(
    (pool) => dimensions[pool].status === "not_applicable" || dimensions[pool].isUnknown,
  );

  return {
    range: {
      applicable: true,
      isUnknown: allDimsOnlyUnsure,
      min: ratClamp01(ratDiv(minWeightedSum, totalWeight)),
      max: ratClamp01(ratDiv(maxWeightedSum, totalWeight)),
      explanations: overallExplanations,
    },
    dimensions,
  };
}

function resolveNumericRating(
  pref: PreferenceRecord,
  item: PreferenceAssessmentItem | undefined,
): { min: Rational; max: Rational; isUnknown: boolean; note: string } {
  if (pref.targetValue === null || pref.zeroScoreValue === null) {
    return { min: RAT_ZERO, max: RAT_ONE, isUnknown: true, note: "missing target/zero bounds" };
  }
  const target = ratFromNumber(pref.targetValue, "targetValue");
  const zero = ratFromNumber(pref.zeroScoreValue, "zeroScoreValue");
  const span = ratSub(target, zero);
  if (ratCmp(span, RAT_ZERO) === 0) {
    return { min: RAT_ZERO, max: RAT_ONE, isUnknown: true, note: "degenerate target/zero bounds" };
  }

  const scoreSingle = (val: number): Rational => {
    const x = ratFromNumber(val, "numericValue");
    return ratClamp01(ratDiv(ratSub(x, zero), span));
  };

  if (item?.numericRange !== undefined && item.numericRange !== null) {
    const rLow = scoreSingle(item.numericRange.low);
    const rHigh = scoreSingle(item.numericRange.high);
    const min = ratMin(rLow, rHigh);
    const max = ratMax(rLow, rHigh);
    return {
      min,
      max,
      isUnknown: false,
      note: `range ${item.numericRange.low}-${item.numericRange.high}`,
    };
  }
  if (typeof item?.numericValue === "number") {
    const r = scoreSingle(item.numericValue);
    return { min: r, max: r, isUnknown: false, note: `value ${item.numericValue}` };
  }
  if (typeof item?.rating === "number") {
    const r = ratClamp01(ratFromNumber(item.rating, "rating"));
    return { min: r, max: r, isUnknown: false, note: `rating ${roundRatTo4(r)}` };
  }
  return { min: RAT_ZERO, max: RAT_ONE, isUnknown: true, note: "unknown" };
}

function resolveCategoricalRating(
  settings: MatchingSettings,
  pref: PreferenceRecord,
  item: PreferenceAssessmentItem | undefined,
): {
  min: Rational;
  max: Rational;
  isUnknown: boolean;
  note: string;
  unclearHybridOfficeAccess: boolean;
} {
  const ratings = pref.categoryRatings ?? {};
  if (item?.selectedOption) {
    const option = item.selectedOption.trim();
    const rawOptionRating = Object.hasOwn(ratings, option) ? ratings[option] : undefined;

    if (
      pref.criterionKey === "work_arrangement" &&
      option === "hybrid" &&
      ratings.on_site === 1 &&
      (ratings.hybrid ?? 0) < 1
    ) {
      if (item.dailyOfficeAccess === "confirmed") {
        return {
          min: RAT_ONE,
          max: RAT_ONE,
          isUnknown: false,
          note: "hybrid with confirmed daily office access (1.0)",
          unclearHybridOfficeAccess: false,
        };
      }
      if (item.dailyOfficeAccess === "unclear") {
        if (settings.unclearHybridOfficePolicy === "pass") {
          return {
            min: RAT_ONE,
            max: RAT_ONE,
            isUnknown: false,
            note: "hybrid with assumed daily office access (1.0 per settings)",
            unclearHybridOfficeAccess: false,
          };
        }
        const hybridMin = rawOptionRating !== undefined
          ? ratClamp01(ratFromNumber(rawOptionRating, "categoryRating"))
          : RAT_ZERO;
        return {
          min: hybridMin,
          max: RAT_ONE,
          isUnknown: true,
          note: "hybrid with unclear daily office access",
          unclearHybridOfficeAccess: true,
        };
      }
    }

    if (rawOptionRating !== undefined) {
      const r = ratClamp01(ratFromNumber(rawOptionRating, "categoryRating"));
      return {
        min: r,
        max: r,
        isUnknown: false,
        note: `${option} (${roundRatTo4(r)})`,
        unclearHybridOfficeAccess: false,
      };
    }
  }

  if (typeof item?.rating === "number") {
    const r = ratClamp01(ratFromNumber(item.rating, "rating"));
    return {
      min: r,
      max: r,
      isUnknown: false,
      note: `rating ${roundRatTo4(r)}`,
      unclearHybridOfficeAccess: false,
    };
  }

  return {
    min: RAT_ZERO,
    max: RAT_ONE,
    isUnknown: true,
    note: "unknown",
    unclearHybridOfficeAccess: false,
  };
}

function evaluatePracticalFit(
  settings: MatchingSettings,
  preferences: readonly PreferenceRecord[],
  input: PostingAssessmentInput,
  practicalMinRat: Rational,
  strongMismatches: StrongPreferenceMismatch[],
): {
  range: InternalRange;
  corePractical: CategoryScoreResult;
  benefits: CategoryScoreResult;
  mandatoryPracticalUnknown: boolean;
  mandatoryUnclearHybrid: boolean;
} {
  const ratingItems = input.preferenceRatings ?? [];
  const half = makeRat(1n, 2n);

  // 1. Evaluate core_practical
  const corePrefs = preferences.filter((p) => p.pool === "core_practical");
  const coreItems: RatedPreferenceItem[] = [];
  const coreExplanations: string[] = [];
  let mandatoryUnclearHybrid = false;

  for (const pref of corePrefs) {
    const mult = ratFromNumber(pref.multiplier, "multiplier");
    if (ratCmp(mult, RAT_ZERO) <= 0) continue;

    if (pref.status === "unsure") {
      coreItems.push({
        weightMin: RAT_ZERO,
        weightMax: mult,
        ratingMin: RAT_ZERO,
        ratingMax: RAT_ONE,
        isUnsure: true,
      });
      coreExplanations.push(`${pref.label}: unsure preference`);
      continue;
    }

    if (pref.preferenceValue === null || pref.preferenceValue === 0) {
      continue;
    }

    const weight = ratMul(ratFromNumber(Math.abs(pref.preferenceValue), "preferenceValue"), mult);
    const matched = findRatingItem(pref, ratingItems);
    let resolved: { min: Rational; max: Rational; isUnknown: boolean; note: string };

    if (pref.valueType === "numeric_range") {
      resolved = resolveNumericRating(pref, matched);
    } else if (pref.valueType === "categorical") {
      const cat = resolveCategoricalRating(settings, pref, matched);
      if (cat.unclearHybridOfficeAccess) {
        mandatoryUnclearHybrid = true;
      }
      resolved = cat;
    } else {
      resolved = resolveQualitativeRating(matched, RAT_ONE, half, RAT_ZERO);
    }

    coreItems.push({
      weightMin: weight,
      weightMax: weight,
      ratingMin: resolved.min,
      ratingMax: resolved.max,
      isUnsure: false,
    });
    coreExplanations.push(`${pref.label}: ${resolved.note}`);
    maybeRecordStrongMismatch(strongMismatches, pref, resolved, half);
  }

  const coreAgg = aggregateWeightedPool(coreItems);
  const coreRange: InternalRange = {
    applicable: coreAgg.applicable,
    isUnknown: coreAgg.onlyUnsure,
    min: coreAgg.min,
    max: coreAgg.max,
    explanations: coreExplanations,
  };
  const coreResult = toCategoryResult(
    coreRange,
    evaluateCategoryStatus(coreRange, practicalMinRat),
  );

  // 2. Evaluate benefits
  const benefitPrefs = preferences.filter((p) => p.pool === "benefits");
  const benefitItems: RatedPreferenceItem[] = [];
  const benefitExplanations: string[] = [];

  for (const pref of benefitPrefs) {
    const mult = ratFromNumber(pref.multiplier, "multiplier");
    if (ratCmp(mult, RAT_ZERO) <= 0) continue;

    if (pref.status === "unsure") {
      if (settings.benefitsMode === "capped_bonus") {
        // Unmentioned / unsure perks in capped_bonus never trigger Unknown; skip if no rating.
        continue;
      }
      benefitItems.push({
        weightMin: RAT_ZERO,
        weightMax: mult,
        ratingMin: RAT_ZERO,
        ratingMax: RAT_ONE,
        isUnsure: true,
      });
      benefitExplanations.push(`${pref.label}: unsure preference`);
      continue;
    }

    if (pref.preferenceValue === null || pref.preferenceValue === 0) {
      continue;
    }

    const weight = ratMul(ratFromNumber(Math.abs(pref.preferenceValue), "preferenceValue"), mult);
    const matched = findRatingItem(pref, ratingItems);
    let resolved: { min: Rational; max: Rational; isUnknown: boolean; note: string };

    if (!matched) {
      if (settings.benefitsMode === "weighted" && input.hintsAtUnstatedBenefits === true) {
        resolved = {
          min: RAT_ZERO,
          max: RAT_ONE,
          isUnknown: true,
          note: "unknown (posting hints at unstated benefits)",
        };
      } else {
        resolved = { min: RAT_ZERO, max: RAT_ZERO, isUnknown: false, note: "unmentioned (0.0)" };
      }
    } else if (pref.valueType === "numeric_range") {
      resolved = resolveNumericRating(pref, matched);
    } else if (pref.valueType === "categorical") {
      resolved = resolveCategoricalRating(settings, pref, matched);
    } else {
      resolved = resolveQualitativeRating(matched, RAT_ONE, half, RAT_ZERO);
    }

    benefitItems.push({
      weightMin: weight,
      weightMax: weight,
      ratingMin: resolved.min,
      ratingMax: resolved.max,
      isUnsure: false,
    });
    benefitExplanations.push(`${pref.label}: ${resolved.note}`);
    if (matched) {
      maybeRecordStrongMismatch(strongMismatches, pref, resolved, half);
    }
  }

  const benefitAgg = aggregateWeightedPool(benefitItems);
  const benefitRange: InternalRange = {
    applicable: benefitAgg.applicable,
    isUnknown: benefitAgg.onlyUnsure,
    min: benefitAgg.min,
    max: benefitAgg.max,
    explanations: benefitExplanations,
  };
  const benefitsResult = toCategoryResult(
    benefitRange,
    evaluateCategoryStatus(benefitRange, practicalMinRat),
  );

  // 3. Combine core_practical and benefits according to benefitsMode
  if (settings.benefitsMode === "capped_bonus") {
    if (!coreRange.applicable) {
      return {
        range: {
          applicable: false,
          isUnknown: false,
          min: RAT_ZERO,
          max: RAT_ZERO,
          explanations: [...coreExplanations, ...benefitExplanations],
        },
        corePractical: coreResult,
        benefits: benefitsResult,
        mandatoryPracticalUnknown: false,
        mandatoryUnclearHybrid,
      };
    }

    const maxBonus = ratFromNumber(settings.benefitsMaxBonus, "benefitsMaxBonus");
    const bonusMin = benefitRange.applicable ? ratMul(benefitRange.min, maxBonus) : RAT_ZERO;
    const bonusMax = benefitRange.applicable ? ratMul(benefitRange.max, maxBonus) : RAT_ZERO;

    return {
      range: {
        applicable: true,
        isUnknown: coreAgg.onlyUnsure,
        min: ratClamp01(ratAdd(coreRange.min, bonusMin)),
        max: ratClamp01(ratAdd(coreRange.max, bonusMax)),
        explanations: [...coreExplanations, ...benefitExplanations],
      },
      corePractical: coreResult,
      benefits: benefitsResult,
      mandatoryPracticalUnknown: coreAgg.onlyUnsure,
      mandatoryUnclearHybrid,
    };
  }

  // Weighted mode
  const coreWeight = ratFromNumber(settings.practicalCoreWeight, "practicalCoreWeight");
  const benefitsWeight = ratFromNumber(settings.practicalBenefitsWeight, "practicalBenefitsWeight");
  let totalWeight = RAT_ZERO;
  let minWeighted = RAT_ZERO;
  let maxWeighted = RAT_ZERO;

  if (coreRange.applicable && ratCmp(coreWeight, RAT_ZERO) > 0) {
    totalWeight = ratAdd(totalWeight, coreWeight);
    minWeighted = ratAdd(minWeighted, ratMul(coreWeight, coreRange.min));
    maxWeighted = ratAdd(maxWeighted, ratMul(coreWeight, coreRange.max));
  }
  if (benefitRange.applicable && ratCmp(benefitsWeight, RAT_ZERO) > 0) {
    totalWeight = ratAdd(totalWeight, benefitsWeight);
    minWeighted = ratAdd(minWeighted, ratMul(benefitsWeight, benefitRange.min));
    maxWeighted = ratAdd(maxWeighted, ratMul(benefitsWeight, benefitRange.max));
  }

  if (ratCmp(totalWeight, RAT_ZERO) === 0) {
    return {
      range: {
        applicable: false,
        isUnknown: false,
        min: RAT_ZERO,
        max: RAT_ZERO,
        explanations: [...coreExplanations, ...benefitExplanations],
      },
      corePractical: coreResult,
      benefits: benefitsResult,
      mandatoryPracticalUnknown: false,
      mandatoryUnclearHybrid,
    };
  }

  const allOnlyUnsure =
    (!coreRange.applicable || ratCmp(coreWeight, RAT_ZERO) <= 0 || coreAgg.onlyUnsure) &&
    (!benefitRange.applicable || ratCmp(benefitsWeight, RAT_ZERO) <= 0 || benefitAgg.onlyUnsure);

  return {
    range: {
      applicable: true,
      isUnknown: allOnlyUnsure,
      min: ratClamp01(ratDiv(minWeighted, totalWeight)),
      max: ratClamp01(ratDiv(maxWeighted, totalWeight)),
      explanations: [...coreExplanations, ...benefitExplanations],
    },
    corePractical: coreResult,
    benefits: benefitsResult,
    mandatoryPracticalUnknown: allOnlyUnsure,
    mandatoryUnclearHybrid,
  };
}

/** Deterministically evaluates a posting against saved settings and preferences. */
export function evaluatePostingMatch(
  settings: MatchingSettings,
  preferences: readonly PreferenceRecord[],
  input: PostingAssessmentInput,
): PostingMatchResult {
  const postingIsComplete = input.postingIsComplete !== false;
  const ratingItems = input.preferenceRatings ?? [];
  const skillsMinRat = ratFromNumber(settings.skillsMinimum, "skillsMinimum");
  const interestsMinRat = ratFromNumber(settings.interestsMinimum, "interestsMinimum");
  const practicalMinRat = ratFromNumber(settings.practicalFitMinimum, "practicalFitMinimum");

  const strongMismatches: StrongPreferenceMismatch[] = [];

  const skillsEval = evaluateSkills(settings, input.skills, postingIsComplete);
  const skillsStatus = evaluateCategoryStatus(skillsEval.range, skillsMinRat);
  const skillsResult = toCategoryResult(skillsEval.range, skillsStatus);

  const interestsEval = evaluateInterests(
    settings,
    preferences,
    ratingItems,
    interestsMinRat,
    strongMismatches,
  );
  const interestsRange = interestsEval.range;
  const interestsStatus = evaluateCategoryStatus(interestsRange, interestsMinRat);
  const interestsResult = {
    ...toCategoryResult(interestsRange, interestsStatus),
    dimensions: interestsEval.dimensions,
  };

  const practicalEval = evaluatePracticalFit(
    settings,
    preferences,
    input,
    practicalMinRat,
    strongMismatches,
  );
  const practicalRange = practicalEval.range;
  const practicalStatus = evaluateCategoryStatus(practicalRange, practicalMinRat);
  const practicalResult = {
    ...toCategoryResult(practicalRange, practicalStatus),
    corePractical: practicalEval.corePractical,
    benefits: practicalEval.benefits,
  };

  const reviewReasons: string[] = [];
  const mandatoryReasons: string[] = [];
  if (skillsEval.mandatoryUnknown) {
    reviewReasons.push("skills_unknown");
    mandatoryReasons.push("skills_unknown");
  }
  if (practicalEval.mandatoryPracticalUnknown) {
    reviewReasons.push("practical_fit_unknown");
    mandatoryReasons.push("practical_fit_unknown");
  }
  if (practicalEval.mandatoryUnclearHybrid) {
    reviewReasons.push("unclear_hybrid_office_access");
    mandatoryReasons.push("unclear_hybrid_office_access");
  }

  let outcome: MatchOutcome;
  if (!postingIsComplete) {
    outcome = "incomplete";
    reviewReasons.push("posting_incomplete");
  } else {
    const statuses = [skillsStatus, interestsStatus, practicalStatus];
    const ranges = [skillsEval.range, interestsRange, practicalRange];
    const usableCount = ranges.filter((r) => r.applicable && !r.isUnknown).length;
    const passCount = statuses.filter((s) => s === "pass").length;
    const failCount = statuses.filter((s) => s === "fail").length;
    const uncertainCount = statuses.filter((s) => s === "uncertain").length;

    if (usableCount === 0) {
      outcome = "needs_review";
      reviewReasons.push("no_usable_scores");
    } else if (failCount === 0 && uncertainCount === 0 && mandatoryReasons.length === 0) {
      outcome = "match";
    } else if (failCount === 0 && (uncertainCount > 0 || mandatoryReasons.length > 0)) {
      outcome = "needs_review";
      if (uncertainCount > 0) reviewReasons.push("uncertainty_could_change_qualification");
    } else if (failCount === 1 && passCount >= 1 && uncertainCount === 0) {
      outcome = "needs_review";
      reviewReasons.push("single_category_shortfall");
    } else if (interestsStatus === "pass" && skillsStatus === "fail") {
      outcome = "needs_review";
      reviewReasons.push("interests_pass_skills_shortfall");
    } else if (
      uncertainCount > 0 &&
      (
        (failCount === 1 && passCount + uncertainCount >= 1) ||
        (interestsStatus === "uncertain" && skillsStatus === "fail")
      )
    ) {
      outcome = "needs_review";
      reviewReasons.push("uncertainty_could_change_qualification");
    } else {
      outcome = "below_minimums";
    }
  }

  const unseenBenefits = (input.unseenPostedBenefits ?? [])
    .map((b) => b.trim())
    .filter((b) => b.length > 0);

  return {
    outcome,
    skills: skillsResult,
    interests: interestsResult,
    practicalFit: practicalResult,
    strongMismatches,
    unseenBenefits,
    reviewReasons,
  };
}
