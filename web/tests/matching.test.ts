import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INTERVIEW_SECTION_INTROS,
  WEIGHT_HELP,
  applyEssentialBonusRatio,
  buildConfirmPayload,
  buildInterviewSuggestions,
  buildPreferenceDiffRows,
  buildSettingsDiffRows,
  computeEssentialBonusRatio,
  createDefaultMatchingSettings,
  createDefaultPreferenceDraft,
  createInitialInterviewAnswers,
  findConflictingSuggestedPreference,
  fitPresetToMinimum,
  formatWeightConflictMessage,
  formatWeightConflictsSummary,
  fromInterviewDraftPayload,
  getInterviewQuestions,
  getStepsForScope,
  resolveInterviewQuestionId,
  isConfirmInterviewResponse,
  isInterviewDraftPayload,
  isMatchingBundle,
  isMatchingSettings,
  isPreferenceRecord,
  isWeightConflict,
  minimumToFitPreset,
  settingsToDraft,
  shouldAdvanceInterviewOnEnter,
  toInterviewDraftBody,
  validatePreferenceDraft,
  validateSettingsDraft,
  type EnterKeyAdvanceCheck,
  type MatchingSettings,
  type PreferenceRecord,
  type WeightConflict,
} from "../src/matching.ts";

test("createDefaultMatchingSettings matches server defaults and omits timestamps from validated input", () => {
  const defaults = createDefaultMatchingSettings();
  assert.deepEqual(defaults, {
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

  const draft = settingsToDraft(defaults);
  const validated = validateSettingsDraft(draft);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(Object.hasOwn(validated.value, "setupCompletedAt"), false);
    assert.equal(Object.hasOwn(validated.value, "updatedAt"), false);
    assert.equal(validated.value.essentialSkillWeight, 2);
    assert.equal(validated.value.benefitsMode, "capped_bonus");
  }
});

test("fit presets and essential-to-bonus ratio helpers map exact values", () => {
  assert.equal(fitPresetToMinimum("stretch"), 0.5);
  assert.equal(fitPresetToMinimum("solid"), 0.7);
  assert.equal(fitPresetToMinimum("close"), 0.85);
  assert.equal(fitPresetToMinimum("exact"), 1.0);

  assert.equal(minimumToFitPreset(0.5), "stretch");
  assert.equal(minimumToFitPreset(0.7), "solid");
  assert.equal(minimumToFitPreset(0.85), "close");
  assert.equal(minimumToFitPreset(1), "exact");
  assert.equal(minimumToFitPreset(0.72), null);

  assert.equal(computeEssentialBonusRatio(2, 1), 2);
  assert.equal(computeEssentialBonusRatio(3, 1.5), 2);
  assert.equal(computeEssentialBonusRatio(2, 0), null);

  assert.deepEqual(applyEssentialBonusRatio(2.5, 1), {
    essentialSkillWeight: 2.5,
    bonusSkillWeight: 1,
  });
  assert.deepEqual(applyEssentialBonusRatio(2.5, 0), {
    essentialSkillWeight: 2.5,
    bonusSkillWeight: 1,
  });
  assert.deepEqual(applyEssentialBonusRatio(3, 2), {
    essentialSkillWeight: 6,
    bonusSkillWeight: 2,
  });
});

test("validateSettingsDraft rejects invalid decimals, bounds, and ordering constraints", () => {
  const base = settingsToDraft(createDefaultMatchingSettings());

  const invalid = validateSettingsDraft({
    ...base,
    skillsMinimum: "1.2",
    essentialSkillWeight: "0",
    bonusSkillWeight: "0",
    skillFullCredit: "0.4",
    skillPartialCredit: "0.6",
    skillGapCredit: "0.7",
    interestClearFitRating: "0.4",
    interestPartialFitRating: "0.5",
    interestMismatchRating: "0.6",
    benefitsMaxBonus: "0.6",
    interestRoleWeight: "1.12345",
  });

  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.fieldErrors.skillsMinimum);
    assert.ok(invalid.fieldErrors.essentialSkillWeight);
    assert.ok(invalid.fieldErrors.skillPartialCredit);
    assert.ok(invalid.fieldErrors.skillGapCredit);
    assert.ok(invalid.fieldErrors.interestPartialFitRating);
    assert.ok(invalid.fieldErrors.interestMismatchRating);
    assert.ok(invalid.fieldErrors.benefitsMaxBonus);
    assert.ok(invalid.fieldErrors.interestRoleWeight);
  }
});

