import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MATCHING_SETTINGS,
  evaluatePostingMatch,
  formatPgNumeric,
  parseScaledDecimal,
  validatePoolWeights,
  type MatchingSettings,
  type PreferenceRecord,
} from "../src/matching-scoring.ts";

function makePref(
  overrides: Partial<PreferenceRecord> & Pick<PreferenceRecord, "id" | "pool" | "label">,
): PreferenceRecord {
  return {
    criterionKey: null,
    status: "decided",
    preferenceValue: 1,
    multiplier: 1,
    valueType: "qualitative",
    targetValue: null,
    zeroScoreValue: null,
    numericUnit: null,
    categoryRatings: null,
    notes: null,
    sortOrder: 0,
    source: "manual",
    createdAt: "2026-12-18T12:00:00.000Z",
    updatedAt: "2026-12-18T12:00:00.000Z",
    ...overrides,
  };
}

test("parseScaledDecimal accepts up to 4 fractional digits and rejects NaN, Infinity, or excess precision", () => {
  const ok = parseScaledDecimal(0.7, { min: 0, max: 1 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.scaled, 7000n);
    assert.equal(ok.value, 0.7);
    assert.equal(ok.numericString, "0.7000");
  }

  const tiny = parseScaledDecimal(0.0001, { min: 0, max: 1 });
  assert.equal(tiny.ok, true);
  if (tiny.ok) {
    assert.equal(tiny.scaled, 1n);
    assert.equal(tiny.value, 0.0001);
  }

  assert.equal(parseScaledDecimal(Number.NaN, { min: 0, max: 1 }).ok, false);
  assert.equal(parseScaledDecimal(Number.POSITIVE_INFINITY, { min: 0, max: 1 }).ok, false);
  assert.equal(parseScaledDecimal(0.12345, { min: 0, max: 1 }).ok, false);
  assert.equal(parseScaledDecimal(1e-7, { min: 0, max: 1 }).ok, false);
  assert.equal(parseScaledDecimal(1.0001, { min: 0, max: 1 }).ok, false);
  assert.equal(formatPgNumeric("0.7000"), 0.7);
  assert.equal(formatPgNumeric("2.5000"), 2.5);
});

test("validatePoolWeights enforces mild-vs-strong independently per pool and direction", () => {
  const validDifferentPools = validatePoolWeights([
    {
      id: 1,
      pool: "day_to_day",
      label: "TypeScript",
      status: "decided",
      preferenceValue: 0.5,
      multiplier: 3,
    },
    {
      id: 2,
      pool: "role",
      label: "Mentorship",
      status: "decided",
      preferenceValue: 1,
      multiplier: 1,
    },
    {
      id: 3,
      pool: "day_to_day",
      label: "Legacy PHP",
      status: "decided",
      preferenceValue: -1,
      multiplier: 1,
    },
    {
      id: 4,
      pool: "day_to_day",
      label: "On-call",
      status: "decided",
      preferenceValue: -0.5,
      multiplier: 2,
    },
    {
      id: 5,
      pool: "day_to_day",
      label: "Pair programming",
      status: "decided",
      preferenceValue: 0,
      multiplier: 10,
    },
    {
      id: 6,
      pool: "day_to_day",
      label: "Microservices",
      status: "unsure",
      preferenceValue: null,
      multiplier: 10,
    },
    {
      id: 7,
      pool: "day_to_day",
      label: "Muted strong",
      status: "decided",
      preferenceValue: 1,
      multiplier: 0,
    },
  ]);
  assert.equal(validDifferentPools.valid, true);
  assert.deepEqual(validDifferentPools.conflicts, []);

  const conflict = validatePoolWeights([
    {
      id: 10,
      pool: "company_and_team",
      label: "Small team",
      status: "decided",
      preferenceValue: 1,
      multiplier: 1,
    },
    {
      id: 11,
      pool: "company_and_team",
      label: "Flat hierarchy",
      status: "decided",
      preferenceValue: 0.5,
      multiplier: 2.0001,
    },
  ]);
  assert.equal(conflict.valid, false);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(conflict.conflicts[0]?.pool, "company_and_team");
  assert.equal(conflict.conflicts[0]?.direction, "positive");
  assert.equal(conflict.conflicts[0]?.mildPreference.id, 11);
  assert.equal(conflict.conflicts[0]?.strongPreference.id, 10);
  assert.equal(conflict.conflicts[0]?.maxAllowedMultiplier, 2);
});

