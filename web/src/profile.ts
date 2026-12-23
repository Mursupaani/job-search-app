import { maxSourceUrlLength, parseSafeSourceUrl } from "./postings.ts";

export const skillCategories = ["technical", "professional"] as const;
export type SkillCategory = (typeof skillCategories)[number];

export const skillCategoryLabels: Record<SkillCategory, string> = {
  technical: "Technical",
  professional: "Professional",
};

export const factCategories = [
  "experience",
  "education",
  "language",
  "project",
  "certification",
  "volunteering",
  "hobby",
  "other",
] as const;
export type FactCategory = (typeof factCategories)[number];

export const factCategoryLabels: Record<FactCategory, string> = {
  experience: "Work experience",
  education: "Education",
  language: "Language",
  project: "Project",
  certification: "Certification",
  volunteering: "Volunteering",
  hobby: "Hobby",
  other: "Other",
};

export const factProficiencies = [
  "native",
  "fluent",
  "professional",
  "intermediate",
  "basic",
] as const;
export type FactProficiency = (typeof factProficiencies)[number];

export const factProficiencyLabels: Record<FactProficiency, string> = {
  native: "Native",
  fluent: "Fluent",
  professional: "Professional",
  intermediate: "Intermediate",
  basic: "Basic",
};

export const profileSources = ["manual", "cv_extract", "interview"] as const;
export type ProfileSource = (typeof profileSources)[number];

export const profileSourceLabels: Record<ProfileSource, string> = {
  manual: "Manual",
  cv_extract: "CV extract",
  interview: "Interview",
};