test("runtime payload guards accept valid matching payloads and reject malformed variants", () => {
  const settings: MatchingSettings = {
    ...createDefaultMatchingSettings(),
    setupCompletedAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  };
  const preference: PreferenceRecord = {
    id: 1,
    pool: "core_practical",
    label: "Base salary",
    criterionKey: "salary",
    status: "decided",
    preferenceValue: 1,
    multiplier: 1.5,
    valueType: "numeric_range",
    targetValue: 4500,
    zeroScoreValue: 3200,
    numericUnit: "EUR/month",
    categoryRatings: null,
    notes: "Gross monthly",
    sortOrder: 0,
    source: "interview",
    createdAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  };
  const conflict: WeightConflict = {
    pool: "day_to_day",
    direction: "positive",
    mildPreference: { id: 2, label: "TypeScript", multiplier: 3 },
    strongPreference: { id: 3, label: "Automated tests", multiplier: 1 },
    maxAllowedMultiplier: 2,
  };
  const draftPayload = {
    draft: {
      version: 1,
      scope: "full",
      currentStep: "interests",
      answers: { skillsPreset: "solid" },
    },
    updatedAt: "2026-12-18T10:05:00.000Z",
  };

  assert.equal(isMatchingSettings(settings), true);
  assert.equal(isPreferenceRecord(preference), true);
  assert.equal(isWeightConflict(conflict), true);
  assert.equal(isInterviewDraftPayload(draftPayload), true);
  assert.equal(
    isInterviewDraftPayload({
      draft: { version: 1, scope: "weights", currentStep: "weights", answers: {} },
      updatedAt: "2026-12-18T10:05:00.000Z",
    }),
    true,
  );
  assert.equal(
    isMatchingBundle({ settings, preferences: [preference], interviewDraft: draftPayload }),
    true,
  );
  assert.equal(
    isConfirmInterviewResponse({ settings, preferences: [preference], interviewDraft: null }),
    true,
  );

  assert.equal(isMatchingSettings({ ...settings, benefitsMode: "invalid" }), false);
  assert.equal(isMatchingSettings({ ...settings, skillsMinimum: Number.NaN }), false);
  assert.equal(
    isPreferenceRecord({ ...preference, status: "unsure", preferenceValue: 0.5 }),
    false,
  );
  assert.equal(
    isPreferenceRecord({ ...preference, status: "decided", preferenceValue: null }),
    false,
  );
  assert.equal(isWeightConflict({ ...conflict, maxAllowedMultiplier: -1 }), false);
  assert.equal(
    isInterviewDraftPayload({
      draft: { version: 2, scope: "full", currentStep: "skills", answers: {} },
      updatedAt: "2026-12-18T10:05:00.000Z",
    }),
    false,
  );
});