test("evaluatePostingMatch computes exact skills scores, rounding, recalculation examples, and boundary checks", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };

  // Recalculation example 1 (docs/matching.md):
  // 1 essential full (2.0) + 1 bonus gap (1.0) => 2/3 = 0.6667 (< 0.7 -> fail).
  // Raising essentialSkillWeight to 3.0 => 3/4 = 0.75 (>= 0.7 -> pass).
  const res1 = evaluatePostingMatch(settings, [], {
    skills: [
      { name: "TypeScript", importance: "essential", match: "full" },
      { name: "Docker", importance: "bonus", match: "gap" },
    ],
  });
  assert.equal(res1.skills.min, 0.6667);
  assert.equal(res1.skills.max, 0.6667);
  assert.equal(res1.skills.value, 0.6667);
  assert.equal(res1.skills.status, "fail");
  assert.equal(res1.outcome, "below_minimums");

  const res1Updated = evaluatePostingMatch(
    { ...settings, essentialSkillWeight: 3 },
    [],
    {
      skills: [
        { name: "TypeScript", importance: "essential", match: "full" },
        { name: "Docker", importance: "bonus", match: "gap" },
      ],
    },
  );
  assert.equal(res1Updated.skills.value, 0.75);
  assert.equal(res1Updated.skills.status, "pass");
  assert.equal(res1Updated.outcome, "match");

  // Recalculation example 2 (docs/matching.md):
  // Skills score 0.7000; raising minimum from 0.65 to 0.75 changes match -> needs_review with same score 0.7
  // when another applicable category passes (single-category shortfall).
  const skills07 = [
    { name: "TypeScript", importance: "essential" as const, match: "full" as const }, // 2.0
    { name: "SQL", importance: "essential" as const, match: "full" as const },        // 2.0
    { name: "React", importance: "essential" as const, match: "full" as const },      // 2.0
    { name: "Node", importance: "essential" as const, match: "partial" as const },    // 1.0 (out of 2.0)
    { name: "Rust", importance: "essential" as const, match: "gap" as const },        // 0.0 (out of 2.0)
  ]; // total = 7.0 / 10.0 = 0.7
  const passingInterestPref = makePref({
    id: 1,
    pool: "role",
    label: "Backend APIs",
    preferenceValue: 1,
  });
  const res2Before = evaluatePostingMatch(
    { ...settings, skillsMinimum: 0.65 },
    [passingInterestPref],
    {
      skills: skills07,
      preferenceRatings: [{ preferenceId: 1, fit: "clear_fit" }],
    },
  );
  assert.equal(res2Before.skills.value, 0.7);
  assert.equal(res2Before.outcome, "match");

  const res2After = evaluatePostingMatch(
    { ...settings, skillsMinimum: 0.75 },
    [passingInterestPref],
    {
      skills: skills07,
      preferenceRatings: [{ preferenceId: 1, fit: "clear_fit" }],
    },
  );
  assert.equal(res2After.skills.value, 0.7);
  assert.equal(res2After.skills.status, "fail");
  assert.equal(res2After.outcome, "needs_review");
  assert.ok(res2After.reviewReasons.includes("single_category_shortfall"));

  // With only skills applicable (no other passing category), failing skillsMinimum is below_minimums.
  const res2SoloFail = evaluatePostingMatch(
    { ...settings, skillsMinimum: 0.75 },
    [],
    { skills: skills07 },
  );
  assert.equal(res2SoloFail.skills.value, 0.7);
  assert.equal(res2SoloFail.skills.status, "fail");
  assert.equal(res2SoloFail.outcome, "below_minimums");

  // Exact unrounded comparison: 139.99 / (139.99 + 60.01) = 13999 / 20000 = 0.69995,
  // which rounds half-away-from-zero to 0.7000 for display, yet MUST fail minimum 0.7.
  const unroundedFail = evaluatePostingMatch(
    {
      ...settings,
      skillsMinimum: 0.7,
      essentialSkillWeight: 139.99,
      bonusSkillWeight: 60.01,
    },
    [],
    {
      skills: [
        { name: "TypeScript", importance: "essential", match: "full" },
        { name: "GraphQL", importance: "bonus", match: "gap" },
      ],
    },
  );
  assert.equal(unroundedFail.skills.value, 0.7);
  assert.equal(unroundedFail.skills.status, "fail");
  assert.equal(unroundedFail.outcome, "below_minimums");
});

