import assert from "node:assert/strict";
import { test } from "node:test";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

interface ProfilePayload {
  displayName: string;
  headline: string | null;
  introduction: string | null;
  contactEmail: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  streetAddress: string | null;
  includeEmailOnCv: boolean;
  includeEmailOnCoverLetter: boolean;
  includePhoneOnCv: boolean;
  includePhoneOnCoverLetter: boolean;
  includeCityOnCv: boolean;
  includeCityOnCoverLetter: boolean;
  includeCountryOnCv: boolean;
  includeCountryOnCoverLetter: boolean;
  includeStreetAddressOnCv: boolean;
  includeStreetAddressOnCoverLetter: boolean;
  updatedAt: string | null;
}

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

test("GET /api/profile returns default empty bundle without DB write and PUT /api/profile persists details", async () => {
  assert.equal((await apiRequest("/api/profile")).status, 401);

  const cookieA = await signInAs("fictional-profile-a", "Fictional.Profile.A@Example.test");
  const cookieB = await signInAs("fictional-profile-b", "Fictional.Profile.B@Example.test");

  const initialResponse = await apiRequest("/api/profile", { cookie: cookieA });
  assert.equal(initialResponse.status, 200);
  assertSecurityHeaders(initialResponse.headers);
  const initialBundle = await initialResponse.json() as {
    profile: ProfilePayload;
    links: unknown[];
    skills: unknown[];
    facts: unknown[];
  };
  assert.deepEqual(initialBundle, {
    profile: {
      displayName: "",
      headline: null,
      introduction: null,
      contactEmail: null,
      phone: null,
      city: null,
      country: null,
      streetAddress: null,
      includeEmailOnCv: true,
      includeEmailOnCoverLetter: true,
      includePhoneOnCv: true,
      includePhoneOnCoverLetter: true,
      includeCityOnCv: true,
      includeCityOnCoverLetter: true,
      includeCountryOnCv: true,
      includeCountryOnCoverLetter: true,
      includeStreetAddressOnCv: false,
      includeStreetAddressOnCoverLetter: false,
      updatedAt: null,
    },
    links: [],
    skills: [],
    facts: [],
  });

  const csrfRejected = await apiRequest("/api/profile", {
    method: "PUT",
    cookie: cookieA,
    requestOrigin: "https://other.example.test",
    body: JSON.stringify({ displayName: "Blocked" }),
  });
  assert.equal(csrfRejected.status, 403);
  assertSecurityHeaders(csrfRejected.headers);

  const wrongMethod = await apiRequest("/api/profile", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ displayName: "Wrong" }),
  });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "GET, PUT");

  const invalidEmail = await apiRequest("/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({ displayName: "Aino Example", contactEmail: "not-an-email" }),
  });
  assert.equal(invalidEmail.status, 400);

  const invalidToggle = await apiRequest("/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({ displayName: "Aino Example", includeStreetAddressOnCv: "yes" }),
  });
  assert.equal(invalidToggle.status, 400);

  const updatedResponse = await apiRequest("/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      displayName: "  Aino Example  ",
      headline: "Junior Full-Stack Developer",
      introduction: "Interested in TypeScript and PostgreSQL.\nAvailable in Helsinki.",
      contactEmail: "aino.applications@example.test",
      phone: "+358 00 000 0000",
      city: "Helsinki",
      country: "Finland",
      streetAddress: "10 Example Street",
      includeEmailOnCv: true,
      includeEmailOnCoverLetter: true,
      includePhoneOnCv: true,
      includePhoneOnCoverLetter: false,
      includeCityOnCv: true,
      includeCityOnCoverLetter: true,
      includeCountryOnCv: false,
      includeCountryOnCoverLetter: true,
      includeStreetAddressOnCv: true,
      includeStreetAddressOnCoverLetter: false,
    }),
  });
  assert.equal(updatedResponse.status, 200);
  assertSecurityHeaders(updatedResponse.headers);
  const updated = await updatedResponse.json() as { profile: ProfilePayload };
  assert.equal(updated.profile.displayName, "Aino Example");
  assert.equal(updated.profile.contactEmail, "aino.applications@example.test");
  assert.equal(updated.profile.includePhoneOnCoverLetter, false);
  assert.equal(updated.profile.includeCountryOnCv, false);
  assert.equal(updated.profile.includeStreetAddressOnCv, true);
  assert.equal(updated.profile.includeStreetAddressOnCoverLetter, false);
  assert.equal(Number.isNaN(Date.parse(updated.profile.updatedAt ?? "")), false);

  const reloadedB = await apiRequest("/api/profile", { cookie: cookieB });
  assert.equal(reloadedB.status, 200);
  const bundleB = await reloadedB.json() as { profile: ProfilePayload };
  assert.equal(bundleB.profile.displayName, "");
  assert.equal(bundleB.profile.updatedAt, null);
});