test("validatePreferenceDraft supports qualitative, numeric_range, categorical, unsure, and pool restrictions", () => {
  const qual = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("day_to_day"),
    label: "  Automated testing  ",
    status: "decided",
    preferenceValue: "1",
    multiplier: "1.5",
    notes: "  CI & unit tests  ",
  });
  assert.deepEqual(qual, {
    ok: true,
    value: {
      pool: "day_to_day",
      label: "Automated testing",
      criterionKey: null,
      status: "decided",
      preferenceValue: 1,
      multiplier: 1.5,
      valueType: "qualitative",
      targetValue: null,
      zeroScoreValue: null,
      numericUnit: null,
      categoryRatings: null,
      notes: "CI & unit tests",
      sortOrder: 0,
      source: "manual",
    },
  });

  const unsureNumeric = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("core_practical"),
    label: "Commute time",
    criterionKey: "location_commute",
    status: "unsure",
    preferenceValue: "0.5",
    multiplier: "1",
    valueType: "numeric_range",
    targetValue: "",
    zeroScoreValue: "",
    numericUnit: "minutes",
  });
  assert.equal(unsureNumeric.ok, true);
  if (unsureNumeric.ok) {
    assert.equal(unsureNumeric.value.status, "unsure");
    assert.equal(unsureNumeric.value.preferenceValue, null);
    assert.equal(unsureNumeric.value.targetValue, null);
    assert.equal(unsureNumeric.value.zeroScoreValue, null);
  }

  const categorical = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("core_practical"),
    label: "Work arrangement",
    criterionKey: "work_arrangement",
    status: "decided",
    preferenceValue: "1",
    multiplier: "1",
    valueType: "categorical",
    categoryRatingRows: [
      { key: "remote", rating: "1" },
      { key: "hybrid", rating: "0.7" },
      { key: "on_site", rating: "0.2" },
    ],
  });
  assert.equal(categorical.ok, true);
  if (categorical.ok) {
    assert.deepEqual(categorical.value.categoryRatings, {
      remote: 1,
      hybrid: 0.7,
      on_site: 0.2,
    });
  }

  const badInterestNumeric = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("role"),
    label: "Salary",
    status: "decided",
    preferenceValue: "1",
    valueType: "numeric_range",
    targetValue: "4500",
    zeroScoreValue: "3000",
  });
  assert.equal(badInterestNumeric.ok, false);
  if (!badInterestNumeric.ok) {
    assert.ok(badInterestNumeric.fieldErrors.valueType);
  }

  const badNumericEqual = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("core_practical"),
    label: "Salary",
    status: "decided",
    preferenceValue: "1",
    valueType: "numeric_range",
    targetValue: "4000",
    zeroScoreValue: "4000",
  });
  assert.equal(badNumericEqual.ok, false);
  if (!badNumericEqual.ok) {
    assert.ok(badNumericEqual.fieldErrors.zeroScoreValue);
  }

  const badNumericMissing = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("core_practical"),
    label: "Salary",
    status: "decided",
    preferenceValue: "0.5",
    valueType: "numeric_range",
    targetValue: "",
    zeroScoreValue: "",
  });
  assert.equal(badNumericMissing.ok, false);
  if (!badNumericMissing.ok) {
    assert.ok(badNumericMissing.fieldErrors.targetValue);
    assert.ok(badNumericMissing.fieldErrors.zeroScoreValue);
  }

  const badCategorical = validatePreferenceDraft({
    ...createDefaultPreferenceDraft("core_practical"),
    label: "Contract type",
    status: "decided",
    preferenceValue: "0.5",
    valueType: "categorical",
    categoryRatingRows: [{ key: "Invalid Key", rating: "1.5" }],
  });
  assert.equal(badCategorical.ok, false);
  if (!badCategorical.ok) {
    assert.ok(badCategorical.fieldErrors.categoryRatings);
  }
});

test("formatWeightConflictMessage and formatWeightConflictsSummary highlight items and maxAllowedMultiplier", () => {
  const conflict: WeightConflict = {
    pool: "day_to_day",
    direction: "positive",
    mildPreference: { id: 2, label: "TypeScript", multiplier: 3 },
    strongPreference: { id: 3, label: "Automated tests", multiplier: 1 },
    maxAllowedMultiplier: 2,
  };
  const msg = formatWeightConflictMessage(conflict);
  assert.match(msg, /Day-to-day work/);
  assert.match(msg, /TypeScript/);
  assert.match(msg, /Automated tests/);
  assert.match(msg, /2/);

  const summary = formatWeightConflictsSummary([conflict]);
  assert.match(summary, /Day-to-day work/);
  assert.match(summary, /Max allowed multiplier: 2/);
});

test("getStepsForScope returns full and standalone category/weights interview steps", () => {
  assert.deepEqual(getStepsForScope("full"), ["interests", "practical_fit", "weights", "review"]);
  assert.deepEqual(getStepsForScope("interests"), ["interests", "review"]);
  assert.deepEqual(getStepsForScope("practical_fit"), ["practical_fit", "review"]);
  assert.deepEqual(getStepsForScope("weights"), ["weights", "review"]);
  assert.deepEqual(getStepsForScope("skills"), ["skills", "review"]);
});