test("evaluatePostingMatch handles skill deduplication, 0 skills unknown, unknown skill ranges, and incomplete postings", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };

  // Deduplicates case-insensitively (counts TypeScript once)
  const deduped = evaluatePostingMatch(settings, [], {
    skills: [
      { name: "TypeScript", importance: "essential", match: "full" },
      { name: " typescript ", importance: "essential", match: "gap" },
      { name: "SQL", importance: "bonus", match: "full" },
    ],
  });
  assert.equal(deduped.skills.value, 1);

  // 0 assessable skills on complete posting => unknown [0, 1] and needs_review
  const noSkills = evaluatePostingMatch(settings, [], { skills: [] });
  assert.equal(noSkills.skills.isUnknown, true);
  assert.equal(noSkills.skills.min, 0);
  assert.equal(noSkills.skills.max, 1);
  assert.equal(noSkills.skills.status, "uncertain");
  assert.ok(noSkills.reviewReasons.includes("skills_unknown"));
  assert.equal(noSkills.outcome, "needs_review");

  // Unknown skill straddling minimum => needs_review
  const unknownStraddle = evaluatePostingMatch(settings, [], {
    skills: [
      { name: "TypeScript", importance: "essential", match: "full" }, // 2/3
      { name: "GraphQL", importance: "bonus", match: "unknown" },     // 0..1 / 3
    ],
  });
  assert.equal(unknownStraddle.skills.min, 0.6667);
  assert.equal(unknownStraddle.skills.max, 1);
  assert.equal(unknownStraddle.skills.value, null);
  assert.equal(unknownStraddle.skills.status, "uncertain");
  assert.equal(unknownStraddle.outcome, "needs_review");

  // Incomplete posting => incomplete regardless of scores
  const incomplete = evaluatePostingMatch(settings, [], {
    postingIsComplete: false,
    skills: [{ name: "TypeScript", importance: "essential", match: "full" }],
  });
  assert.equal(incomplete.outcome, "incomplete");
});

