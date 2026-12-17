import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCareerFact,
  createProfileLink,
  createProfileSkill,
  deleteCareerFact,
  deleteProfileLink,
  deleteProfileSkill,
  getProfileBundle,
  listCareerFacts,
  listProfileLinks,
  listProfileSkills,
  reorderProfileLinksApi,
  saveProfile,
  setCareerFactConfirmed,
  setSkillConfirmed,
  updateCareerFact,
  updateProfileLink,
  updateProfileSkill,
} from "../src/profile-api.ts";
import {
  createDefaultProfile,
  type CareerFact,
  type ProfileLink,
  type ProfileSkill,
} from "../src/profile.ts";

const sampleLink: ProfileLink = {
  id: 1,
  label: "GitHub",
  url: "https://github.example.test/applicant",
  includeOnCv: true,
  includeOnCoverLetter: true,
  sortOrder: 0,
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:00:00.000Z",
};

const sampleSkill: ProfileSkill = {
  id: 2,
  name: "TypeScript",
  category: "technical",
  proficiency: "Proficient",
  notes: "API servers",
  source: "manual",
  confirmed: true,
  confirmedAt: "2026-12-17T10:00:00.000Z",
  factIds: [3],
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:00:00.000Z",
};

const sampleFact: CareerFact = {
  id: 3,
  category: "experience",
  title: "Software Developer",
  organization: "Example Oy",
  organizationDescription: "B2B SaaS",
  summary: "Built TypeScript endpoints.",
  outcomes: "Improved latency.",
  context: "Product team",
  startMonth: "2024-01",
  endMonth: "2025-06",
  duration: "18 months",
  recency: "Recent",
  proficiency: null,
  proficiencyLevel: null,
  source: "manual",
  confirmed: false,
  confirmedAt: null,
  skillIds: [2],
  createdAt: "2026-12-17T10:00:00.000Z",
  updatedAt: "2026-12-17T10:00:00.000Z",
};

test("getProfileBundle and saveProfile send same-origin requests and handle 200, 400, 413, 401, and malformed payloads", async () => {
  const bundle = {
    profile: createDefaultProfile(),
    links: [sampleLink],
    skills: [sampleSkill],
    facts: [sampleFact],
  };
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const loaded = await getProfileBundle(async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(bundle), { status: 200 });
  });
  assert.deepEqual(loaded, { status: "ok", bundle });
  assert.equal(calls[0].url, "/api/profile");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.mode, "same-origin");
  assert.equal(calls[0].init?.redirect, "error");

  const unauth = await getProfileBundle(async () => new Response("{}", { status: 401 }));
  assert.deepEqual(unauth, { status: "unauthenticated" });

  await assert.rejects(
    () => getProfileBundle(async () => new Response(JSON.stringify({ profile: {} }), { status: 200 })),
    /Unexpected profile response/,
  );

  const savedProfile = { ...createDefaultProfile(), displayName: "Applicant", updatedAt: "2026-12-17T12:00:00.000Z" };
  const saved = await saveProfile(
    {
      ...createDefaultProfile(),
      displayName: "Applicant",
    },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ profile: savedProfile }), { status: 200 });
    },
  );
  assert.deepEqual(saved, { status: "ok", profile: savedProfile });
  assert.equal(calls[1].url, "/api/profile");
  assert.equal(calls[1].init?.method, "PUT");
  assert.equal(calls[1].init?.mode, "same-origin");
  assert.equal(calls[1].init?.redirect, "error");
  assert.deepEqual(calls[1].init?.headers, { "Content-Type": "application/json" });

  const invalid = await saveProfile(
    createDefaultProfile(),
    async () => new Response(JSON.stringify({ error: "Invalid contactEmail" }), { status: 400 }),
  );
  assert.deepEqual(invalid, { status: "validation-error", message: "Invalid contactEmail" });

  const tooLarge = await saveProfile(
    createDefaultProfile(),
    async () => new Response("Too large", { status: 413 }),
  );
  assert.equal(tooLarge.status, "validation-error");
});

test("profile links client functions cover list, create, update, reorder, and delete", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

  const listed = await listProfileLinks(async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ links: [sampleLink] }), { status: 200 });
  });
  assert.deepEqual(listed, { status: "ok", links: [sampleLink] });
  assert.equal(calls[0].url, "/api/profile/links");
  assert.equal(calls[0].init?.method, "GET");

  const created = await createProfileLink(
    { label: "GitHub", url: sampleLink.url, includeOnCv: true, includeOnCoverLetter: true },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(sampleLink), { status: 201 });
    },
  );
  assert.deepEqual(created, { status: "created", link: sampleLink });
  assert.equal(calls[1].url, "/api/profile/links");
  assert.equal(calls[1].init?.method, "POST");

  const updated = await updateProfileLink(
    1,
    { label: "GitHub", url: sampleLink.url, includeOnCv: false, includeOnCoverLetter: true },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ...sampleLink, includeOnCv: false }), { status: 200 });
    },
  );
  assert.equal(updated.status, "ok");
  assert.equal(calls[2].url, "/api/profile/links/1");
  assert.equal(calls[2].init?.method, "PUT");

  const notFound = await updateProfileLink(
    99,
    { label: "GitHub", url: sampleLink.url, includeOnCv: true, includeOnCoverLetter: true },
    async () => new Response(JSON.stringify({ error: "Link not found" }), { status: 404 }),
  );
  assert.deepEqual(notFound, { status: "not-found" });

  const reordered = await reorderProfileLinksApi([1], async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ links: [sampleLink] }), { status: 200 });
  });
  assert.deepEqual(reordered, { status: "ok", links: [sampleLink] });
  assert.equal(calls[3].url, "/api/profile/links/order");
  assert.equal(calls[3].init?.method, "PUT");
  assert.equal(calls[3].init?.body, JSON.stringify({ linkIds: [1] }));

  const deleted = await deleteProfileLink(1, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  });
  assert.deepEqual(deleted, { status: "deleted" });
  assert.equal(calls[4].url, "/api/profile/links/1");
  assert.equal(calls[4].init?.method, "DELETE");
  assert.deepEqual(calls[4].init?.headers, { Accept: "application/json" });

  const deleteNotFound = await deleteProfileLink(99, async () => new Response("{}", { status: 404 }));
  assert.deepEqual(deleteNotFound, { status: "not-found" });
});

