import assert from "node:assert/strict";
import { test } from "node:test";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

const accounts = new Map<string, ReturnType<typeof createFictionalAccount>>();
function getAccount(username: string, email: string) {
  let account = accounts.get(username);
  if (!account) {
    account = createFictionalAccount(username, email);
    accounts.set(username, account);
  }
  return account;
}

async function signInAs(username: string, email: string): Promise<string> {
  const { password } = await getAccount(username, email);
  const response = await fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    body: JSON.stringify({ identifier: username, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 204);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie);
  return setCookie.split(";", 1)[0];
}

function apiRequest(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: string;
    contentType?: string | null;
    requestOrigin?: string | null;
    secFetchSite?: string;
  } = {},
) {
  const headers = new Headers();
  if (options.cookie) headers.set("Cookie", options.cookie);
  const method = options.method ?? "GET";
  if (options.body !== undefined) {
    const contentType = options.contentType === undefined ? "application/json" : options.contentType;
    if (contentType !== null) headers.set("Content-Type", contentType);
  }
  if (method !== "GET") {
    const requestOrigin = options.requestOrigin === undefined ? origin : options.requestOrigin;
    if (requestOrigin !== null) headers.set("Origin", requestOrigin);
    if (options.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", options.secFetchSite);
  }

  return fetch(`${origin}${path}`, {
    method,
    headers,
    body: options.body,
    signal: AbortSignal.timeout(5000),
  });
}

function assertSecurityHeaders(headers: Headers) {
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
}

test("matching API enforces auth, CSRF, content-type, payload size, and method checks", async () => {
  const cookie = await signInAs("fictional-match-sec-1", "fictional-match-sec-1@example.test");

  const unauth = await apiRequest("/api/matching");
  assert.equal(unauth.status, 401);
  assertSecurityHeaders(unauth.headers);

  const unauthBadPool = await apiRequest("/api/matching/preferences?pool=invalid");
  assert.equal(unauthBadPool.status, 401);
  assertSecurityHeaders(unauthBadPool.headers);

  const csrfCrossOrigin = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ skillsMinimum: 0.7 }),
    requestOrigin: "https://evil.example.test",
  });
  assert.equal(csrfCrossOrigin.status, 403);

  const csrfCrossSite = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ skillsMinimum: 0.7 }),
    secFetchSite: "cross-site",
  });
  assert.equal(csrfCrossSite.status, 403);

  const wrongType = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    contentType: "text/plain",
    body: "{}",
  });
  assert.equal(wrongType.status, 415);

  const tooLarge = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "full",
      currentStep: 1,
      answers: { blob: "a".repeat(70000) },
    }),
  });
  assert.equal(tooLarge.status, 413);

  const badMethod = await apiRequest("/api/matching", {
    method: "POST",
    cookie,
    body: "{}",
  });
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.get("allow"), "GET");

  const signOut = await fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: origin, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(signOut.status, 204);

  const revoked = await apiRequest("/api/matching", { cookie });
  assert.equal(revoked.status, 401);
});