test("evaluatePostingMatch computes 4-dimension interests weighted average, custom ratings, N/A exclusion, and strong mismatch callouts", () => {
  const settings: MatchingSettings = {
    ...DEFAULT_MATCHING_SETTINGS,
    interestDayToDayWeight: 2,
    interestRoleWeight: 1,
    interestCompanyAndTeamWeight: 1,
    interestIndustryWeight: 0, // excluded even when preferences exist
    interestClearFitRating: 1,
    interestPartialFitRating: 0.6,
    interestMismatchRating: 0.1,
  };

  const prefs: PreferenceRecord[] = [
    // day_to_day: weight 1.0 * 1.0 = 1.0 (clear_fit=1.0), weight 0.5 * 1.0 = 0.5 (partial_fit=0.6)
    // => (1.0*1.0 + 0.5*0.6) / 1.5 = 1.3 / 1.5 = 0.8667
    makePref({ id: 1, pool: "day_to_day", label: "Backend TypeScript", preferenceValue: 1 }),
    makePref({ id: 2, pool: "day_to_day", label: "Automated testing", preferenceValue: 0.5 }),
    // No-preference & multiplier=0 excluded
    makePref({ id: 3, pool: "day_to_day", label: "No pref item", preferenceValue: 0 }),
    makePref({ id: 4, pool: "day_to_day", label: "Zero mult item", preferenceValue: 1, multiplier: 0 }),
    // role: 1.0 * 1.0 = 1.0 (clear_fit=1.0)
    makePref({ id: 5, pool: "role", label: "Feature ownership", preferenceValue: 1 }),
    // company_and_team: strong negative (-1.0) mismatch (0.1) => score 0.1, strongMismatch callout
    makePref({ id: 6, pool: "company_and_team", label: "Heavy on-call", preferenceValue: -1 }),
    // industry: excluded because interestIndustryWeight = 0
    makePref({ id: 7, pool: "industry", label: "Defense", preferenceValue: -1 }),
  ];

  // Overall interests = (2 * (13/15) + 1 * 1 + 1 * 0.1) / (2 + 1 + 1)
  // = (26/15 + 1 + 1/10) / 4 = (52 + 30 + 3) / 120 = 85 / 120 = 17 / 24 = 0.708333... -> 0.7083
  const result = evaluatePostingMatch(settings, prefs, {
    skills: [{ name: "TypeScript", importance: "essential", match: "full" }],
    preferenceRatings: [
      { preferenceId: 1, fit: "clear_fit" },
      { preferenceId: 2, fit: "partial_fit" },
      { preferenceId: 5, fit: "clear_fit" },
      { preferenceId: 6, fit: "mismatch" },
      { preferenceId: 7, fit: "mismatch" },
    ],
  });

  assert.equal(result.interests.dimensions.day_to_day.value, 0.8667);
  assert.equal(result.interests.dimensions.role.value, 1);
  assert.equal(result.interests.dimensions.company_and_team.value, 0.1);
  assert.equal(result.interests.dimensions.industry.status, "not_applicable");
  assert.equal(result.interests.value, 0.7083);
  assert.equal(result.interests.status, "pass");
  assert.equal(result.outcome, "match");
  assert.equal(result.strongMismatches.length, 1);
  assert.equal(result.strongMismatches[0]?.preferenceId, 6);
  assert.equal(result.strongMismatches[0]?.preferenceValue, -1);

  // All interest dimensions excluded => not_applicable
  const noInterests = evaluatePostingMatch(
    { ...DEFAULT_MATCHING_SETTINGS },
    [makePref({ id: 10, pool: "day_to_day", label: "No preference", preferenceValue: 0 })],
    { skills: [{ name: "TypeScript", importance: "essential", match: "full" }] },
  );
  assert.equal(noInterests.interests.status, "not_applicable");
  assert.equal(noInterests.interests.value, null);
  assert.equal(noInterests.outcome, "match");
});