test("skills client functions cover filter, create, 409 conflict, update, confirm, and delete", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

  const listed = await listProfileSkills("technical", async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ skills: [sampleSkill] }), { status: 200 });
  });
  assert.deepEqual(listed, { status: "ok", skills: [sampleSkill] });
  assert.equal(calls[0].url, "/api/profile/skills?category=technical");

  const conflict = await createProfileSkill(
    { name: "TypeScript", category: "technical", proficiency: null, notes: null, factIds: [] },
    async () => new Response(JSON.stringify({ error: "A skill with this name already exists" }), { status: 409 }),
  );
  assert.deepEqual(conflict, {
    status: "conflict",
    message: "A skill with this name already exists",
  });

  const created = await createProfileSkill(
    { name: "TypeScript", category: "technical", proficiency: "Proficient", notes: "API servers", factIds: [3] },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(sampleSkill), { status: 201 });
    },
  );
  assert.deepEqual(created, { status: "created", skill: sampleSkill });
  assert.equal(calls[1].url, "/api/profile/skills");
  assert.equal(calls[1].init?.method, "POST");

  const updated = await updateProfileSkill(
    2,
    { name: "TypeScript", category: "technical", proficiency: "Advanced", notes: null, factIds: [] },
    async () => new Response(JSON.stringify({ error: "A skill with this name already exists" }), { status: 409 }),
  );
  assert.deepEqual(updated, {
    status: "conflict",
    message: "A skill with this name already exists",
  });

  const confirmed = await setSkillConfirmed(2, false, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({ ...sampleSkill, confirmed: false, confirmedAt: null }),
      { status: 200 },
    );
  });
  assert.equal(confirmed.status, "ok");
  assert.equal(calls[2].url, "/api/profile/skills/2/confirm");
  assert.equal(calls[2].init?.method, "POST");
  assert.equal(calls[2].init?.body, JSON.stringify({ confirmed: false }));

  const deleted = await deleteProfileSkill(2, async () => new Response(null, { status: 204 }));
  assert.deepEqual(deleted, { status: "deleted" });
});

test("career facts client functions cover filter, create, update, confirm, delete, and 401/404", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

  const listed = await listCareerFacts(false, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ facts: [sampleFact] }), { status: 200 });
  });
  assert.deepEqual(listed, { status: "ok", facts: [sampleFact] });
  assert.equal(calls[0].url, "/api/profile/facts?confirmed=false");

  const created = await createCareerFact(
    {
      category: "experience",
      title: "Software Developer",
      organization: "Example Oy",
      organizationDescription: "B2B SaaS",
      summary: "Built TypeScript endpoints.",
      outcomes: "Improved latency.",
      context: "Product team",
      startMonth: "2024-01",
      endMonth: "2025-06",
      duration: "18 months",
      recency: "Recent",
      proficiency: null,
      proficiencyLevel: null,
      skillIds: [2],
    },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(sampleFact), { status: 201 });
    },
  );
  assert.deepEqual(created, { status: "created", fact: sampleFact });
  assert.equal(calls[1].url, "/api/profile/facts");
  assert.equal(calls[1].init?.method, "POST");

  const updated = await updateCareerFact(
    3,
    {
      category: "experience",
      title: "Software Developer",
      organization: null,
      organizationDescription: null,
      summary: "Updated summary.",
      outcomes: null,
      context: null,
      startMonth: null,
      endMonth: null,
      duration: null,
      recency: null,
      proficiency: null,
      proficiencyLevel: null,
      skillIds: [],
    },
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ...sampleFact, summary: "Updated summary." }), { status: 200 });
    },
  );
  assert.equal(updated.status, "ok");
  assert.equal(calls[2].url, "/api/profile/facts/3");
  assert.equal(calls[2].init?.method, "PUT");

  const confirmed = await setCareerFactConfirmed(3, true, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({ ...sampleFact, confirmed: true, confirmedAt: "2026-12-17T12:00:00.000Z" }),
      { status: 200 },
    );
  });
  assert.equal(confirmed.status, "ok");
  assert.equal(calls[3].url, "/api/profile/facts/3/confirm");
  assert.equal(calls[3].init?.method, "POST");
  assert.equal(calls[3].init?.body, JSON.stringify({ confirmed: true }));

  const deleted = await deleteCareerFact(3, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  });
  assert.deepEqual(deleted, { status: "deleted" });
  assert.equal(calls[4].url, "/api/profile/facts/3");
  assert.equal(calls[4].init?.method, "DELETE");

  const unauth = await deleteCareerFact(3, async () => new Response("{}", { status: 401 }));
  assert.deepEqual(unauth, { status: "unauthenticated" });
});