export interface CareerProfile {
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

export interface ProfileInput {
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
}

export interface ProfileDetailsDraft {
  displayName: string;
  headline: string;
  introduction: string;
  contactEmail: string;
  phone: string;
  city: string;
  country: string;
  streetAddress: string;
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
}

export interface ProfileLink {
  id: number;
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileLinkInput {
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
}

export interface ProfileLinkDraft {
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
}

export interface ProfileSkill {
  id: number;
  name: string;
  category: SkillCategory;
  proficiency: string | null;
  notes: string | null;
  source: ProfileSource;
  confirmed: boolean;
  confirmedAt: string | null;
  extractionNote?: string | null;
  factIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface SkillInput {
  name: string;
  category: SkillCategory;
  proficiency: string | null;
  notes: string | null;
  factIds: number[];
}

export interface SkillDraft {
  name: string;
  category: SkillCategory;
  proficiency: string;
  notes: string;
  factIds: number[];
}

export interface CareerFact {
  id: number;
  category: FactCategory;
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
  proficiency: FactProficiency | null;
  proficiencyLevel: string | null;
  source: ProfileSource;
  confirmed: boolean;
  confirmedAt: string | null;
  extractionNote?: string | null;
  skillIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface CareerFactInput {
  category: FactCategory;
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
  proficiency: FactProficiency | null;
  proficiencyLevel: string | null;
  skillIds: number[];
}

export interface CareerFactDraft {
  category: FactCategory;
  title: string;
  organization: string;
  organizationDescription: string;
  summary: string;
  outcomes: string;
  context: string;
  startMonth: string;
  endMonth: string;
  duration: string;
  recency: string;
  proficiency: FactProficiency | "";
  proficiencyLevel: string;
  skillIds: number[];
}

export interface SkillUsageFactDraft {
  category: FactCategory;
  title: string;
  summary: string;
  outcomes: string;
  context: string;
  startMonth: string;
  endMonth: string;
  duration: string;
  recency: string;
}

export interface ProfileBundle {
  profile: CareerProfile;
  links: ProfileLink[];
  skills: ProfileSkill[];
  facts: CareerFact[];
}

export type ValidationResult<T, Field extends string> =
  | { ok: true; value: T }
  | { ok: false; error: string; fieldErrors: Partial<Record<Field, string>> };

const singleLineControlPattern = /[\u0000-\u001F\u007F]/;
const multiLineControlPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const yearMonthPattern = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/** Returns the default empty career profile before any user edits are saved. */
export function createDefaultProfile(): CareerProfile {
  return {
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
  };
}

function validateTextInput(
  raw: string,
  label: string,
  maxLength: number,
  options: { required?: boolean; multiLine?: boolean } = {},
): { ok: true; value: string | null } | { ok: false; error: string } {
  const pattern = options.multiLine ? multiLineControlPattern : singleLineControlPattern;
  if (pattern.test(raw)) {
    return {
      ok: false,
      error: `${label} cannot contain control characters.`,
    };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    if (options.required) {
      return { ok: false, error: `${label} is required.` };
    }
    return { ok: true, value: null };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be at most ${maxLength} characters.` };
  }
  return { ok: true, value: trimmed };
}

function validateOptionalEmailInput(
  raw: string,
  label: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (singleLineControlPattern.test(raw)) {
    return { ok: false, error: `${label} cannot contain control characters.` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (trimmed.length > 254 || /\s/.test(trimmed) || !emailPattern.test(trimmed)) {
    return { ok: false, error: "Enter a valid contact email address." };
  }
  const localPart = trimmed.split("@", 1)[0];
  if (localPart.length === 0 || localPart.length > 64) {
    return { ok: false, error: "Enter a valid contact email address." };
  }
  return { ok: true, value: trimmed };
}

export type ProfileDetailsField =
  | "displayName"
  | "headline"
  | "introduction"
  | "contactEmail"
  | "phone"
  | "city"
  | "country"
  | "streetAddress";

/** Validates and normalizes application & contact details before PUT /api/profile. */
export function validateProfileDetailsDraft(
  draft: ProfileDetailsDraft,
): ValidationResult<ProfileInput, ProfileDetailsField> {
  const fieldErrors: Partial<Record<ProfileDetailsField, string>> = {};

  const displayName = validateTextInput(draft.displayName, "Display name", 120);
  if (!displayName.ok) fieldErrors.displayName = displayName.error;

  const headline = validateTextInput(draft.headline, "Headline", 200);
  if (!headline.ok) fieldErrors.headline = headline.error;

  const introduction = validateTextInput(draft.introduction, "Introduction", 2000, {
    multiLine: true,
  });
  if (!introduction.ok) fieldErrors.introduction = introduction.error;

  const contactEmail = validateOptionalEmailInput(draft.contactEmail, "Contact email");
  if (!contactEmail.ok) fieldErrors.contactEmail = contactEmail.error;

  const phone = validateTextInput(draft.phone, "Phone", 50);
  if (!phone.ok) fieldErrors.phone = phone.error;

  const city = validateTextInput(draft.city, "City", 120);
  if (!city.ok) fieldErrors.city = city.error;

  const country = validateTextInput(draft.country, "Country", 120);
  if (!country.ok) fieldErrors.country = country.error;

  const streetAddress = validateTextInput(draft.streetAddress, "Street address", 200);
  if (!streetAddress.ok) fieldErrors.streetAddress = streetAddress.error;

  const firstError = Object.values(fieldErrors)[0];
  if (firstError !== undefined) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return {
    ok: true,
    value: {
      displayName: displayName.ok ? (displayName.value ?? "") : "",
      headline: headline.ok ? headline.value : null,
      introduction: introduction.ok ? introduction.value : null,
      contactEmail: contactEmail.ok ? contactEmail.value : null,
      phone: phone.ok ? phone.value : null,
      city: city.ok ? city.value : null,
      country: country.ok ? country.value : null,
      streetAddress: streetAddress.ok ? streetAddress.value : null,
      includeEmailOnCv: draft.includeEmailOnCv,
      includeEmailOnCoverLetter: draft.includeEmailOnCoverLetter,
      includePhoneOnCv: draft.includePhoneOnCv,
      includePhoneOnCoverLetter: draft.includePhoneOnCoverLetter,
      includeCityOnCv: draft.includeCityOnCv,
      includeCityOnCoverLetter: draft.includeCityOnCoverLetter,
      includeCountryOnCv: draft.includeCountryOnCv,
      includeCountryOnCoverLetter: draft.includeCountryOnCoverLetter,
      includeStreetAddressOnCv: draft.includeStreetAddressOnCv,
      includeStreetAddressOnCoverLetter: draft.includeStreetAddressOnCoverLetter,
    },
  };
}

export type ProfileLinkField = "label" | "url";

/** Validates a custom link label and http/https URL before saving. */
export function validateProfileLinkDraft(
  draft: ProfileLinkDraft,
): ValidationResult<ProfileLinkInput, ProfileLinkField> {
  const fieldErrors: Partial<Record<ProfileLinkField, string>> = {};

  const label = validateTextInput(draft.label, "Label", 120, { required: true });
  if (!label.ok) {
    fieldErrors.label = label.error;
  }

  let validUrl = "";
  if (singleLineControlPattern.test(draft.url)) {
    fieldErrors.url = "URL cannot contain control characters.";
  } else {
    const trimmedUrl = draft.url.trim();
    if (trimmedUrl === "") {
      fieldErrors.url = "URL is required.";
    } else if (trimmedUrl.length > maxSourceUrlLength) {
      fieldErrors.url = `URL must be at most ${maxSourceUrlLength} characters.`;
    } else if (parseSafeSourceUrl(trimmedUrl) === null) {
      fieldErrors.url = "Enter a valid http:// or https:// URL.";
    } else {
      validUrl = trimmedUrl;
    }
  }

  const firstError = fieldErrors.label ?? fieldErrors.url;
  if (firstError !== undefined) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return {
    ok: true,
    value: {
      label: label.ok ? (label.value ?? "") : "",
      url: validUrl,
      includeOnCv: draft.includeOnCv,
      includeOnCoverLetter: draft.includeOnCoverLetter,
    },
  };
}

/** Moves a link from fromIndex to toIndex immutably and re-indexes sortOrder (0..n-1). */
export function reorderProfileLinks(
  links: readonly ProfileLink[],
  fromIndex: number,
  toIndex: number,
): ProfileLink[] | null {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= links.length ||
    toIndex >= links.length ||
    fromIndex === toIndex
  ) {
    return null;
  }
  const next = [...links];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((link, index) => ({ ...link, sortOrder: index }));
}

/** Single-pointer accessible alternative to drag-and-drop (WCAG 2.2 SC 2.5.7). */
export function moveProfileLink(
  links: readonly ProfileLink[],
  linkId: number,
  direction: "up" | "down",
): ProfileLink[] | null {
  const index = links.findIndex((link) => link.id === linkId);
  if (index === -1) {
    return null;
  }
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  return reorderProfileLinks(links, index, targetIndex);
}

/** Reorders links by dragged and drop-target link IDs. */
export function reorderProfileLinksById(
  links: readonly ProfileLink[],
  draggedId: number,
  targetId: number,
): ProfileLink[] | null {
  const fromIndex = links.findIndex((link) => link.id === draggedId);
  const toIndex = links.findIndex((link) => link.id === targetId);
  if (fromIndex === -1 || toIndex === -1) {
    return null;
  }
  return reorderProfileLinks(links, fromIndex, toIndex);
}

function normalizePositiveIdList(ids: readonly number[], maxItems = 50): number[] {
  const unique = new Set<number>();
  for (const id of ids) {
    if (Number.isSafeInteger(id) && id > 0) {
      unique.add(id);
      if (unique.size >= maxItems) {
        break;
      }
    }
  }
  return [...unique].sort((a, b) => a - b);
}

export type SkillField = "name" | "category" | "proficiency" | "notes";

/** Validates a skill draft before POST/PUT /api/profile/skills. */
export function validateSkillDraft(
  draft: SkillDraft,
): ValidationResult<SkillInput, SkillField> {
  const fieldErrors: Partial<Record<SkillField, string>> = {};

  const name = validateTextInput(draft.name, "Skill name", 120, { required: true });
  if (!name.ok) {
    fieldErrors.name = name.error;
  }

  if (!skillCategories.includes(draft.category)) {
    fieldErrors.category = "Choose Technical or Professional.";
  }

  const proficiency = validateTextInput(draft.proficiency, "Proficiency", 80);
  if (!proficiency.ok) {
    fieldErrors.proficiency = proficiency.error;
  }

  const notes = validateTextInput(draft.notes, "Notes", 500, { multiLine: true });
  if (!notes.ok) {
    fieldErrors.notes = notes.error;
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError !== undefined) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return {
    ok: true,
    value: {
      name: name.ok ? (name.value ?? "") : "",
      category: draft.category,
      proficiency: proficiency.ok ? proficiency.value : null,
      notes: notes.ok ? notes.value : null,
      factIds: normalizePositiveIdList(draft.factIds),
    },
  };
}

function validateOptionalYearMonth(
  raw: string,
  label: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (singleLineControlPattern.test(raw)) {
    return { ok: false, error: `${label} cannot contain control characters.` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (!yearMonthPattern.test(trimmed)) {
    return { ok: false, error: `${label} must use YYYY-MM (for example, 2025-03).` };
  }
  return { ok: true, value: trimmed };
}

export type CareerFactField =
  | "category"
  | "title"
  | "organization"
  | "organizationDescription"
  | "summary"
  | "outcomes"
  | "context"
  | "startMonth"
  | "endMonth"
  | "duration"
  | "recency"
  | "proficiency"
  | "proficiencyLevel";

/** Validates a career fact draft before POST/PUT /api/profile/facts. */
export function validateCareerFactDraft(
  draft: CareerFactDraft,
): ValidationResult<CareerFactInput, CareerFactField> {
  const fieldErrors: Partial<Record<CareerFactField, string>> = {};

  if (!factCategories.includes(draft.category)) {
    fieldErrors.category = "Select a valid category.";
  }

  const title = validateTextInput(draft.title, "Title", 200, { required: true });
  if (!title.ok) fieldErrors.title = title.error;

  const organization = validateTextInput(draft.organization, "Organization", 200);
  if (!organization.ok) fieldErrors.organization = organization.error;

  const organizationDescription = validateTextInput(
    draft.organizationDescription,
    "AI-safe organization description",
    500,
    { multiLine: true },
  );
  if (!organizationDescription.ok) {
    fieldErrors.organizationDescription = organizationDescription.error;
  }

  const summary = validateTextInput(draft.summary, "Summary", 4000, {
    required: true,
    multiLine: true,
  });
  if (!summary.ok) fieldErrors.summary = summary.error;

  const outcomes = validateTextInput(draft.outcomes, "Outcomes", 2000, { multiLine: true });
  if (!outcomes.ok) fieldErrors.outcomes = outcomes.error;

  const context = validateTextInput(draft.context, "Context", 1000, { multiLine: true });
  if (!context.ok) fieldErrors.context = context.error;

  const startMonth = validateOptionalYearMonth(draft.startMonth, "Start month");
  if (!startMonth.ok) fieldErrors.startMonth = startMonth.error;

  const endMonth = validateOptionalYearMonth(draft.endMonth, "End month");
  if (!endMonth.ok) fieldErrors.endMonth = endMonth.error;

  if (
    startMonth.ok &&
    endMonth.ok &&
    startMonth.value !== null &&
    endMonth.value !== null &&
    endMonth.value < startMonth.value
  ) {
    fieldErrors.endMonth = "End month cannot be earlier than start month.";
  }

  const duration = validateTextInput(draft.duration, "Duration", 120);
  if (!duration.ok) fieldErrors.duration = duration.error;

  const recency = validateTextInput(draft.recency, "Recency", 120);
  if (!recency.ok) fieldErrors.recency = recency.error;

  let proficiency: FactProficiency | null = null;
  let proficiencyLevel: string | null = null;
  if (draft.category === "language") {
    if (draft.proficiency !== "") {
      if (!factProficiencies.includes(draft.proficiency)) {
        fieldErrors.proficiency = "Select a valid language proficiency.";
      } else {
        proficiency = draft.proficiency;
      }
    }
    const levelResult = validateTextInput(draft.proficiencyLevel, "Proficiency level", 40);
    if (!levelResult.ok) {
      fieldErrors.proficiencyLevel = levelResult.error;
    } else {
      proficiencyLevel = levelResult.value;
    }
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError !== undefined) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return {
    ok: true,
    value: {
      category: draft.category,
      title: title.ok ? (title.value ?? "") : "",
      organization: organization.ok ? organization.value : null,
      organizationDescription: organizationDescription.ok ? organizationDescription.value : null,
      summary: summary.ok ? (summary.value ?? "") : "",
      outcomes: outcomes.ok ? outcomes.value : null,
      context: context.ok ? context.value : null,
      startMonth: startMonth.ok ? startMonth.value : null,
      endMonth: endMonth.ok ? endMonth.value : null,
      duration: duration.ok ? duration.value : null,
      recency: recency.ok ? recency.value : null,
      proficiency,
      proficiencyLevel,
      skillIds: normalizePositiveIdList(draft.skillIds),
    },
  };
}

export type SkillUsageFactField =
  | "category"
  | "title"
  | "summary"
  | "outcomes"
  | "context"
  | "startMonth"
  | "endMonth"
  | "duration"
  | "recency";

/** Validates the optional "How I used this skill" section into a CareerFactInput. */
export function validateSkillUsageFactDraft(
  draft: SkillUsageFactDraft,
): ValidationResult<CareerFactInput, SkillUsageFactField> {
  const result = validateCareerFactDraft({
    ...draft,
    organization: "",
    organizationDescription: "",
    proficiency: "",
    proficiencyLevel: "",
    skillIds: [],
  });
  if (!result.ok) {
    const fieldErrors: Partial<Record<SkillUsageFactField, string>> = {};
    for (const key of [
      "category",
      "title",
      "summary",
      "outcomes",
      "context",
      "startMonth",
      "endMonth",
      "duration",
      "recency",
    ] as const) {
      if (result.fieldErrors[key]) {
        fieldErrors[key] = result.fieldErrors[key];
      }
    }
    return { ok: false, error: result.error, fieldErrors };
  }
  return result;
}

function addIdSorted(ids: readonly number[], idToAdd: number): number[] {
  if (ids.includes(idToAdd)) {
    return [...ids];
  }
  return [...ids, idToAdd].sort((a, b) => a - b);
}

function removeId(ids: readonly number[], idToRemove: number): number[] {
  return ids.filter((id) => id !== idToRemove);
}

/** Updates every fact's skillIds to stay consistent with a saved skill's factIds. */
export function applySkillToFacts(
  facts: readonly CareerFact[],
  skill: ProfileSkill,
): CareerFact[] {
  const linkedFactIds = new Set(skill.factIds);
  return facts.map((fact) => ({
    ...fact,
    skillIds: linkedFactIds.has(fact.id)
      ? addIdSorted(fact.skillIds, skill.id)
      : removeId(fact.skillIds, skill.id),
  }));
}

/** Removes a deleted skill's ID from all facts' skillIds arrays. */
export function removeSkillFromFacts(
  facts: readonly CareerFact[],
  deletedSkillId: number,
): CareerFact[] {
  return facts.map((fact) => ({
    ...fact,
    skillIds: removeId(fact.skillIds, deletedSkillId),
  }));
}

/** Updates every skill's factIds to stay consistent with a saved career fact's skillIds. */
export function applyFactToSkills(
  skills: readonly ProfileSkill[],
  fact: CareerFact,
): ProfileSkill[] {
  const linkedSkillIds = new Set(fact.skillIds);
  return skills.map((skill) => ({
    ...skill,
    factIds: linkedSkillIds.has(skill.id)
      ? addIdSorted(skill.factIds, fact.id)
      : removeId(skill.factIds, fact.id),
  }));
}

/** Removes a deleted career fact's ID from all skills' factIds arrays. */
export function removeFactFromSkills(
  skills: readonly ProfileSkill[],
  deletedFactId: number,
): ProfileSkill[] {
  return skills.map((skill) => ({
    ...skill,
    factIds: removeId(skill.factIds, deletedFactId),
  }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isNullableIsoTimestamp(value: unknown): value is string | null {
  return value === null || isIsoTimestamp(value);
}

function isPositiveIntArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isPositiveSafeInt);
}

function isMember<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/** Runtime type guard for CareerProfile payloads returned by /api/profile. */
export function isCareerProfile(value: unknown): value is CareerProfile {
  if (!isRecord(value)) return false;
  return (
    typeof value.displayName === "string" &&
    isNullableString(value.headline) &&
    isNullableString(value.introduction) &&
    isNullableString(value.contactEmail) &&
    isNullableString(value.phone) &&
    isNullableString(value.city) &&
    isNullableString(value.country) &&
    isNullableString(value.streetAddress) &&
    typeof value.includeEmailOnCv === "boolean" &&
    typeof value.includeEmailOnCoverLetter === "boolean" &&
    typeof value.includePhoneOnCv === "boolean" &&
    typeof value.includePhoneOnCoverLetter === "boolean" &&
    typeof value.includeCityOnCv === "boolean" &&
    typeof value.includeCityOnCoverLetter === "boolean" &&
    typeof value.includeCountryOnCv === "boolean" &&
    typeof value.includeCountryOnCoverLetter === "boolean" &&
    typeof value.includeStreetAddressOnCv === "boolean" &&
    typeof value.includeStreetAddressOnCoverLetter === "boolean" &&
    isNullableIsoTimestamp(value.updatedAt)
  );
}

/** Runtime type guard for ProfileLink payloads returned by /api/profile/links*. */
export function isProfileLink(value: unknown): value is ProfileLink {
  if (!isRecord(value)) return false;
  return (
    isPositiveSafeInt(value.id) &&
    typeof value.label === "string" &&
    typeof value.url === "string" &&
    typeof value.includeOnCv === "boolean" &&
    typeof value.includeOnCoverLetter === "boolean" &&
    isNonNegativeSafeInt(value.sortOrder) &&
    isIsoTimestamp(value.createdAt) &&
    isIsoTimestamp(value.updatedAt)
  );
}

/** Runtime type guard for ProfileSkill payloads returned by /api/profile/skills*. */
export function isProfileSkill(value: unknown): value is ProfileSkill {
  if (!isRecord(value)) return false;
  if (typeof value.confirmed !== "boolean" || !isNullableIsoTimestamp(value.confirmedAt)) {
    return false;
  }
  if ((value.confirmed === true) !== (value.confirmedAt !== null)) {
    return false;
  }
  return (
    isPositiveSafeInt(value.id) &&
    typeof value.name === "string" &&
    isMember(value.category, skillCategories) &&
    isNullableString(value.proficiency) &&
    isNullableString(value.notes) &&
    isMember(value.source, profileSources) &&
    isPositiveIntArray(value.factIds) &&
    isIsoTimestamp(value.createdAt) &&
    isIsoTimestamp(value.updatedAt)
  );
}

/** Runtime type guard for CareerFact payloads returned by /api/profile/facts*. */
export function isCareerFact(value: unknown): value is CareerFact {
  if (!isRecord(value)) return false;
  if (typeof value.confirmed !== "boolean" || !isNullableIsoTimestamp(value.confirmedAt)) {
    return false;
  }
  if ((value.confirmed === true) !== (value.confirmedAt !== null)) {
    return false;
  }
  const validProficiency =
    value.proficiency === null || isMember(value.proficiency, factProficiencies);
  return (
    isPositiveSafeInt(value.id) &&
    isMember(value.category, factCategories) &&
    typeof value.title === "string" &&
    isNullableString(value.organization) &&
    isNullableString(value.organizationDescription) &&
    typeof value.summary === "string" &&
    isNullableString(value.outcomes) &&
    isNullableString(value.context) &&
    isNullableString(value.startMonth) &&
    isNullableString(value.endMonth) &&
    isNullableString(value.duration) &&
    isNullableString(value.recency) &&
    validProficiency &&
    isNullableString(value.proficiencyLevel) &&
    isMember(value.source, profileSources) &&
    isPositiveIntArray(value.skillIds) &&
    isIsoTimestamp(value.createdAt) &&
    isIsoTimestamp(value.updatedAt)
  );
}

/** Runtime type guard for GET /api/profile bundle payloads. */
export function isProfileBundle(value: unknown): value is ProfileBundle {
  if (!isRecord(value)) return false;
  return (
    isCareerProfile(value.profile) &&
    Array.isArray(value.links) &&
    value.links.every(isProfileLink) &&
    Array.isArray(value.skills) &&
    value.skills.every(isProfileSkill) &&
    Array.isArray(value.facts) &&
    value.facts.every(isCareerFact)
  );
}

export { yearMonthPattern };