test("buildInterviewSuggestions maps presets, deeper unsure follow-ups, dimension weights, and existing preference IDs", () => {
  const currentSettings = createDefaultMatchingSettings();
  const existingSalary: PreferenceRecord = {
    id: 42,
    pool: "core_practical",
    label: "Base salary",
    criterionKey: "salary",
    status: "decided",
    preferenceValue: 1,
    multiplier: 1,
    valueType: "numeric_range",
    targetValue: 3800,
    zeroScoreValue: 2800,
    numericUnit: "EUR/month",
    categoryRatings: null,
    notes: null,
    sortOrder: 0,
    source: "interview",
    createdAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  };

  const answers = createInitialInterviewAnswers("full");
  answers.skillsPreset = "unsure";
  answers.skillsFollowupStrictness = "flexible";
  answers.skillsFollowupPartial = "generous";
  answers.skillsRatio = 1.5;

  answers.interestsPreset = "close";
  answers.dimensionDayToDay = "high";
  answers.dimensionRole = "medium";
  answers.dimensionCompany = "high";
  answers.dimensionIndustry = "low";
  answers.scaleResponses.ui_pages = "1";
  answers.scaleResponses.mentorship = "1";
  answers.scaleResponses.sole_dev = "-0.5";
  answers.scaleResponses.legacy_maintenance = "unsure";

  answers.practicalPreset = "stretch";
  answers.salaryScale = "1";
  answers.salaryTarget = "4200";
  answers.salaryZero = "3000";
  answers.salaryUnit = "EUR/month";
  answers.workArrangementChoice = "onsite_preferred";
  answers.workArrangementScale = "0.5";
  answers.unclearHybridOfficePolicy = "needs_review";
  answers.benefitsMode = "weighted";
  answers.benefitsMaxBonus = "0.15";
  answers.practicalCoreWeight = "1.2";
  answers.practicalBenefitsWeight = "0.4";
  answers.scaleResponses.benefit_learning = "0.5";

  const result = buildInterviewSuggestions(answers, "full", currentSettings, [existingSalary]);

  assert.equal(result.suggestedSettings.skillsMinimum, 0.55);
  assert.equal(result.suggestedSettings.essentialSkillWeight, 1.5);
  assert.equal(result.suggestedSettings.skillPartialCredit, 0.7);
  assert.equal(result.suggestedSettings.interestsMinimum, 0.85);
  assert.equal(result.suggestedSettings.interestDayToDayWeight, 1.5);
  assert.equal(result.suggestedSettings.interestIndustryWeight, 0.5);
  assert.equal(result.suggestedSettings.practicalFitMinimum, 0.5);
  assert.equal(result.suggestedSettings.benefitsMode, "weighted");
  assert.equal(result.suggestedSettings.practicalCoreWeight, 1.2);
  assert.equal(result.suggestedSettings.practicalBenefitsWeight, 0.4);
  assert.equal(result.suggestedSettings.unclearHybridOfficePolicy, "needs_review");

  assert.ok(result.explanations.skillsMinimum);
  assert.ok(result.explanations.interestsMinimum);
  assert.ok(result.explanations.practicalFitMinimum);

  const salaryPref = result.suggestedPreferences.find((p) => p.input.criterionKey === "salary");
  assert.ok(salaryPref);
  assert.equal(salaryPref.existingId, 42);
  assert.equal(salaryPref.input.valueType, "numeric_range");
  assert.equal(salaryPref.input.targetValue, 4200);
  assert.equal(salaryPref.input.zeroScoreValue, 3000);
  assert.equal(salaryPref.input.source, "interview");

  const unsurePref = result.suggestedPreferences.find((p) => p.key === "legacy_maintenance");
  assert.ok(unsurePref);
  assert.equal(unsurePref.input.status, "unsure");
  assert.equal(unsurePref.input.preferenceValue, null);

  const workArrPref = result.suggestedPreferences.find((p) => p.input.criterionKey === "work_arrangement");
  assert.ok(workArrPref);
  assert.equal(workArrPref.input.valueType, "categorical");
  assert.equal(workArrPref.input.categoryRatings?.on_site, 1);

  // Scoped "weights" re-interview includes all thresholds/weights and zero preferences.
  const weightsOnly = buildInterviewSuggestions(answers, "weights", currentSettings, [existingSalary]);
  assert.equal(weightsOnly.suggestedSettings.skillsMinimum, 0.55);
  assert.equal(weightsOnly.suggestedSettings.interestsMinimum, 0.85);
  assert.equal(weightsOnly.suggestedSettings.practicalFitMinimum, 0.5);
  assert.equal(weightsOnly.suggestedSettings.interestDayToDayWeight, 1.5);
  assert.equal(weightsOnly.suggestedSettings.benefitsMode, "weighted");
  assert.equal(weightsOnly.suggestedSettings.practicalCoreWeight, 1.2);
  assert.equal(weightsOnly.suggestedSettings.practicalBenefitsWeight, 0.4);
  assert.equal(weightsOnly.suggestedPreferences.length, 0);

  // Scoped "interests" re-interview only includes interest preferences (no threshold/weight settings).
  const interestsOnly = buildInterviewSuggestions(answers, "interests", currentSettings, [existingSalary]);
  assert.deepEqual(interestsOnly.suggestedSettings, {});
  assert.equal(interestsOnly.suggestedPreferences.every((p) => p.input.pool !== "core_practical" && p.input.pool !== "benefits"), true);
  assert.equal(interestsOnly.suggestedPreferences.length, 4);

  // Scoped "practical_fit" re-interview excludes thresholds and benefitsMode settings.
  const practicalOnly = buildInterviewSuggestions(answers, "practical_fit", currentSettings, [existingSalary]);
  assert.equal(practicalOnly.suggestedSettings.practicalFitMinimum, undefined);
  assert.equal(practicalOnly.suggestedSettings.benefitsMode, undefined);
  assert.equal(practicalOnly.suggestedSettings.unclearHybridOfficePolicy, "needs_review");
  assert.ok(practicalOnly.suggestedPreferences.some((p) => p.key === "salary"));

  // Legacy "skills" scope still suggests only skills settings.
  const skillsOnly = buildInterviewSuggestions(answers, "skills", currentSettings, [existingSalary]);
  assert.equal(skillsOnly.suggestedSettings.skillsMinimum, 0.55);
  assert.equal(skillsOnly.suggestedSettings.interestsMinimum, undefined);
  assert.equal(skillsOnly.suggestedSettings.practicalFitMinimum, undefined);
  assert.equal(skillsOnly.suggestedPreferences.length, 0);
});

