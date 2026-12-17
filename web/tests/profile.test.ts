import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFactToSkills,
  applySkillToFacts,
  createDefaultProfile,
  isCareerFact,
  isCareerProfile,
  isProfileBundle,
  isProfileLink,
  isProfileSkill,
  moveProfileLink,
  removeFactFromSkills,
  removeSkillFromFacts,
  reorderProfileLinks,
  reorderProfileLinksById,
  validateCareerFactDraft,
  validateProfileDetailsDraft,
  validateProfileLinkDraft,
  validateSkillDraft,
  validateSkillUsageFactDraft,
  type CareerFact,
  type ProfileLink,
  type ProfileSkill,
} from "../src/profile.ts";

test("createDefaultProfile sets expected contact defaults with street address off", () => {
  const profile = createDefaultProfile();
  assert.deepEqual(profile, {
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
  });
});

test("validateProfileDetailsDraft trims optional fields, rejects invalid email/control chars/lengths, and reports per-field errors", () => {
  const valid = validateProfileDetailsDraft({
    displayName: "  Aino Example  ",
    headline: "  Software Engineer  ",
    introduction: "  Line 1\nLine 2  ",
    contactEmail: "  aino.applications@example.test  ",
    phone: "  +358 00 000 0000 ",
    city: " Helsinki ",
    country: " Finland ",
    streetAddress: "   ",
    includeEmailOnCv: true,
    includeEmailOnCoverLetter: false,
    includePhoneOnCv: true,
    includePhoneOnCoverLetter: true,
    includeCityOnCv: true,
    includeCityOnCoverLetter: true,
    includeCountryOnCv: true,
    includeCountryOnCoverLetter: true,
    includeStreetAddressOnCv: false,
    includeStreetAddressOnCoverLetter: false,
  });

  assert.deepEqual(valid, {
    ok: true,
    value: {
      displayName: "Aino Example",
      headline: "Software Engineer",
      introduction: "Line 1\nLine 2",
      contactEmail: "aino.applications@example.test",
      phone: "+358 00 000 0000",
      city: "Helsinki",
      country: "Finland",
      streetAddress: null,
      includeEmailOnCv: true,
      includeEmailOnCoverLetter: false,
      includePhoneOnCv: true,
      includePhoneOnCoverLetter: true,
      includeCityOnCv: true,
      includeCityOnCoverLetter: true,
      includeCountryOnCv: true,
      includeCountryOnCoverLetter: true,
      includeStreetAddressOnCv: false,
      includeStreetAddressOnCoverLetter: false,
    },
  });

  const invalid = validateProfileDetailsDraft({
    ...createDefaultProfile(),
    displayName: "A".repeat(121),
    headline: "Line1\nLine2",
    introduction: "Hello\u0000World",
    contactEmail: "not-an-email",
    phone: "1".repeat(51),
    city: "C".repeat(121),
    country: "K".repeat(121),
    streetAddress: "S".repeat(201),
  });

  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.fieldErrors.displayName);
    assert.ok(invalid.fieldErrors.headline);
    assert.ok(invalid.fieldErrors.introduction);
    assert.ok(invalid.fieldErrors.contactEmail);
    assert.ok(invalid.fieldErrors.phone);
    assert.ok(invalid.fieldErrors.city);
    assert.ok(invalid.fieldErrors.country);
    assert.ok(invalid.fieldErrors.streetAddress);
  }
});