test("evaluatePostingMatch scores numeric criteria, posted salary ranges, and lower-is-better targets", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };
  const salaryPref = makePref({
    id: 20,
    pool: "core_practical",
    label: "Monthly salary",
    criterionKey: "salary",
    preferenceValue: 1,
    valueType: "numeric_range",
    targetValue: 4500,
    zeroScoreValue: 3500,
    numericUnit: "EUR/month",
  });
  const commutePref = makePref({
    id: 21,
    pool: "core_practical",
    label: "Commute time",
    criterionKey: "location_commute",
    preferenceValue: 1,
    valueType: "numeric_range",
    targetValue: 15,
    zeroScoreValue: 45,
    numericUnit: "minutes",
  });

  // Single salary 4000 => 0.5, single commute 15 => 1.0 => avg = 0.75 (pass)
  const single = evaluatePostingMatch(settings, [salaryPref, commutePref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [
      { criterionKey: "salary", numericValue: 4000 },
      { criterionKey: "location_commute", numericValue: 15 },
    ],
  });
  assert.equal(single.practicalFit.value, 0.75);
  assert.equal(single.practicalFit.status, "pass");
  assert.equal(single.outcome, "match");

  // Posted salary range [3800, 4400] with salaryPref alone:
  // 3800 => 0.3, 4400 => 0.9 => straddles 0.7 => needs_review
  const straddlingRange = evaluatePostingMatch(settings, [salaryPref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [{ criterionKey: "salary", numericRange: { low: 3800, high: 4400 } }],
  });
  assert.equal(straddlingRange.practicalFit.min, 0.3);
  assert.equal(straddlingRange.practicalFit.max, 0.9);
  assert.equal(straddlingRange.practicalFit.value, null);
  assert.equal(straddlingRange.practicalFit.status, "uncertain");
  assert.equal(straddlingRange.outcome, "needs_review");

  // Both ends pass [4200, 4800] => [0.7, 1.0] => match
  const passingRange = evaluatePostingMatch(settings, [salaryPref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [{ criterionKey: "salary", numericRange: { low: 4200, high: 4800 } }],
  });
  assert.equal(passingRange.practicalFit.min, 0.7);
  assert.equal(passingRange.practicalFit.max, 1);
  assert.equal(passingRange.practicalFit.status, "pass");
  assert.equal(passingRange.outcome, "match");

  // Both ends fail [3200, 3900] => [0, 0.4] => fail => single shortfall -> needs_review (since skills passed)
  const failingRange = evaluatePostingMatch(settings, [salaryPref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [{ criterionKey: "salary", numericRange: { low: 3200, high: 3900 } }],
  });
  assert.equal(failingRange.practicalFit.min, 0);
  assert.equal(failingRange.practicalFit.max, 0.4);
  assert.equal(failingRange.practicalFit.status, "fail");
  assert.equal(failingRange.outcome, "needs_review");
  assert.ok(failingRange.reviewReasons.includes("single_category_shortfall"));
});