test("matching settings returns virtual defaults and validates bounds, precision, and cross-field ordering", async () => {
  const cookie = await signInAs("fictional-match-set-1", "fictional-match-set-1@example.test");

  const initialRes = await apiRequest("/api/matching", { cookie });
  assert.equal(initialRes.status, 200);
  const initial = await initialRes.json() as {
    settings: Record<string, unknown>;
    preferences: unknown[];
    interviewDraft: unknown;
  };
  assert.equal(initial.settings.skillsMinimum, 0.7);
  assert.equal(initial.settings.benefitsMode, "capped_bonus");
  assert.equal(initial.settings.benefitsMaxBonus, 0.1);
  assert.equal(initial.settings.unclearHybridOfficePolicy, "needs_review");
  assert.equal(initial.settings.setupCompletedAt, null);
  assert.equal(initial.settings.updatedAt, null);
  assert.deepEqual(initial.preferences, []);
  assert.equal(initial.interviewDraft, null);

  const updateRes = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      skillsMinimum: 0.75,
      interestsMinimum: 0.65,
      practicalFitMinimum: 0.7,
      essentialSkillWeight: 3,
      bonusSkillWeight: 1,
      skillFullCredit: 1,
      skillPartialCredit: 0.5,
      skillGapCredit: 0,
      interestDayToDayWeight: 1.5,
      interestRoleWeight: 1,
      interestCompanyAndTeamWeight: 1.25,
      interestIndustryWeight: 0.5,
      interestClearFitRating: 1,
      interestPartialFitRating: 0.6,
      interestMismatchRating: 0.1,
      benefitsMode: "weighted",
      benefitsMaxBonus: 0.25,
      practicalCoreWeight: 1,
      practicalBenefitsWeight: 0.3,
      unclearHybridOfficePolicy: "pass",
    }),
  });
  assert.equal(updateRes.status, 200);
  const updated = await updateRes.json() as { settings: Record<string, unknown> };
  assert.equal(updated.settings.skillsMinimum, 0.75);
  assert.equal(updated.settings.benefitsMode, "weighted");
  assert.equal(updated.settings.interestCompanyAndTeamWeight, 1.25);
  assert.equal(updated.settings.unclearHybridOfficePolicy, "pass");
  assert.ok(typeof updated.settings.updatedAt === "string");

  // Reject >4 decimal places
  const tooPrecise = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ skillsMinimum: 0.71234 }),
  });
  assert.equal(tooPrecise.status, 400);

  // Reject inverted skill credits
  const badCredits = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ skillFullCredit: 0.4, skillPartialCredit: 0.5 }),
  });
  assert.equal(badCredits.status, 400);

  // Reject zero skill weights
  const zeroSkillWeights = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ essentialSkillWeight: 0, bonusSkillWeight: 0 }),
  });
  assert.equal(zeroSkillWeights.status, 400);

  // Reject out-of-range benefitsMaxBonus
  const badBonus = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ benefitsMaxBonus: 0.51 }),
  });
  assert.equal(badBonus.status, 400);

  // Reject unknown field on settings
  const unknownField = await apiRequest("/api/matching/settings", {
    method: "PUT",
    cookie,
    body: JSON.stringify({ unexpectedSetting: 1 }),
  });
  assert.equal(unknownField.status, 400);
});