test("side-by-side diff helpers, confirm payload builder, and draft serialization preserve only selected items and depth <= 6", () => {
  const currentSettings = createDefaultMatchingSettings();
  const answers = createInitialInterviewAnswers("full");
  answers.interestsPreset = "close";
  answers.dimensionDayToDay = "high";
  answers.scaleResponses.ui_pages = "1";
  answers.scaleResponses.mentorship = "0.5";

  const suggestions = buildInterviewSuggestions(answers, "full", currentSettings, []);
  const settingRows = buildSettingsDiffRows(
    currentSettings,
    suggestions.suggestedSettings,
    suggestions.explanations,
  );
  const interestsMinRow = settingRows.find((r) => r.field === "interestsMinimum");
  assert.ok(interestsMinRow);
  assert.equal(interestsMinRow.currentDisplay, "0.7");
  assert.equal(interestsMinRow.suggestedDisplay, "0.85");
  assert.equal(interestsMinRow.changed, true);

  const prefRows = buildPreferenceDiffRows([], suggestions.suggestedPreferences);
  assert.equal(prefRows.length, 2);
  assert.equal(prefRows[0].changeType, "new");

  const confirmBody = buildConfirmPayload(
    new Set(["interestsMinimum"]),
    suggestions.suggestedSettings,
    new Set(["ui_pages"]),
    suggestions.suggestedPreferences,
  );
  assert.deepEqual(confirmBody.settings, { interestsMinimum: 0.85 });
  assert.equal(confirmBody.preferences?.upsert.length, 1);
  assert.equal(confirmBody.preferences?.upsert[0].pool, "day_to_day");

  const draftBody = toInterviewDraftBody("weights", "weights", answers, "interests_dimensions");
  assert.equal(draftBody.version, 1);
  assert.equal(draftBody.scope, "weights");
  assert.equal(draftBody.currentStep, "weights");

  const restored = fromInterviewDraftPayload({
    draft: draftBody,
    updatedAt: "2026-12-18T11:00:00.000Z",
  });
  assert.equal(restored.scope, "weights");
  assert.equal(restored.currentStep, "weights");
  assert.equal(restored.currentQuestionId, "interests_dimensions");
  assert.equal(restored.answers.interestsPreset, "close");
  assert.equal(restored.answers.scaleResponses.ui_pages, "1");
});