test("evaluatePostingMatch handles unsure-only practical fit, Benefits modes, hybrid office access, and unseen benefits", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };

  // Only practical preference is "unsure" => practicalFit Unknown [0, 1] => needs_review when skills qualify
  const unsureOnly = evaluatePostingMatch(
    settings,
    [makePref({ id: 30, pool: "core_practical", label: "Salary", status: "unsure", preferenceValue: null })],
    { skills: [{ name: "TS", importance: "essential", match: "full" }] },
  );
  assert.equal(unsureOnly.practicalFit.isUnknown, true);
  assert.equal(unsureOnly.practicalFit.min, 0);
  assert.equal(unsureOnly.practicalFit.max, 1);
  assert.equal(unsureOnly.practicalFit.status, "uncertain");
  assert.ok(unsureOnly.reviewReasons.includes("practical_fit_unknown"));
  assert.equal(unsureOnly.outcome, "needs_review");

  // Benefits capped_bonus mode: core N/A => practicalFit stays N/A even with benefits preferences
  const coreNaCapped = evaluatePostingMatch(
    settings,
    [makePref({ id: 31, pool: "benefits", label: "Gym", preferenceValue: 1 })],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      unseenPostedBenefits: ["Bike benefit", "  "],
    },
  );
  assert.equal(coreNaCapped.practicalFit.status, "not_applicable");
  assert.deepEqual(coreNaCapped.unseenBenefits, ["Bike benefit"]);
  assert.equal(coreNaCapped.outcome, "match");

  // Benefits capped_bonus mode: core = 0.65, gym = clear_fit (1.0), maxBonus = 0.10 => min(1, 0.65 + 0.10) = 0.75 (pass!)
  // Unmentioned lunch perk contributes 0 (never Unknown), even if hintsAtUnstatedBenefits is true.
  const coreSalary = makePref({
    id: 32,
    pool: "core_practical",
    label: "Salary",
    criterionKey: "salary",
    preferenceValue: 1,
    valueType: "numeric_range",
    targetValue: 4000,
    zeroScoreValue: 3000,
  });
  const gymBenefit = makePref({ id: 33, pool: "benefits", label: "Gym", preferenceValue: 1 });
  const lunchBenefit = makePref({ id: 34, pool: "benefits", label: "Lunch voucher", preferenceValue: 1 });

  const cappedPass = evaluatePostingMatch(
    settings,
    [coreSalary, gymBenefit, lunchBenefit],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      hintsAtUnstatedBenefits: true,
      preferenceRatings: [
        { criterionKey: "salary", numericValue: 3650 }, // 0.65
        { preferenceId: 33, fit: "clear_fit" },        // 1.0 -> benefits avg = (1 + 0) / 2 = 0.5 -> +0.05 => 0.70!
      ],
    },
  );
  assert.equal(cappedPass.practicalFit.corePractical.value, 0.65);
  assert.equal(cappedPass.practicalFit.benefits.value, 0.5);
  assert.equal(cappedPass.practicalFit.value, 0.7);
  assert.equal(cappedPass.practicalFit.status, "pass");
  assert.deepEqual(cappedPass.strongMismatches, []);
  assert.equal(cappedPass.outcome, "match");

  // Capped at 1.0 when core + bonus exceeds 1.0
  const cappedAtOne = evaluatePostingMatch(
    { ...settings, benefitsMaxBonus: 0.5 },
    [coreSalary, gymBenefit],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      preferenceRatings: [
        { criterionKey: "salary", numericValue: 3900 }, // 0.9
        { preferenceId: 33, fit: "clear_fit" },        // 1.0 * 0.5 = 0.5 -> capped at 1.0
      ],
    },
  );
  assert.equal(cappedAtOne.practicalFit.value, 1);

  // Weighted mode: unmentioned benefits rate 0.0 when hintsAtUnstatedBenefits=false,
  // and Unknown [0, 1] when hintsAtUnstatedBenefits=true.
  const weightedSettings: MatchingSettings = {
    ...settings,
    benefitsMode: "weighted",
    practicalCoreWeight: 1,
    practicalBenefitsWeight: 0.5,
  };
  const weightedNoHint = evaluatePostingMatch(
    weightedSettings,
    [coreSalary, gymBenefit],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      hintsAtUnstatedBenefits: false,
      preferenceRatings: [{ criterionKey: "salary", numericValue: 4000 }], // core=1.0, benefits=0.0 => (1 + 0)/1.5 = 0.6667
    },
  );
  assert.equal(weightedNoHint.practicalFit.benefits.value, 0);
  assert.equal(weightedNoHint.practicalFit.value, 0.6667);
  assert.equal(weightedNoHint.practicalFit.status, "fail");

  const weightedWithHint = evaluatePostingMatch(
    weightedSettings,
    [coreSalary, gymBenefit],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      hintsAtUnstatedBenefits: true,
      preferenceRatings: [{ criterionKey: "salary", numericValue: 4000 }], // core=1.0, benefits=[0,1] => [0.6667, 1.0]
    },
  );
  assert.equal(weightedWithHint.practicalFit.benefits.min, 0);
  assert.equal(weightedWithHint.practicalFit.benefits.max, 1);
  assert.equal(weightedWithHint.practicalFit.min, 0.6667);
  assert.equal(weightedWithHint.practicalFit.max, 1);
  assert.equal(weightedWithHint.practicalFit.status, "uncertain");
  assert.equal(weightedWithHint.outcome, "needs_review");

  // Hybrid office-access policy (user prefers on_site=1.0, hybrid=0.4)
  const workPref = makePref({
    id: 35,
    pool: "core_practical",
    label: "Work arrangement",
    criterionKey: "work_arrangement",
    preferenceValue: 1,
    valueType: "categorical",
    categoryRatings: { on_site: 1, hybrid: 0.4, remote: 0 },
  });
  const hybridConfirmed = evaluatePostingMatch(settings, [workPref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [
      { criterionKey: "work_arrangement", selectedOption: "hybrid", dailyOfficeAccess: "confirmed" },
    ],
  });
  assert.equal(hybridConfirmed.practicalFit.value, 1);
  assert.equal(hybridConfirmed.outcome, "match");

  const hybridUnclearPass = evaluatePostingMatch(
    { ...settings, unclearHybridOfficePolicy: "pass" },
    [workPref],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      preferenceRatings: [
        { criterionKey: "work_arrangement", selectedOption: "hybrid", dailyOfficeAccess: "unclear" },
      ],
    },
  );
  assert.equal(hybridUnclearPass.practicalFit.value, 1);
  assert.equal(hybridUnclearPass.outcome, "match");
  assert.ok(hybridUnclearPass.practicalFit.explanations.some((e) => e.includes("assumed daily office access")));

  const hybridUnclearReview = evaluatePostingMatch(
    { ...settings, unclearHybridOfficePolicy: "needs_review" },
    [workPref],
    {
      skills: [{ name: "TS", importance: "essential", match: "full" }],
      preferenceRatings: [
        { criterionKey: "work_arrangement", selectedOption: "hybrid", dailyOfficeAccess: "unclear" },
      ],
    },
  );
  assert.equal(hybridUnclearReview.practicalFit.min, 0.4);
  assert.equal(hybridUnclearReview.practicalFit.max, 1);
  assert.equal(hybridUnclearReview.practicalFit.status, "uncertain");
  assert.ok(hybridUnclearReview.reviewReasons.includes("unclear_hybrid_office_access"));
  assert.equal(hybridUnclearReview.outcome, "needs_review");
});

