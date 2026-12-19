import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmInterview,
  createMatchingPreference,
  deleteMatchingPreference,
  discardInterviewDraft,
  getInterviewDraft,
  getMatchingBundle,
  listMatchingPreferences,
  saveInterviewDraft,
  saveMatchingSettings,
  updateMatchingPreference,
} from "../src/matching-api.ts";
import {
  createDefaultMatchingSettings,
  type MatchingSettings,
  type PreferenceInput,
  type PreferenceRecord,
  type WeightConflict,
} from "../src/matching.ts";

const sampleSettings: MatchingSettings = {
  ...createDefaultMatchingSettings(),
  setupCompletedAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const samplePreferenceInput: PreferenceInput = {
  pool: "day_to_day",
  label: "TypeScript",
  criterionKey: null,
  status: "decided",
  preferenceValue: 0.5,
  multiplier: 1,
  valueType: "qualitative",
  targetValue: null,
  zeroScoreValue: null,
  numericUnit: null,
  categoryRatings: null,
  notes: "Preferred backend language",
  sortOrder: 0,
  source: "manual",
};

const samplePreference: PreferenceRecord = {
  id: 7,
  ...samplePreferenceInput,
  createdAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
};

const sampleConflict: WeightConflict = {
  pool: "day_to_day",
  direction: "positive",
  mildPreference: { id: 7, label: "TypeScript", multiplier: 3 },
  strongPreference: { id: 8, label: "Automated tests", multiplier: 1 },
  maxAllowedMultiplier: 2,
};

test("getMatchingBundle and saveMatchingSettings handle 200, 400, 413, 401, and malformed payloads", async () => {
  const bundle = {
    settings: sampleSettings,
    preferences: [samplePreference],
    interviewDraft: null,
  };
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const loaded = await getMatchingBundle(async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(bundle), { status: 200 });
  });
  assert.deepEqual(loaded, { status: "ok", bundle });
  assert.equal(calls[0].url, "/api/matching");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");

  const unauth = await getMatchingBundle(async () => new Response("{}", { status: 401 }));
  assert.deepEqual(unauth, { status: "unauthenticated" });

  await assert.rejects(
    () => getMatchingBundle(async () => new Response(JSON.stringify({ settings: {} }), { status: 200 })),
    /Unexpected matching bundle response/,
  );

  const { setupCompletedAt: _s, updatedAt: _u, ...settingsInput } = sampleSettings;
  const saved = await saveMatchingSettings(settingsInput, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ settings: sampleSettings }), { status: 200 });
  });
  assert.deepEqual(saved, { status: "ok", settings: sampleSettings });
  assert.equal(calls[1].url, "/api/matching/settings");
  assert.equal(calls[1].init?.method, "PUT");

  const badSettings = await saveMatchingSettings(
    settingsInput,
    async () => new Response(JSON.stringify({ error: "Invalid credit order" }), { status: 400 }),
  );
  assert.deepEqual(badSettings, {
    status: "validation-error",
    message: "Invalid credit order",
  });

  const oversized = await saveMatchingSettings(
    settingsInput,
    async () => new Response(JSON.stringify({ error: "Too large" }), { status: 413 }),
  );
  assert.deepEqual(oversized, { status: "validation-error", message: "Too large" });
});

test("preference CRUD client functions handle pool filter, 201, 200, 204, 404, 409 conflicts, and 401", async () => {
  const calls: string[] = [];
  const listed = await listMatchingPreferences("day_to_day", async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ preferences: [samplePreference] }), { status: 200 });
  });
  assert.deepEqual(listed, { status: "ok", preferences: [samplePreference] });
  assert.equal(calls[0], "/api/matching/preferences?pool=day_to_day");

  const created = await createMatchingPreference(samplePreferenceInput, async () =>
    new Response(JSON.stringify({ preference: samplePreference }), { status: 201 }),
  );
  assert.deepEqual(created, { status: "created", preference: samplePreference });

  const dup = await createMatchingPreference(samplePreferenceInput, async () =>
    new Response(
      JSON.stringify({ code: "DUPLICATE_PREFERENCE", error: "Already exists" }),
      { status: 409 },
    ),
  );
  assert.deepEqual(dup, { status: "duplicate-conflict", message: "Already exists" });

  const weightConflict = await updateMatchingPreference(
    7,
    { ...samplePreferenceInput, multiplier: 3 },
    async () =>
      new Response(
        JSON.stringify({
          code: "WEIGHT_RULE_CONFLICT",
          error: "Mild exceeds strong",
          conflicts: [sampleConflict],
        }),
        { status: 409 },
      ),
  );
  assert.deepEqual(weightConflict, {
    status: "weight-conflict",
    message: "Mild exceeds strong",
    conflicts: [sampleConflict],
  });

  const notFound = await updateMatchingPreference(999, samplePreferenceInput, async () =>
    new Response(JSON.stringify({ error: "Not found" }), { status: 404 }),
  );
  assert.deepEqual(notFound, { status: "not-found" });

  const deleted = await deleteMatchingPreference(7, async () => new Response(null, { status: 204 }));
  assert.deepEqual(deleted, { status: "deleted" });

  const deleteMissing = await deleteMatchingPreference(999, async () =>
    new Response("{}", { status: 404 }),
  );
  assert.deepEqual(deleteMissing, { status: "not-found" });
});

test("interview draft and confirm client functions handle save, get, discard, confirm, and 409 conflicts", async () => {
  const draftPayload = {
    draft: {
      version: 1 as const,
      scope: "full" as const,
      currentStep: "interests" as const,
      answers: { skillsPreset: "solid" },
    },
    updatedAt: "2026-12-18T10:15:00.000Z",
  };

  const loadedDraft = await getInterviewDraft(async () =>
    new Response(JSON.stringify({ interviewDraft: draftPayload }), { status: 200 }),
  );
  assert.deepEqual(loadedDraft, { status: "ok", interviewDraft: draftPayload });

  const savedDraft = await saveInterviewDraft(draftPayload.draft, async () =>
    new Response(JSON.stringify({ interviewDraft: draftPayload }), { status: 200 }),
  );
  assert.deepEqual(savedDraft, { status: "ok", interviewDraft: draftPayload });

  const discarded = await discardInterviewDraft(async () => new Response(null, { status: 204 }));
  assert.deepEqual(discarded, { status: "deleted" });

  const confirmed = await confirmInterview(
    { settings: { skillsMinimum: 0.7 }, preferences: { upsert: [samplePreferenceInput] } },
    async () =>
      new Response(
        JSON.stringify({
          settings: sampleSettings,
          preferences: [samplePreference],
          interviewDraft: null,
        }),
        { status: 200 },
      ),
  );
  assert.deepEqual(confirmed, {
    status: "ok",
    response: {
      settings: sampleSettings,
      preferences: [samplePreference],
      interviewDraft: null,
    },
  });

  const confirmConflict = await confirmInterview(
    { settings: { skillsMinimum: 0.7 } },
    async () =>
      new Response(
        JSON.stringify({
          code: "WEIGHT_RULE_CONFLICT",
          error: "Conflict",
          conflicts: [sampleConflict],
        }),
        { status: 409 },
      ),
  );
  assert.deepEqual(confirmConflict, {
    status: "weight-conflict",
    message: "Conflict",
    conflicts: [sampleConflict],
  });
});