test("buildInterviewSuggestions preserves valid numeric_range bounds on unsure/0 answers and falls back when bounds are invalid", () => {
  const currentSettings = createDefaultMatchingSettings();
  const existingSalary: PreferenceRecord = {
    id: 42,
    pool: "core_practical",
    label: "Base salary",
    criterionKey: "salary",
    status: "decided",
    preferenceValue: 1,
    multiplier: 1,
    valueType: "numeric_range",
    targetValue: 4000,
    zeroScoreValue: 3000,
    numericUnit: "EUR/month",
    categoryRatings: null,
    notes: null,
    sortOrder: 0,
    source: "interview",
    createdAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  };

  // Case 1: scale is "0" (No preference) with valid bounds -> keeps bounds so Review can activate safely.
  const noPrefAnswers = createInitialInterviewAnswers("practical_fit");
  noPrefAnswers.salaryScale = "0";
  noPrefAnswers.salaryTarget = "4500";
  noPrefAnswers.salaryZero = "3200";
  const noPrefRes = buildInterviewSuggestions(noPrefAnswers, "practical_fit", currentSettings, []);
  const noPrefSalary = noPrefRes.suggestedPreferences.find((p) => p.key === "salary");
  assert.ok(noPrefSalary);
  assert.equal(noPrefSalary.input.status, "decided");
  assert.equal(noPrefSalary.input.preferenceValue, 0);
  assert.equal(noPrefSalary.input.targetValue, 4500);
  assert.equal(noPrefSalary.input.zeroScoreValue, 3200);

  // Case 2: active scale with equal bounds and no existing preference -> downgrades to unsure with null bounds.
  const badBoundsAnswers = createInitialInterviewAnswers("practical_fit");
  badBoundsAnswers.commuteScale = "1";
  badBoundsAnswers.commuteTarget = "30";
  badBoundsAnswers.commuteZero = "30";
  const badBoundsRes = buildInterviewSuggestions(badBoundsAnswers, "practical_fit", currentSettings, []);
  const badCommute = badBoundsRes.suggestedPreferences.find((p) => p.key === "location_commute");
  assert.ok(badCommute);
  assert.equal(badCommute.input.status, "unsure");
  assert.equal(badCommute.input.preferenceValue, null);
  assert.equal(badCommute.input.targetValue, null);
  assert.equal(badCommute.input.zeroScoreValue, null);

  // Case 3: unsure scale with invalid draft bounds falls back to existing valid bounds if present.
  const fallbackAnswers = createInitialInterviewAnswers("practical_fit");
  fallbackAnswers.salaryScale = "unsure";
  fallbackAnswers.salaryTarget = "3500";
  fallbackAnswers.salaryZero = "3500";
  const fallbackRes = buildInterviewSuggestions(
    fallbackAnswers,
    "practical_fit",
    currentSettings,
    [existingSalary],
  );
  const fallbackSalary = fallbackRes.suggestedPreferences.find((p) => p.key === "salary");
  assert.ok(fallbackSalary);
  assert.equal(fallbackSalary.input.status, "unsure");
  assert.equal(fallbackSalary.input.targetValue, 4000);
  assert.equal(fallbackSalary.input.zeroScoreValue, 3000);
});