test("evaluatePostingMatch applies high-interest exception and multi-failure qualification rules", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };
  const interestPref = makePref({ id: 40, pool: "role", label: "Product engineering", preferenceValue: 1 });
  const practicalPref = makePref({
    id: 41,
    pool: "core_practical",
    label: "Salary",
    criterionKey: "salary",
    preferenceValue: 1,
    valueType: "numeric_range",
    targetValue: 5000,
    zeroScoreValue: 3000,
  });

  // High-interest exception: interests=pass, skills=fail, practicalFit=fail => needs_review
  const highInterest = evaluatePostingMatch(settings, [interestPref, practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "gap" }],
    preferenceRatings: [
      { preferenceId: 40, fit: "clear_fit" },
      { criterionKey: "salary", numericValue: 3500 }, // 0.25 < 0.7
    ],
  });
  assert.equal(highInterest.skills.status, "fail");
  assert.equal(highInterest.interests.status, "pass");
  assert.equal(highInterest.practicalFit.status, "fail");
  assert.equal(highInterest.outcome, "needs_review");
  assert.ok(highInterest.reviewReasons.includes("interests_pass_skills_shortfall"));

  // Two fails without high-interest (interests=fail, skills=fail, practicalFit=pass) => below_minimums
  const twoFails = evaluatePostingMatch(settings, [interestPref, practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "gap" }],
    preferenceRatings: [
      { preferenceId: 40, fit: "mismatch" },
      { criterionKey: "salary", numericValue: 5000 },
    ],
  });
  assert.equal(twoFails.skills.status, "fail");
  assert.equal(twoFails.interests.status, "fail");
  assert.equal(twoFails.practicalFit.status, "pass");
  assert.equal(twoFails.outcome, "below_minimums");
});