test("validateProfileLinkDraft enforces required label and http/https URL", () => {
  const valid = validateProfileLinkDraft({
    label: "  GitHub  ",
    url: "  https://github.example.test/applicant  ",
    includeOnCv: true,
    includeOnCoverLetter: false,
  });
  assert.deepEqual(valid, {
    ok: true,
    value: {
      label: "GitHub",
      url: "https://github.example.test/applicant",
      includeOnCv: true,
      includeOnCoverLetter: false,
    },
  });

  const missing = validateProfileLinkDraft({
    label: "   ",
    url: "javascript:alert(1)",
    includeOnCv: true,
    includeOnCoverLetter: true,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.ok(missing.fieldErrors.label);
    assert.ok(missing.fieldErrors.url);
  }
});

test("link reorder helpers move links immutably and re-index sortOrder", () => {
  const sampleLinks: ProfileLink[] = [
    {
      id: 10,
      label: "GitHub",
      url: "https://github.example.test/a",
      includeOnCv: true,
      includeOnCoverLetter: true,
      sortOrder: 0,
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    },
    {
      id: 20,
      label: "Portfolio",
      url: "https://portfolio.example.test",
      includeOnCv: true,
      includeOnCoverLetter: false,
      sortOrder: 1,
      createdAt: "2026-12-17T10:01:00.000Z",
      updatedAt: "2026-12-17T10:01:00.000Z",
    },
    {
      id: 30,
      label: "Blog",
      url: "https://blog.example.test",
      includeOnCv: false,
      includeOnCoverLetter: true,
      sortOrder: 2,
      createdAt: "2026-12-17T10:02:00.000Z",
      updatedAt: "2026-12-17T10:02:00.000Z",
    },
  ];

  const reordered = reorderProfileLinks(sampleLinks, 2, 0);
  assert.ok(reordered);
  assert.deepEqual(
    reordered.map((link) => ({ id: link.id, sortOrder: link.sortOrder })),
    [
      { id: 30, sortOrder: 0 },
      { id: 10, sortOrder: 1 },
      { id: 20, sortOrder: 2 },
    ],
  );
  // Original array remains untouched.
  assert.deepEqual(
    sampleLinks.map((link) => link.id),
    [10, 20, 30],
  );

  assert.equal(reorderProfileLinks(sampleLinks, 1, 1), null);
  assert.equal(reorderProfileLinks(sampleLinks, -1, 1), null);
  assert.equal(reorderProfileLinks(sampleLinks, 0, 3), null);

  const movedDown = moveProfileLink(sampleLinks, 10, "down");
  assert.ok(movedDown);
  assert.deepEqual(
    movedDown.map((link) => ({ id: link.id, sortOrder: link.sortOrder })),
    [
      { id: 20, sortOrder: 0 },
      { id: 10, sortOrder: 1 },
      { id: 30, sortOrder: 2 },
    ],
  );

  assert.equal(moveProfileLink(sampleLinks, 10, "up"), null);
  assert.equal(moveProfileLink(sampleLinks, 30, "down"), null);
  assert.equal(moveProfileLink(sampleLinks, 999, "up"), null);

  const dragged = reorderProfileLinksById(sampleLinks, 10, 30);
  assert.ok(dragged);
  assert.deepEqual(
    dragged.map((link) => link.id),
    [20, 30, 10],
  );
  assert.equal(reorderProfileLinksById(sampleLinks, 10, 10), null);
});

test("validateSkillDraft enforces required name, category, optional lengths, and unique positive factIds", () => {
  const valid = validateSkillDraft({
    name: "  TypeScript  ",
    category: "technical",
    proficiency: "  Proficient  ",
    notes: "  Used for APIs\nand React UIs  ",
    factIds: [5, 2, 5, 0, -1],
  });
  assert.deepEqual(valid, {
    ok: true,
    value: {
      name: "TypeScript",
      category: "technical",
      proficiency: "Proficient",
      notes: "Used for APIs\nand React UIs",
      factIds: [2, 5],
    },
  });

  const invalid = validateSkillDraft({
    name: "   ",
    category: "professional",
    proficiency: "P".repeat(81),
    notes: "bad\u0000notes",
    factIds: [],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.fieldErrors.name);
    assert.ok(invalid.fieldErrors.proficiency);
    assert.ok(invalid.fieldErrors.notes);
  }
});

test("validateCareerFactDraft enforces required fields, YYYY-MM order, and language proficiency rules", () => {
  const experience = validateCareerFactDraft({
    category: "experience",
    title: "  Backend Developer  ",
    organization: "  Example Corp  ",
    organizationDescription: "  SaaS platform  ",
    summary: "  Built PostgreSQL APIs  ",
    outcomes: "  Reduced latency  ",
    context: "  Small team  ",
    startMonth: "2024-01",
    endMonth: "2025-06",
    duration: "18 months",
    recency: "Current",
    proficiency: "fluent",
    proficiencyLevel: "C1",
    skillIds: [3, 1, 3],
  });
  assert.deepEqual(experience, {
    ok: true,
    value: {
      category: "experience",
      title: "Backend Developer",
      organization: "Example Corp",
      organizationDescription: "SaaS platform",
      summary: "Built PostgreSQL APIs",
      outcomes: "Reduced latency",
      context: "Small team",
      startMonth: "2024-01",
      endMonth: "2025-06",
      duration: "18 months",
      recency: "Current",
      proficiency: null,
      proficiencyLevel: null,
      skillIds: [1, 3],
    },
  });

  const language = validateCareerFactDraft({
    category: "language",
    title: "Finnish",
    organization: "",
    organizationDescription: "",
    summary: "Working proficiency.",
    outcomes: "",
    context: "",
    startMonth: "",
    endMonth: "",
    duration: "",
    recency: "",
    proficiency: "professional",
    proficiencyLevel: "  YKI 4  ",
    skillIds: [],
  });
  assert.equal(language.ok, true);
  if (language.ok) {
    assert.equal(language.value.proficiency, "professional");
    assert.equal(language.value.proficiencyLevel, "YKI 4");
  }

  const invalid = validateCareerFactDraft({
    category: "experience",
    title: "",
    organization: "Org\nLine",
    organizationDescription: "",
    summary: "   ",
    outcomes: "",
    context: "",
    startMonth: "2025-08",
    endMonth: "2025-02",
    duration: "",
    recency: "",
    proficiency: "",
    proficiencyLevel: "",
    skillIds: [],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.fieldErrors.title);
    assert.ok(invalid.fieldErrors.organization);
    assert.ok(invalid.fieldErrors.summary);
    assert.ok(invalid.fieldErrors.endMonth);
  }
});

test("validateSkillUsageFactDraft creates a CareerFactInput and rejects invalid months or missing fields", () => {
  const valid = validateSkillUsageFactDraft({
    category: "project",
    title: "  CLI Migration Tool  ",
    summary: "  Built automated schema checks.  ",
    outcomes: "  Zero regressions.  ",
    context: "  Internal tooling  ",
    startMonth: "2025-01",
    endMonth: "2025-04",
    duration: "4 months",
    recency: "Recent",
  });
  assert.deepEqual(valid, {
    ok: true,
    value: {
      category: "project",
      title: "CLI Migration Tool",
      organization: null,
      organizationDescription: null,
      summary: "Built automated schema checks.",
      outcomes: "Zero regressions.",
      context: "Internal tooling",
      startMonth: "2025-01",
      endMonth: "2025-04",
      duration: "4 months",
      recency: "Recent",
      proficiency: null,
      proficiencyLevel: null,
      skillIds: [],
    },
  });

  const invalid = validateSkillUsageFactDraft({
    category: "experience",
    title: "",
    summary: "",
    outcomes: "",
    context: "",
    startMonth: "2025-99",
    endMonth: "2024-01",
    duration: "",
    recency: "",
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.fieldErrors.title);
    assert.ok(invalid.fieldErrors.summary);
    assert.ok(invalid.fieldErrors.startMonth);
  }
});

test("skill and fact sync helpers keep linked IDs sorted and bidirectional", () => {
  const skills: ProfileSkill[] = [
    {
      id: 1,
      name: "TypeScript",
      category: "technical",
      proficiency: null,
      notes: null,
      source: "manual",
      confirmed: true,
      confirmedAt: "2026-12-17T10:00:00.000Z",
      factIds: [10],
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    },
    {
      id: 2,
      name: "PostgreSQL",
      category: "technical",
      proficiency: null,
      notes: null,
      source: "manual",
      confirmed: true,
      confirmedAt: "2026-12-17T10:00:00.000Z",
      factIds: [],
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    },
  ];
  const facts: CareerFact[] = [
    {
      id: 10,
      category: "experience",
      title: "Backend Role",
      organization: null,
      organizationDescription: null,
      summary: "Built APIs",
      outcomes: null,
      context: null,
      startMonth: null,
      endMonth: null,
      duration: null,
      recency: null,
      proficiency: null,
      proficiencyLevel: null,
      source: "manual",
      confirmed: true,
      confirmedAt: "2026-12-17T10:00:00.000Z",
      skillIds: [1],
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    },
    {
      id: 20,
      category: "project",
      title: "Tracker",
      organization: null,
      organizationDescription: null,
      summary: "Built tracker",
      outcomes: null,
      context: null,
      startMonth: null,
      endMonth: null,
      duration: null,
      recency: null,
      proficiency: null,
      proficiencyLevel: null,
      source: "manual",
      confirmed: false,
      confirmedAt: null,
      skillIds: [],
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    },
  ];

  const factsAfterSkillUpdate = applySkillToFacts(facts, { ...skills[0], factIds: [20] });
  assert.deepEqual(factsAfterSkillUpdate[0].skillIds, []);
  assert.deepEqual(factsAfterSkillUpdate[1].skillIds, [1]);

  const factsAfterSkillDelete = removeSkillFromFacts(factsAfterSkillUpdate, 1);
  assert.deepEqual(factsAfterSkillDelete[1].skillIds, []);

  const skillsAfterFactUpdate = applyFactToSkills(skills, { ...facts[1], skillIds: [1, 2] });
  assert.deepEqual(skillsAfterFactUpdate[0].factIds, [10, 20]);
  assert.deepEqual(skillsAfterFactUpdate[1].factIds, [20]);

  const skillsAfterFactDelete = removeFactFromSkills(skillsAfterFactUpdate, 20);
  assert.deepEqual(skillsAfterFactDelete[0].factIds, [10]);
  assert.deepEqual(skillsAfterFactDelete[1].factIds, []);
});

test("runtime payload guards accept valid profile bundle entities and reject malformed payloads", () => {
  const profile = createDefaultProfile();
  const link: ProfileLink = {
    id: 1,
    label: "GitHub",
    url: "https://github.example.test/u",
    includeOnCv: true,
    includeOnCoverLetter: true,
    sortOrder: 0,
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
  };
  const skill: ProfileSkill = {
    id: 2,
    name: "TypeScript",
    category: "technical",
    proficiency: "Proficient",
    notes: null,
    source: "manual",
    confirmed: true,
    confirmedAt: "2026-12-17T10:00:00.000Z",
    factIds: [3],
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
  };
  const fact: CareerFact = {
    id: 3,
    category: "language",
    title: "English",
    organization: null,
    organizationDescription: null,
    summary: "Daily engineering collaboration.",
    outcomes: null,
    context: null,
    startMonth: null,
    endMonth: null,
    duration: null,
    recency: null,
    proficiency: "fluent",
    proficiencyLevel: "C1",
    source: "manual",
    confirmed: false,
    confirmedAt: null,
    skillIds: [2],
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
  };

  assert.equal(isCareerProfile(profile), true);
  assert.equal(isProfileLink(link), true);
  assert.equal(isProfileSkill(skill), true);
  assert.equal(isCareerFact(fact), true);
  assert.equal(isProfileBundle({ profile, links: [link], skills: [skill], facts: [fact] }), true);

  assert.equal(isCareerProfile({ ...profile, includeEmailOnCv: "yes" }), false);
  assert.equal(isCareerProfile({ ...profile, updatedAt: "not-a-date" }), false);
  assert.equal(isProfileLink({ ...link, sortOrder: -1 }), false);
  assert.equal(isProfileLink({ ...link, id: 0 }), false);
  assert.equal(isProfileSkill({ ...skill, category: "other" }), false);
  assert.equal(isProfileSkill({ ...skill, confirmed: true, confirmedAt: null }), false);
  assert.equal(isCareerFact({ ...fact, category: "invalid" }), false);
  assert.equal(isCareerFact({ ...fact, proficiency: "expert" }), false);
  assert.equal(isCareerFact({ ...fact, skillIds: ["2"] }), false);
  assert.equal(isProfileBundle({ profile, links: [link], skills: [skill], facts: [null] }), false);
});