test("findConflictingSuggestedPreference matches existing IDs and rolled-back new preference IDs", () => {
  const existingItem = {
    key: "existing_pref",
    existingId: 10,
    reason: "existing",
    input: {
      pool: "role" as const,
      label: "Updated mentorship label",
      criterionKey: null,
      status: "decided" as const,
      preferenceValue: 0.5 as const,
      multiplier: 3,
      valueType: "qualitative" as const,
      targetValue: null,
      zeroScoreValue: null,
      numericUnit: null,
      categoryRatings: null,
      notes: null,
      sortOrder: 0,
      source: "interview" as const,
    },
  };
  const newItem = {
    key: "new_pref",
    existingId: null,
    reason: "new",
    input: {
      pool: "day_to_day" as const,
      label: "Pair programming",
      criterionKey: null,
      status: "decided" as const,
      preferenceValue: 0.5 as const,
      multiplier: 3,
      valueType: "qualitative" as const,
      targetValue: null,
      zeroScoreValue: null,
      numericUnit: null,
      categoryRatings: null,
      notes: null,
      sortOrder: 0,
      source: "interview" as const,
    },
  };
  const suggestions = [existingItem, newItem];

  // 1. Existing preference matched by existingId even when label changed
  const existingConflict: WeightConflict = {
    pool: "role",
    direction: "positive",
    mildPreference: { id: 10, label: "Old label", multiplier: 3 },
    strongPreference: { id: 5, label: "Autonomy", multiplier: 1 },
    maxAllowedMultiplier: 2,
  };
  assert.equal(findConflictingSuggestedPreference(suggestions, existingConflict)?.key, "existing_pref");

  // 2. New preference matched by (pool, case-insensitive label) when server returned a rolled-back sequence ID
  const newConflictWithTempId: WeightConflict = {
    pool: "day_to_day",
    direction: "positive",
    mildPreference: { id: 42, label: "  pair programming ", multiplier: 3 },
    strongPreference: { id: 7, label: "Backend APIs", multiplier: 1 },
    maxAllowedMultiplier: 2,
  };
  assert.equal(findConflictingSuggestedPreference(suggestions, newConflictWithTempId)?.key, "new_pref");

  // 3. Unmatched conflict returns undefined
  const unmatchedConflict: WeightConflict = {
    pool: "industry",
    direction: "negative",
    mildPreference: { id: 99, label: "Crypto", multiplier: 3 },
    strongPreference: { id: 8, label: "Gambling", multiplier: 1 },
    maxAllowedMultiplier: 2,
  };
  assert.equal(findConflictingSuggestedPreference(suggestions, unmatchedConflict), undefined);
});

test("getInterviewQuestions includes section intros, separates Weights & thresholds, and persists exact question in draft", () => {
  const weightsAnswers = createInitialInterviewAnswers("weights");
  const weightsQuestions = getInterviewQuestions("weights", weightsAnswers);
  assert.deepEqual(
    weightsQuestions.map((q) => q.id),
    [
      "intro:weights",
      "skills_preset",
      "skills_tuning",
      "interests_preset",
      "interests_dimensions",
      "practical_preset",
      "practical_benefits_mode",
      "review",
    ],
  );
  assert.equal(weightsQuestions[0].kind, "intro");
  assert.equal(weightsQuestions[weightsQuestions.length - 1].kind, "review");

  // Conditional unsure follow-ups appear inside weights section only when preset === "unsure".
  weightsAnswers.interestsPreset = "unsure";
  weightsAnswers.practicalPreset = "unsure";
  const unsureWeightsIds = getInterviewQuestions("weights", weightsAnswers).map((q) => q.id);
  assert.equal(unsureWeightsIds.includes("interests_unsure_followup"), true);
  assert.equal(unsureWeightsIds.includes("practical_unsure_followup"), true);

  // Interests and Practical fit sections contain intros + preference questions only (no threshold/weight questions).
  const interestsAnswers = createInitialInterviewAnswers("interests");
  const interestsIds = getInterviewQuestions("interests", interestsAnswers).map((q) => q.id);
  assert.equal(interestsIds[0], "intro:interests");
  assert.equal(interestsIds.includes("interests_preset"), false);
  assert.equal(interestsIds.includes("interests_dimensions"), false);
  assert.equal(interestsIds.includes("interest_q:ui_pages"), true);

  const practicalAnswers = createInitialInterviewAnswers("practical_fit");
  const practicalIds = getInterviewQuestions("practical_fit", practicalAnswers).map((q) => q.id);
  assert.equal(practicalIds[0], "intro:practical_fit");
  assert.equal(practicalIds.includes("practical_preset"), false);
  assert.equal(practicalIds.includes("practical_benefits_mode"), false);
  assert.equal(practicalIds.includes("practical_salary"), true);

  // Legacy skills scope starts with intro:skills followed by skills questions.
  const skillsAnswers = createInitialInterviewAnswers("skills");
  assert.deepEqual(
    getInterviewQuestions("skills", skillsAnswers).map((q) => q.id),
    ["intro:skills", "skills_preset", "skills_tuning", "review"],
  );

  // Exact-question draft round-trip including practicalCoreWeight/practicalBenefitsWeight.
  const fullAnswers = createInitialInterviewAnswers("full");
  fullAnswers.practicalPreset = "unsure";
  fullAnswers.practicalCoreWeight = "1.5";
  fullAnswers.practicalBenefitsWeight = "0.5";
  const targetQuestionId = "practical_commute";
  const body = toInterviewDraftBody("full", "practical_fit", fullAnswers, targetQuestionId);
  assert.equal(body.answers.currentQuestionId, targetQuestionId);

  const restored = fromInterviewDraftPayload({
    draft: body,
    updatedAt: "2026-12-19T12:00:00.000Z",
  });
  assert.equal(restored.scope, "full");
  assert.equal(restored.currentStep, "practical_fit");
  assert.equal(restored.currentQuestionId, targetQuestionId);
  assert.equal(restored.answers.practicalCoreWeight, "1.5");
  assert.equal(restored.answers.practicalBenefitsWeight, "0.5");

  // Legacy draft without currentQuestionId falls back to the section intro of currentStep.
  const legacyBody = toInterviewDraftBody("full", "interests", fullAnswers);
  assert.equal(legacyBody.answers.currentQuestionId, undefined);
  const legacyRestored = fromInterviewDraftPayload({
    draft: legacyBody,
    updatedAt: "2026-12-19T12:00:00.000Z",
  });
  assert.equal(legacyRestored.currentStep, "interests");
  assert.equal(legacyRestored.currentQuestionId, "intro:interests");

  // Unknown question ID falls back safely to section start.
  assert.equal(
    resolveInterviewQuestionId("full", "practical_fit", fullAnswers, "removed_question"),
    "intro:practical_fit",
  );
});