test("preferences CRUD enforces per-pool mild-vs-strong rule, case-folded duplicates, and cross-account isolation", async () => {
  const cookieA = await signInAs("fictional-match-pref-a", "fictional-match-pref-a@example.test");
  const cookieB = await signInAs("fictional-match-pref-b", "fictional-match-pref-b@example.test");

  // Create strong preference in day_to_day (multiplier 1.0)
  const createStrong = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "day_to_day",
      label: "Writing TypeScript",
      status: "decided",
      preferenceValue: 1,
      multiplier: 1,
    }),
  });
  assert.equal(createStrong.status, 201);
  assert.match(createStrong.headers.get("location") ?? "", /^\/api\/matching\/preferences\/\d+$/);

  // Duplicate case-folded label in same pool => 409 DUPLICATE_PREFERENCE
  const dup = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "day_to_day",
      label: "writing typescript",
      status: "decided",
      preferenceValue: 0.5,
    }),
  });
  assert.equal(dup.status, 409);
  const dupBody = await dup.json() as { code?: string };
  assert.equal(dupBody.code, "DUPLICATE_PREFERENCE");

  // Same label in another pool ('role') with mild multiplier 3.0 => succeeds (pools are independent!)
  const createRole = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "role",
      label: "Writing TypeScript",
      status: "decided",
      preferenceValue: 0.5,
      multiplier: 3,
    }),
  });
  assert.equal(createRole.status, 201);

  // Mild preference in day_to_day with multiplier 2.5 (> 2 * 1.0) => 409 WEIGHT_RULE_CONFLICT
  const conflictRes = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "day_to_day",
      label: "Pair programming",
      status: "decided",
      preferenceValue: 0.5,
      multiplier: 2.5,
    }),
  });
  assert.equal(conflictRes.status, 409);
  const conflictBody = await conflictRes.json() as {
    code?: string;
    conflicts?: Array<{ maxAllowedMultiplier: number }>;
  };
  assert.equal(conflictBody.code, "WEIGHT_RULE_CONFLICT");
  assert.equal(conflictBody.conflicts?.[0]?.maxAllowedMultiplier, 2);

  // Create numeric_range salary and categorical work_arrangement in core_practical
  const salaryRes = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "core_practical",
      label: "Monthly salary",
      criterionKey: "salary",
      status: "decided",
      preferenceValue: 1,
      multiplier: 2,
      valueType: "numeric_range",
      targetValue: 4500,
      zeroScoreValue: 3200,
      numericUnit: "EUR/month",
    }),
  });
  assert.equal(salaryRes.status, 201);
  const salaryPref = (await salaryRes.json() as { preference: { id: number } }).preference;

  // Filter by ?pool=core_practical and reject invalid ?pool=skills
  const filtered = await apiRequest("/api/matching/preferences?pool=core_practical", { cookie: cookieA });
  assert.equal(filtered.status, 200);
  const filteredBody = await filtered.json() as { preferences: Array<{ id: number }> };
  assert.equal(filteredBody.preferences.length, 1);
  assert.equal(filteredBody.preferences[0]?.id, salaryPref.id);

  const badFilter = await apiRequest("/api/matching/preferences?pool=skills", { cookie: cookieA });
  assert.equal(badFilter.status, 400);

  // Cross-account IDOR: Account B cannot update or delete Account A's preference -> 404
  const foreignPut = await apiRequest(`/api/matching/preferences/${salaryPref.id}`, {
    method: "PUT",
    cookie: cookieB,
    body: JSON.stringify({
      pool: "core_practical",
      label: "Tampered",
      status: "decided",
      preferenceValue: 1,
    }),
  });
  assert.equal(foreignPut.status, 404);

  const foreignDelete = await apiRequest(`/api/matching/preferences/${salaryPref.id}`, {
    method: "DELETE",
    cookie: cookieB,
  });
  assert.equal(foreignDelete.status, 404);

  // Owner updates and deletes cleanly
  const ownerPut = await apiRequest(`/api/matching/preferences/${salaryPref.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "core_practical",
      label: "Monthly salary",
      criterionKey: "salary",
      status: "decided",
      preferenceValue: 1,
      multiplier: 2,
      valueType: "numeric_range",
      targetValue: 4800,
      zeroScoreValue: 3400,
      numericUnit: "EUR/month",
    }),
  });
  assert.equal(ownerPut.status, 200);

  const ownerDelete = await apiRequest(`/api/matching/preferences/${salaryPref.id}`, {
    method: "DELETE",
    cookie: cookieA,
  });
  assert.equal(ownerDelete.status, 204);
});

test("interview draft save/discard/confirm lifecycle is atomic and leaves matching_settings untouched until confirmed", async () => {
  const cookie = await signInAs("fictional-match-draft-1", "fictional-match-draft-1@example.test");

  // Save & continue later
  const saveDraft = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "full",
      currentStep: 2,
      answers: {
        role: "backend",
        highlights: ["API design"],
      },
    }),
  });
  assert.equal(saveDraft.status, 200);
  const draftPayload = await saveDraft.json() as {
    interviewDraft: { draft: { currentStep: number }; updatedAt: string };
  };
  assert.equal(draftPayload.interviewDraft.draft.currentStep, 2);

  // Settings are still virtual defaults (setupCompletedAt/updatedAt still null)
  const midBundle = await (await apiRequest("/api/matching", { cookie })).json() as {
    settings: { setupCompletedAt: string | null; updatedAt: string | null };
    interviewDraft: { draft: { currentStep: number } } | null;
  };
  assert.equal(midBundle.settings.setupCompletedAt, null);
  assert.equal(midBundle.settings.updatedAt, null);
  assert.equal(midBundle.interviewDraft?.draft.currentStep, 2);

  // Reject oversized nesting depth or invalid version on draft
  const badDraft = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 2,
      scope: "full",
      currentStep: 1,
      answers: {},
    }),
  });
  assert.equal(badDraft.status, 400);

  // Accept dedicated "weights" scope for independent Weights & thresholds draft saves, reject unknown scopes
  const weightsDraftRes = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "weights",
      currentStep: "weights",
      answers: {
        currentQuestionId: "skills_tuning",
        skillsPreset: "close",
        skillsRatio: 2.5,
      },
    }),
  });
  assert.equal(weightsDraftRes.status, 200);
  const weightsDraftPayload = await weightsDraftRes.json() as {
    interviewDraft: { draft: { scope: string; currentStep: string } };
  };
  assert.equal(weightsDraftPayload.interviewDraft.draft.scope, "weights");
  assert.equal(weightsDraftPayload.interviewDraft.draft.currentStep, "weights");

  const badScopeDraft = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "unknown_scope",
      currentStep: "weights",
      answers: {},
    }),
  });
  assert.equal(badScopeDraft.status, 400);

  // Compact ~50 KiB JSON array expands past 65,536 bytes as PostgreSQL jsonb::text -> 400 (not 500)
  const denseExpandedDraft = await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "full",
      currentStep: 1,
      answers: { arr: Array.from({ length: 25_000 }, () => 1) },
    }),
  });
  assert.equal(denseExpandedDraft.status, 400);

  // Discard draft idempotently
  const discard1 = await apiRequest("/api/matching/interview-draft", { method: "DELETE", cookie });
  assert.equal(discard1.status, 204);
  const discard2 = await apiRequest("/api/matching/interview-draft", { method: "DELETE", cookie });
  assert.equal(discard2.status, 204);

  // Save draft again, then fail confirm due to weight conflict -> atomic rollback keeps draft & old state!
  await apiRequest("/api/matching/interview-draft", {
    method: "PUT",
    cookie,
    body: JSON.stringify({
      version: 1,
      scope: "full",
      currentStep: 3,
      answers: { role: "fullstack" },
    }),
  });

  const failedConfirm = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie,
    body: JSON.stringify({
      settings: { skillsMinimum: 0.85 },
      preferences: {
        upsert: [
          { pool: "role", label: "Autonomy", status: "decided", preferenceValue: 1, multiplier: 1 },
          { pool: "role", label: "Mentorship", status: "decided", preferenceValue: 0.5, multiplier: 3 },
        ],
      },
    }),
  });
  assert.equal(failedConfirm.status, 409);

  // Verify draft still exists and skillsMinimum was rolled back to 0.7
  const afterFail = await (await apiRequest("/api/matching", { cookie })).json() as {
    settings: { skillsMinimum: number; setupCompletedAt: string | null };
    preferences: unknown[];
    interviewDraft: { draft: { currentStep: number } } | null;
  };
  assert.equal(afterFail.settings.skillsMinimum, 0.7);
  assert.equal(afterFail.settings.setupCompletedAt, null);
  assert.equal(afterFail.preferences.length, 0);
  assert.equal(afterFail.interviewDraft?.draft.currentStep, 3);

  // Confirm & save valid simultaneous strong+mild adjustment -> commits atomically and clears draft!
  const confirmOk = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie,
    body: JSON.stringify({
      settings: { skillsMinimum: 0.85, benefitsMode: "capped_bonus", benefitsMaxBonus: 0.15 },
      preferences: {
        upsert: [
          { pool: "role", label: "Autonomy", status: "decided", preferenceValue: 1, multiplier: 1.5 },
          { pool: "role", label: "Mentorship", status: "decided", preferenceValue: 0.5, multiplier: 3 },
          {
            pool: "core_practical",
            label: "Work arrangement",
            criterionKey: "work_arrangement",
            status: "decided",
            preferenceValue: 1,
            valueType: "categorical",
            categoryRatings: { on_site: 1, hybrid: 0.5, remote: 0 },
          },
        ],
      },
    }),
  });
  assert.equal(confirmOk.status, 200);
  const confirmed = await confirmOk.json() as {
    settings: { skillsMinimum: number; benefitsMaxBonus: number; setupCompletedAt: string | null };
    preferences: Array<{ id: number; label: string }>;
    interviewDraft: null;
  };
  assert.equal(confirmed.settings.skillsMinimum, 0.85);
  assert.equal(confirmed.settings.benefitsMaxBonus, 0.15);
  assert.ok(confirmed.settings.setupCompletedAt !== null);
  assert.equal(confirmed.preferences.length, 3);
  assert.equal(confirmed.interviewDraft, null);

  // Reject foreign/missing ID in confirm deleteIds without modifying saved state
  const autonomyPref = confirmed.preferences.find((p) => p.label === "Autonomy");
  const mentorshipPref = confirmed.preferences.find((p) => p.label === "Mentorship");
  assert.ok(autonomyPref && mentorshipPref);

  const badDeleteConfirm = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie,
    body: JSON.stringify({
      settings: { skillsMinimum: 0.9 },
      preferences: {
        deleteIds: [999999],
      },
    }),
  });
  assert.equal(badDeleteConfirm.status, 400);

  // Confirm updating an existing preference by id and deleting another via deleteIds
  const updateAndDeleteConfirm = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie,
    body: JSON.stringify({
      preferences: {
        deleteIds: [mentorshipPref.id],
        upsert: [
          {
            id: autonomyPref.id,
            pool: "role",
            label: "Full-stack autonomy",
            status: "decided",
            preferenceValue: 1,
            multiplier: 2,
          },
        ],
      },
    }),
  });
  assert.equal(updateAndDeleteConfirm.status, 200);
  const afterUpdateAndDelete = await updateAndDeleteConfirm.json() as {
    settings: { skillsMinimum: number };
    preferences: Array<{ id: number; label: string; multiplier: number }>;
  };
  assert.equal(afterUpdateAndDelete.settings.skillsMinimum, 0.85);
  assert.equal(afterUpdateAndDelete.preferences.length, 2);
  const updatedAutonomy = afterUpdateAndDelete.preferences.find((p) => p.id === autonomyPref.id);
  assert.equal(updatedAutonomy?.label, "Full-stack autonomy");
  assert.equal(updatedAutonomy?.multiplier, 2);
  assert.equal(afterUpdateAndDelete.preferences.some((p) => p.id === mentorshipPref.id), false);
});

test("interview confirm rejects cross-account preference IDs and concurrent writes enforce pool weight rule", async () => {
  const cookieA = await signInAs("fictional-match-idor-a", "fictional-match-idor-a@example.test");
  const cookieB = await signInAs("fictional-match-idor-b", "fictional-match-idor-b@example.test");

  const createARes = await apiRequest("/api/matching/preferences", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      pool: "role",
      label: "Owned by A",
      status: "decided",
      preferenceValue: 1,
      multiplier: 1,
    }),
  });
  assert.equal(createARes.status, 201);
  const prefA = (await createARes.json() as { preference: { id: number; label: string } }).preference;

  const crossDelete = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie: cookieB,
    body: JSON.stringify({
      preferences: { deleteIds: [prefA.id] },
    }),
  });
  assert.equal(crossDelete.status, 400);

  const crossUpdate = await apiRequest("/api/matching/interview/confirm", {
    method: "POST",
    cookie: cookieB,
    body: JSON.stringify({
      preferences: {
        upsert: [
          {
            id: prefA.id,
            pool: "role",
            label: "Hijacked by B",
            status: "decided",
            preferenceValue: 1,
            multiplier: 1,
          },
        ],
      },
    }),
  });
  assert.equal(crossUpdate.status, 400);

  const listA = await (await apiRequest("/api/matching/preferences", { cookie: cookieA })).json() as {
    preferences: Array<{ id: number; label: string }>;
  };
  assert.equal(listA.preferences.length, 1);
  assert.equal(listA.preferences[0]?.id, prefA.id);
  assert.equal(listA.preferences[0]?.label, "Owned by A");

  // Concurrent conflicting writes in same pool & direction serialize via lockAccount
  const cookieRace = await signInAs("fictional-match-race-1", "fictional-match-race-1@example.test");
  const [raceStrong, raceMild] = await Promise.all([
    apiRequest("/api/matching/preferences", {
      method: "POST",
      cookie: cookieRace,
      body: JSON.stringify({
        pool: "day_to_day",
        label: "Concurrent strong",
        status: "decided",
        preferenceValue: 1,
        multiplier: 1,
      }),
    }),
    apiRequest("/api/matching/preferences", {
      method: "POST",
      cookie: cookieRace,
      body: JSON.stringify({
        pool: "day_to_day",
        label: "Concurrent mild",
        status: "decided",
        preferenceValue: 0.5,
        multiplier: 3,
      }),
    }),
  ]);
  const statuses = [raceStrong.status, raceMild.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  const conflictResp = raceStrong.status === 409 ? raceStrong : raceMild;
  const conflictBody = await conflictResp.json() as { code?: string };
  assert.equal(conflictBody.code, "WEIGHT_RULE_CONFLICT");

  const persistedRace = await (await apiRequest("/api/matching/preferences?pool=day_to_day", { cookie: cookieRace })).json() as {
    preferences: Array<{ label: string }>;
  };
  assert.equal(persistedRace.preferences.length, 1);
});