test("evaluatePostingMatch handles fail + uncertain combinations monotonically", () => {
  const settings: MatchingSettings = { ...DEFAULT_MATCHING_SETTINGS };
  const interestPref = makePref({ id: 50, pool: "role", label: "Product engineering", preferenceValue: 1 });
  const interestPref2 = makePref({ id: 51, pool: "role", label: "Mentorship", preferenceValue: 1 });
  const practicalPref = makePref({
    id: 52,
    pool: "core_practical",
    label: "Salary",
    criterionKey: "salary",
    preferenceValue: 1,
    valueType: "numeric_range",
    targetValue: 5000,
    zeroScoreValue: 3000,
  });

  // 1. skills=uncertain (0 skills), interests=pass, practical=fail => needs_review
  const s1 = evaluatePostingMatch(settings, [interestPref, practicalPref], {
    skills: [],
    preferenceRatings: [
      { preferenceId: 50, fit: "clear_fit" },
      { criterionKey: "salary", numericValue: 3500 },
    ],
  });
  assert.equal(s1.skills.status, "uncertain");
  assert.equal(s1.interests.status, "pass");
  assert.equal(s1.practicalFit.status, "fail");
  assert.equal(s1.outcome, "needs_review");
  assert.ok(s1.reviewReasons.includes("skills_unknown"));
  assert.ok(s1.reviewReasons.includes("uncertainty_could_change_qualification"));

  // 2. skills=pass, interests=uncertain (straddling min), practical=fail => needs_review
  const s2 = evaluatePostingMatch(settings, [interestPref, interestPref2, practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "full" }],
    preferenceRatings: [
      { preferenceId: 50, fit: "clear_fit" },
      { preferenceId: 51, fit: "unknown" },
      { criterionKey: "salary", numericValue: 3500 },
    ],
  });
  assert.equal(s2.skills.status, "pass");
  assert.equal(s2.interests.status, "uncertain");
  assert.equal(s2.practicalFit.status, "fail");
  assert.equal(s2.outcome, "needs_review");
  assert.ok(s2.reviewReasons.includes("uncertainty_could_change_qualification"));

  // 3. skills=fail, interests=uncertain (straddling min), practical=fail => needs_review (high-interest exception possible)
  const s3 = evaluatePostingMatch(settings, [interestPref, interestPref2, practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "gap" }],
    preferenceRatings: [
      { preferenceId: 50, fit: "clear_fit" },
      { preferenceId: 51, fit: "unknown" },
      { criterionKey: "salary", numericValue: 3500 },
    ],
  });
  assert.equal(s3.skills.status, "fail");
  assert.equal(s3.interests.status, "uncertain");
  assert.equal(s3.practicalFit.status, "fail");
  assert.equal(s3.outcome, "needs_review");
  assert.ok(s3.reviewReasons.includes("uncertainty_could_change_qualification"));

  // 4. skills=fail, interests=fail, practical=uncertain => below_minimums
  const s4 = evaluatePostingMatch(settings, [interestPref, practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "gap" }],
    preferenceRatings: [
      { preferenceId: 50, fit: "mismatch" },
      { criterionKey: "salary", numericRange: { low: 3500, high: 4800 } },
    ],
  });
  assert.equal(s4.skills.status, "fail");
  assert.equal(s4.interests.status, "fail");
  assert.equal(s4.practicalFit.status, "uncertain");
  assert.equal(s4.outcome, "below_minimums");

  // 5. skills=uncertain, interests=fail, practical=fail => below_minimums
  const s5 = evaluatePostingMatch(settings, [interestPref, practicalPref], {
    skills: [],
    preferenceRatings: [
      { preferenceId: 50, fit: "mismatch" },
      { criterionKey: "salary", numericValue: 3500 },
    ],
  });
  assert.equal(s5.skills.status, "uncertain");
  assert.equal(s5.interests.status, "fail");
  assert.equal(s5.practicalFit.status, "fail");
  assert.equal(s5.outcome, "below_minimums");

  // 6. failCount=1, passCount=0, uncertainCount=1 (skills=fail, interests=not_applicable, practical=uncertain) => needs_review
  const s6 = evaluatePostingMatch(settings, [practicalPref], {
    skills: [{ name: "TS", importance: "essential", match: "gap" }],
    preferenceRatings: [{ criterionKey: "salary", numericRange: { low: 3500, high: 4800 } }],
  });
  assert.equal(s6.skills.status, "fail");
  assert.equal(s6.interests.status, "not_applicable");
  assert.equal(s6.practicalFit.status, "uncertain");
  assert.equal(s6.outcome, "needs_review");
  assert.ok(s6.reviewReasons.includes("uncertainty_could_change_qualification"));
});