test("shouldAdvanceInterviewOnEnter advances safely on body, inputs, and closed select while ignoring textarea, open select, buttons, review, and modifiers", () => {
  const baseCheck: EnterKeyAdvanceCheck = {
    key: "Enter",
    repeat: false,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
    disabled: false,
    isReview: false,
    targetTagName: "BODY",
    targetRole: null,
    targetInputType: null,
    isOpenSelect: false,
    isContentEditable: false,
    insideActionElement: false,
    insideInterviewOrBody: true,
  };

  assert.equal(shouldAdvanceInterviewOnEnter(baseCheck), true);
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "DIV", targetRole: "tabpanel" }),
    true,
  );
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "SELECT", isOpenSelect: false }),
    true,
  );
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "INPUT", targetInputType: "radio" }),
    true,
  );
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "INPUT", targetInputType: "number" }),
    true,
  );
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "INPUT", targetInputType: "text" }),
    true,
  );
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "INPUT", targetInputType: "range" }),
    true,
  );

  // Ignored interactive targets
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "TEXTAREA" }), false);
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "SELECT", isOpenSelect: true }),
    false,
  );
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "BUTTON" }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "A" }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, insideActionElement: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, targetRole: "button" }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, targetRole: "combobox" }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, isContentEditable: true }), false);
  assert.equal(
    shouldAdvanceInterviewOnEnter({ ...baseCheck, targetTagName: "INPUT", targetInputType: "checkbox" }),
    false,
  );

  // Ignored states & keys
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, key: "Space" }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, repeat: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, shiftKey: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, ctrlKey: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, metaKey: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, isComposing: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, defaultPrevented: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, disabled: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, isReview: true }), false);
  assert.equal(shouldAdvanceInterviewOnEnter({ ...baseCheck, insideInterviewOrBody: false }), false);
});

test("section intros and weight help entries provide concise copy and examples", () => {
  for (const intro of Object.values(INTERVIEW_SECTION_INTROS)) {
    assert.ok(intro.title.trim().length > 0);
    assert.ok(intro.configures.trim().length > 0);
    assert.ok(intro.affectsMatching.trim().length > 0);
    assert.ok(intro.topics.length >= 3);
  }
  for (const help of Object.values(WEIGHT_HELP)) {
    assert.ok(help.label.trim().length > 0);
    assert.ok(help.summary.trim().length > 0);
    assert.ok(help.details.trim().length > 0);
    assert.ok(help.example.trim().length > 0);
  }
});