interface ProfileLinkPayload {
  id: number;
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

test("profile links support ordered CRUD, strict URL schemes, atomic reorder, and account isolation", async () => {
  const cookieA = await signInAs("fictional-profile-a", "Fictional.Profile.A@Example.test");
  const cookieB = await signInAs("fictional-profile-b", "Fictional.Profile.B@Example.test");

  assert.equal((await apiRequest("/api/profile/links")).status, 401);
  assert.equal((await apiRequest("/api/profile/links/order", { method: "PUT", body: "{}" })).status, 401);

  for (const badUrl of ["javascript:alert(1)", "data:text/html,hi", "ftp://example.test/file", "not-a-url", ""]) {
    const res = await apiRequest("/api/profile/links", {
      method: "POST",
      cookie: cookieA,
      body: JSON.stringify({ label: "Bad", url: badUrl }),
    });
    assert.equal(res.status, 400);
  }

  const createFirst = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      label: "GitHub",
      url: "https://github.example.test/aino",
      includeOnCv: true,
      includeOnCoverLetter: false,
    }),
  });
  assert.equal(createFirst.status, 201);
  const first = await createFirst.json() as ProfileLinkPayload;
  assert.equal(createFirst.headers.get("location"), `/api/profile/links/${first.id}`);
  assert.equal(first.sortOrder, 0);
  assert.equal(first.includeOnCoverLetter, false);

  const createSecond = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      label: "Portfolio",
      url: "http://aino.example.test",
    }),
  });
  assert.equal(createSecond.status, 201);
  const second = await createSecond.json() as ProfileLinkPayload;
  assert.equal(second.sortOrder, 1);

  const createB = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieB,
    body: JSON.stringify({ label: "B Link", url: "https://b.example.test" }),
  });
  assert.equal(createB.status, 201);
  const linkB = await createB.json() as ProfileLinkPayload;

  // Reject incomplete, duplicate, or cross-account linkIds in reorder
  for (const linkIds of [[first.id], [first.id, first.id], [first.id, linkB.id]]) {
    const badOrder = await apiRequest("/api/profile/links/order", {
      method: "PUT",
      cookie: cookieA,
      body: JSON.stringify({ linkIds }),
    });
    assert.equal(badOrder.status, 400);
  }

  const reorderedRes = await apiRequest("/api/profile/links/order", {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({ linkIds: [second.id, first.id] }),
  });
  assert.equal(reorderedRes.status, 200);
  const reordered = await reorderedRes.json() as { links: ProfileLinkPayload[] };
  assert.deepEqual(reordered.links.map((l) => [l.id, l.sortOrder]), [[second.id, 0], [first.id, 1]]);

  const updatedFirstRes = await apiRequest(`/api/profile/links/${first.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      label: "GitHub Profile",
      url: "https://github.example.test/aino-updated",
      includeOnCv: false,
      includeOnCoverLetter: true,
    }),
  });
  assert.equal(updatedFirstRes.status, 200);
  const updatedFirst = await updatedFirstRes.json() as ProfileLinkPayload;
  assert.equal(updatedFirst.label, "GitHub Profile");
  assert.equal(updatedFirst.includeOnCv, false);
  assert.equal(updatedFirst.includeOnCoverLetter, true);

  // Cross-account PUT and DELETE return 404
  assert.equal(
    (await apiRequest(`/api/profile/links/${first.id}`, {
      method: "PUT",
      cookie: cookieB,
      body: JSON.stringify({ label: "Hijack", url: "https://hijack.example.test" }),
    })).status,
    404,
  );
  assert.equal((await apiRequest(`/api/profile/links/${first.id}`, { method: "DELETE", cookie: cookieB })).status, 404);

  const deleteRes = await apiRequest(`/api/profile/links/${first.id}`, {
    method: "DELETE",
    cookie: cookieA,
  });
  assert.equal(deleteRes.status, 204);
  assertSecurityHeaders(deleteRes.headers);
  assert.equal((await apiRequest(`/api/profile/links/${first.id}`, { method: "DELETE", cookie: cookieA })).status, 404);

  const listA = await (await apiRequest("/api/profile/links", { cookie: cookieA })).json() as { links: ProfileLinkPayload[] };
  assert.deepEqual(listA.links.map((l) => l.id), [second.id]);

  // Reject sortOrder above cap (prevents int4 overflow on subsequent auto-order inserts)
  const overflowSort = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      label: "Overflow",
      url: "https://overflow.example.test",
      sortOrder: 2147483647,
    }),
  });
  assert.equal(overflowSort.status, 400);

  const maxSortRes = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      label: "Max Sort",
      url: "https://max.example.test",
      sortOrder: 1_000_000,
    }),
  });
  assert.equal(maxSortRes.status, 201);
  const maxSortLink = await maxSortRes.json() as ProfileLinkPayload;
  assert.equal(maxSortLink.sortOrder, 1_000_000);

  const afterMaxRes = await apiRequest("/api/profile/links", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      label: "After Max",
      url: "https://after-max.example.test",
    }),
  });
  assert.equal(afterMaxRes.status, 201);
  const afterMaxLink = await afterMaxRes.json() as ProfileLinkPayload;
  assert.equal(afterMaxLink.sortOrder, 1_000_001);
});

interface SkillPayload {
  id: number;
  name: string;
  category: "technical" | "professional";
  proficiency: string | null;
  notes: string | null;
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmedAt: string | null;
  factIds: number[];
  createdAt: string;
  updatedAt: string;
}

test("skills support CRUD, category filter, case-folded 409 uniqueness, confirm toggle, and account isolation", async () => {
  const cookieA = await signInAs("fictional-profile-a", "Fictional.Profile.A@Example.test");
  const cookieB = await signInAs("fictional-profile-b", "Fictional.Profile.B@Example.test");

  assert.equal((await apiRequest("/api/profile/skills")).status, 401);

  const createTech = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      name: "  TypeScript  ",
      category: "technical",
      proficiency: "Advanced",
      notes: "Used in Node.js HTTP APIs and React.",
    }),
  });
  assert.equal(createTech.status, 201);
  const tsSkill = await createTech.json() as SkillPayload;
  assert.equal(createTech.headers.get("location"), `/api/profile/skills/${tsSkill.id}`);
  assert.equal(tsSkill.name, "TypeScript");
  assert.equal(tsSkill.category, "technical");
  assert.equal(tsSkill.source, "manual");
  assert.equal(tsSkill.confirmed, true);
  assert.ok(tsSkill.confirmedAt);
  assert.deepEqual(tsSkill.factIds, []);

  // Case-folded duplicate on same account returns 409; same name on account B succeeds
  const duplicateA = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ name: "typescript", category: "technical" }),
  });
  assert.equal(duplicateA.status, 409);

  const createB = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieB,
    body: JSON.stringify({ name: "typescript", category: "technical" }),
  });
  assert.equal(createB.status, 201);

  const createProf = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ name: "Technical writing", category: "professional" }),
  });
  assert.equal(createProf.status, 201);
  const profSkill = await createProf.json() as SkillPayload;

  const techFiltered = await apiRequest("/api/profile/skills?category=technical", { cookie: cookieA });
  assert.equal(techFiltered.status, 200);
  const techList = await techFiltered.json() as { skills: SkillPayload[] };
  assert.deepEqual(techList.skills.map((s) => s.id), [tsSkill.id]);

  assert.equal((await apiRequest("/api/profile/skills?category=bogus", { cookie: cookieA })).status, 400);

  // Confirm toggle
  const unconfirmRes = await apiRequest(`/api/profile/skills/${tsSkill.id}/confirm`, {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ confirmed: false }),
  });
  assert.equal(unconfirmRes.status, 200);
  const unconfirmed = await unconfirmRes.json() as SkillPayload;
  assert.equal(unconfirmed.confirmed, false);
  assert.equal(unconfirmed.confirmedAt, null);

  // Update preserves confirmed=false while checking duplicate conflict and validation
  const conflictPut = await apiRequest(`/api/profile/skills/${profSkill.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({ name: "TYPESCRIPT", category: "professional" }),
  });
  assert.equal(conflictPut.status, 409);

  const updatedRes = await apiRequest(`/api/profile/skills/${tsSkill.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      name: "TypeScript 5",
      category: "technical",
      proficiency: "Senior",
      notes: "Strict mode across services",
    }),
  });
  assert.equal(updatedRes.status, 200);
  const updated = await updatedRes.json() as SkillPayload;
  assert.equal(updated.name, "TypeScript 5");
  assert.equal(updated.confirmed, false);

  const reconfirmRes = await apiRequest(`/api/profile/skills/${tsSkill.id}/confirm`, {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ confirmed: true }),
  });
  assert.equal(reconfirmRes.status, 200);
  const reconfirmed = await reconfirmRes.json() as SkillPayload;
  assert.equal(reconfirmed.confirmed, true);
  assert.ok(reconfirmed.confirmedAt);

  // Cross-account access returns 404
  assert.equal(
    (await apiRequest(`/api/profile/skills/${tsSkill.id}/confirm`, {
      method: "POST",
      cookie: cookieB,
      body: JSON.stringify({ confirmed: false }),
    })).status,
    404,
  );
  assert.equal((await apiRequest(`/api/profile/skills/${tsSkill.id}`, { method: "DELETE", cookie: cookieB })).status, 404);

  // Reject foreign/nonexistent factIds
  const badFactLink = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ name: "PostgreSQL", category: "technical", factIds: [999999] }),
  });
  assert.equal(badFactLink.status, 400);

  assert.equal((await apiRequest(`/api/profile/skills/${profSkill.id}`, { method: "DELETE", cookie: cookieA })).status, 204);
});

interface CareerFactPayload {
  id: number;
  category:
    | "experience"
    | "education"
    | "language"
    | "project"
    | "certification"
    | "volunteering"
    | "hobby"
    | "other";
  title: string;
  organization: string | null;
  organizationDescription: string | null;
  summary: string;
  outcomes: string | null;
  context: string | null;
  startMonth: string | null;
  endMonth: string | null;
  duration: string | null;
  recency: string | null;
  proficiency: "native" | "fluent" | "professional" | "intermediate" | "basic" | null;
  proficiencyLevel: string | null;
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmedAt: string | null;
  skillIds: number[];
  createdAt: string;
  updatedAt: string;
}

test("career facts support CRUD, confirm lifecycle, cross-linking with skills, filtering, and isolation", async () => {
  const cookieA = await signInAs("fictional-profile-a", "Fictional.Profile.A@Example.test");
  const cookieB = await signInAs("fictional-profile-b", "Fictional.Profile.B@Example.test");

  assert.equal((await apiRequest("/api/profile/facts")).status, 401);

  const listSkillsA = await (await apiRequest("/api/profile/skills", { cookie: cookieA })).json() as {
    skills: SkillPayload[];
  };
  const skillAId = listSkillsA.skills[0].id;
  const listSkillsB = await (await apiRequest("/api/profile/skills", { cookie: cookieB })).json() as {
    skills: SkillPayload[];
  };
  const skillBId = listSkillsB.skills[0].id;

  // Reject invalid dates, proficiency, category, and foreign/missing skillIds
  for (const invalidPayload of [
    { category: "experience", title: "Dev", summary: "Built apps", startMonth: "2025-05", endMonth: "2024-12" },
    { category: "experience", title: "Dev", summary: "Built apps", startMonth: "2025-13" },
    { category: "language", title: "Finnish", summary: "Native", proficiency: "guru" },
    { category: "bogus", title: "Dev", summary: "Built apps" },
    { category: "experience", title: "Dev", summary: "Built apps", skillIds: [skillBId] },
    { category: "experience", title: "Dev", summary: "Built apps", skillIds: [999999] },
  ]) {
    const res = await apiRequest("/api/profile/facts", {
      method: "POST",
      cookie: cookieA,
      body: JSON.stringify(invalidPayload),
    });
    assert.equal(res.status, 400);
  }

  // Create experience fact -> starts unconfirmed
  const createExp = await apiRequest("/api/profile/facts", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      category: "experience",
      title: "Backend Developer",
      organization: "Northwind Example Oy",
      organizationDescription: "Nordic logistics SaaS company",
      summary: "Designed PostgreSQL schemas and HTTP APIs.",
      outcomes: "Cut p95 response latency by 35%.",
      context: "Team of 6 engineers",
      startMonth: "2023-02",
      endMonth: "2025-06",
      duration: "2 years 4 months",
      recency: "Current",
      skillIds: [skillAId],
    }),
  });
  assert.equal(createExp.status, 201);
  const expFact = await createExp.json() as CareerFactPayload;
  assert.equal(createExp.headers.get("location"), `/api/profile/facts/${expFact.id}`);
  assert.equal(expFact.confirmed, false);
  assert.equal(expFact.confirmedAt, null);
  assert.equal(expFact.source, "manual");
  assert.equal(expFact.organizationDescription, "Nordic logistics SaaS company");
  assert.deepEqual(expFact.skillIds, [skillAId]);

  // Create language fact with proficiency dropdown + CEFR level
  const createLang = await apiRequest("/api/profile/facts", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      category: "language",
      title: "English",
      summary: "Daily engineering communication and technical writing.",
      proficiency: "fluent",
      proficiencyLevel: "C1",
    }),
  });
  assert.equal(createLang.status, 201);
  const langFact = await createLang.json() as CareerFactPayload;
  assert.equal(langFact.proficiency, "fluent");
  assert.equal(langFact.proficiencyLevel, "C1");

  // Editing an unconfirmed fact preserves confirmed=false
  const editUnconfirmed = await apiRequest(`/api/profile/facts/${expFact.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      category: "experience",
      title: "Backend Developer (Updated)",
      organization: "Northwind Example Oy",
      organizationDescription: "Nordic logistics SaaS company",
      summary: "Designed PostgreSQL schemas and strict TypeScript APIs.",
      outcomes: "Cut p95 response latency by 40%.",
      startMonth: "2023-02",
      endMonth: "2025-07",
      skillIds: [skillAId],
    }),
  });
  assert.equal(editUnconfirmed.status, 200);
  const editedUnconfirmed = await editUnconfirmed.json() as CareerFactPayload;
  assert.equal(editedUnconfirmed.title, "Backend Developer (Updated)");
  assert.equal(editedUnconfirmed.confirmed, false);
  assert.equal(editedUnconfirmed.confirmedAt, null);

  // Confirm fact explicitly
  const confirmRes = await apiRequest(`/api/profile/facts/${expFact.id}/confirm`, {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ confirmed: true }),
  });
  assert.equal(confirmRes.status, 200);
  const confirmedFact = await confirmRes.json() as CareerFactPayload;
  assert.equal(confirmedFact.confirmed, true);
  assert.ok(confirmedFact.confirmedAt);
  assert.deepEqual(confirmedFact.skillIds, [skillAId]);

  // Editing a confirmed fact preserves confirmed=true
  const editConfirmed = await apiRequest(`/api/profile/facts/${expFact.id}`, {
    method: "PUT",
    cookie: cookieA,
    body: JSON.stringify({
      category: "experience",
      title: "Backend Developer",
      organization: "Northwind Example Oy",
      organizationDescription: "Nordic logistics SaaS company",
      summary: "Designed PostgreSQL schemas and strict TypeScript APIs.",
      outcomes: "Cut p95 response latency by 42%.",
      startMonth: "2023-02",
      endMonth: "2025-07",
      skillIds: [skillAId],
    }),
  });
  assert.equal(editConfirmed.status, 200);
  const editedConfirmed = await editConfirmed.json() as CareerFactPayload;
  assert.equal(editedConfirmed.confirmed, true);
  assert.equal(editedConfirmed.confirmedAt, confirmedFact.confirmedAt);

  // Filter by confirmed=true / confirmed=false and reject invalid filter
  const onlyConfirmed = await (await apiRequest("/api/profile/facts?confirmed=true", { cookie: cookieA })).json() as {
    facts: CareerFactPayload[];
  };
  assert.deepEqual(onlyConfirmed.facts.map((f) => f.id), [expFact.id]);

  const onlyUnconfirmed = await (await apiRequest("/api/profile/facts?confirmed=false", { cookie: cookieA })).json() as {
    facts: CareerFactPayload[];
  };
  assert.deepEqual(onlyUnconfirmed.facts.map((f) => f.id), [langFact.id]);
  assert.equal((await apiRequest("/api/profile/facts?confirmed=maybe", { cookie: cookieA })).status, 400);

  // Link second skill via POST /api/profile/skills with factIds and verify bundle sync
  const pgSkillRes = await apiRequest("/api/profile/skills", {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({
      name: "PostgreSQL",
      category: "technical",
      factIds: [expFact.id],
    }),
  });
  assert.equal(pgSkillRes.status, 201);
  const pgSkill = await pgSkillRes.json() as SkillPayload;
  assert.deepEqual(pgSkill.factIds, [expFact.id]);

  const bundleRes = await apiRequest("/api/profile", { cookie: cookieA });
  assert.equal(bundleRes.status, 200);
  const bundle = await bundleRes.json() as {
    skills: SkillPayload[];
    facts: CareerFactPayload[];
  };
  const bundleExp = bundle.facts.find((f) => f.id === expFact.id);
  assert.deepEqual(bundleExp?.skillIds, [skillAId, pgSkill.id].sort((a, b) => a - b));

  // Deleting a skill cascades only join rows and preserves the linked fact
  assert.equal((await apiRequest(`/api/profile/skills/${pgSkill.id}`, { method: "DELETE", cookie: cookieA })).status, 204);
  const factsAfterSkillDelete = await (await apiRequest("/api/profile/facts?confirmed=true", { cookie: cookieA })).json() as {
    facts: CareerFactPayload[];
  };
  assert.deepEqual(factsAfterSkillDelete.facts[0].skillIds, [skillAId]);

  // Cross-account access returns 404
  assert.equal(
    (await apiRequest(`/api/profile/facts/${expFact.id}/confirm`, {
      method: "POST",
      cookie: cookieB,
      body: JSON.stringify({ confirmed: false }),
    })).status,
    404,
  );
  assert.equal((await apiRequest(`/api/profile/facts/${expFact.id}`, { method: "DELETE", cookie: cookieB })).status, 404);

  // Unconfirm and delete fact
  const unconfirmFact = await apiRequest(`/api/profile/facts/${expFact.id}/confirm`, {
    method: "POST",
    cookie: cookieA,
    body: JSON.stringify({ confirmed: false }),
  });
  assert.equal(unconfirmFact.status, 200);
  assert.equal(((await unconfirmFact.json()) as CareerFactPayload).confirmed, false);
  assert.equal((await apiRequest(`/api/profile/facts/${langFact.id}`, { method: "DELETE", cookie: cookieA })).status, 204);
});

test("profile endpoints enforce HTTP media type, size limit, and revoked session rejection", async () => {
  const cookie = await signInAs("fictional-profile-c", "Fictional.Profile.C@Example.test");

  const wrongMediaType = await apiRequest("/api/profile", {
    method: "PUT",
    cookie,
    contentType: "text/plain",
    body: JSON.stringify({ displayName: "Aino" }),
  });
  assert.equal(wrongMediaType.status, 415);
  assertSecurityHeaders(wrongMediaType.headers);

  const oversized = await apiRequest("/api/profile/facts", {
    method: "POST",
    cookie,
    body: JSON.stringify({ category: "other", title: "Big", summary: "x".repeat(65536) }),
  });
  assert.equal(oversized.status, 413);
  assertSecurityHeaders(oversized.headers);

  const signOut = await fetch(`${origin}/auth/sign-out`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: origin, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(signOut.status, 204);

  assert.equal((await apiRequest("/api/profile", { cookie })).status, 401);
  assert.equal(
    (await apiRequest("/api/profile", {
      method: "PUT",
      cookie,
      body: JSON.stringify({ displayName: "After sign-out" }),
    })).status,
    401,
  );
});
