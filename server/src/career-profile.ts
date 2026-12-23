import type { IncomingMessage, ServerResponse } from "node:http";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import { type QueryExecutor, withTransaction } from "./db.ts";
import { serializeJobRow, type JobRow } from "./jobs-routes.ts";
import { handleProfileOrPreferenceEvidenceChange } from "./posting-assessments.ts";
import {
  isJsonContentType,
  maxPgInt,
  parseHttpUrl,
  parsePositiveIntId,
  readJsonBody,
} from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";

const singleLineControlPattern = /[\u0000-\u001F\u007F]/;
const multiLineControlPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const maxLinkSortOrder = 1_000_000;

interface ProfileRow {
  display_name: string;
  headline: string | null;
  introduction: string | null;
  contact_email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  street_address: string | null;
  include_email_on_cv: boolean;
  include_email_on_cover_letter: boolean;
  include_phone_on_cv: boolean;
  include_phone_on_cover_letter: boolean;
  include_city_on_cv: boolean;
  include_city_on_cover_letter: boolean;
  include_country_on_cv: boolean;
  include_country_on_cover_letter: boolean;
  include_street_address_on_cv: boolean;
  include_street_address_on_cover_letter: boolean;
  updated_at: Date;
}

interface CareerProfile {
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

interface ProfileInput {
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

interface ProfileLinkRow {
  id: number;
  label: string;
  url: string;
  include_on_cv: boolean;
  include_on_cover_letter: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

interface ProfileLink {
  id: number;
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

interface ProfileLinkInput {
  label: string;
  url: string;
  includeOnCv: boolean;
  includeOnCoverLetter: boolean;
  sortOrder: number | null;
}

interface SkillRow {
  id: number;
  name: string;
  category: "technical" | "professional";
  proficiency: string | null;
  notes: string | null;
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmed_at: Date | null;
  extraction_note?: string | null;
  created_at: Date;
  updated_at: Date;
  fact_ids?: number[];
}

interface ProfileSkill {
  id: number;
  name: string;
  category: "technical" | "professional";
  proficiency: string | null;
  notes: string | null;
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmedAt: string | null;
  extractionNote: string | null;
  factIds: number[];
  createdAt: string;
  updatedAt: string;
}

interface SkillInput {
  name: string;
  category: "technical" | "professional";
  proficiency: string | null;
  notes: string | null;
  factIds: number[];
}

const skillCategories = ["technical", "professional"] as const;

const factCategories = [
  "experience",
  "education",
  "language",
  "project",
  "certification",
  "volunteering",
  "hobby",
  "other",
] as const;
const factProficiencies = [
  "native",
  "fluent",
  "professional",
  "intermediate",
  "basic",
] as const;
const yearMonthPattern = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

type FactCategory = (typeof factCategories)[number];
type FactProficiency = (typeof factProficiencies)[number];

interface CareerFactRow {
  id: number;
  category: FactCategory;
  title: string;
  organization: string | null;
  organization_description: string | null;
  summary: string;
  outcomes: string | null;
  context: string | null;
  start_month: string | null;
  end_month: string | null;
  duration: string | null;
  recency: string | null;
  proficiency: FactProficiency | null;
  proficiency_level: string | null;
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmed_at: Date | null;
  extraction_note?: string | null;
  created_at: Date;
  updated_at: Date;
  skill_ids?: number[];
}

interface CareerFact {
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
  source: "manual" | "cv_extract" | "interview";
  confirmed: boolean;
  confirmedAt: string | null;
  extractionNote: string | null;
  skillIds: number[];
  createdAt: string;
  updatedAt: string;
}

interface CareerFactInput {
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

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultProfile(): CareerProfile {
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

function formatProfile(row: ProfileRow): CareerProfile {
  return {
    displayName: row.display_name,
    headline: row.headline,
    introduction: row.introduction,
    contactEmail: row.contact_email,
    phone: row.phone,
    city: row.city,
    country: row.country,
    streetAddress: row.street_address,
    includeEmailOnCv: row.include_email_on_cv,
    includeEmailOnCoverLetter: row.include_email_on_cover_letter,
    includePhoneOnCv: row.include_phone_on_cv,
    includePhoneOnCoverLetter: row.include_phone_on_cover_letter,
    includeCityOnCv: row.include_city_on_cv,
    includeCityOnCoverLetter: row.include_city_on_cover_letter,
    includeCountryOnCv: row.include_country_on_cv,
    includeCountryOnCoverLetter: row.include_country_on_cover_letter,
    includeStreetAddressOnCv: row.include_street_address_on_cv,
    includeStreetAddressOnCoverLetter: row.include_street_address_on_cover_letter,
    updatedAt: row.updated_at.toISOString(),
  };
}

function formatLink(row: ProfileLinkRow): ProfileLink {
  return {
    id: row.id,
    label: row.label,
    url: row.url,
    includeOnCv: row.include_on_cv,
    includeOnCoverLetter: row.include_on_cover_letter,
    sortOrder: row.sort_order,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function parseOptionalNonNegativeInt(
  record: Record<string, unknown>,
  field: string,
): ParseResult<number | null> {
  if (!Object.hasOwn(record, field) || record[field] === undefined || record[field] === null) {
    return { ok: true, value: null };
  }
  const value = record[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > maxLinkSortOrder) {
    return { ok: false, error: `Invalid ${field}` };
  }
  return { ok: true, value };
}

function parseUniquePositiveIdArray(
  record: Record<string, unknown>,
  field: string,
  options: { required: boolean; maxItems: number },
): ParseResult<number[]> {
  if (!Object.hasOwn(record, field) || record[field] === undefined) {
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: [] };
  }
  const raw = record[field];
  if (!Array.isArray(raw)) {
    return { ok: false, error: `Expected array ${field}` };
  }
  if (raw.length > options.maxItems) {
    return { ok: false, error: `${field} exceeds ${options.maxItems} items` };
  }
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 1 || item > maxPgInt) {
      return { ok: false, error: `Invalid ID in ${field}` };
    }
    if (seen.has(item)) {
      return { ok: false, error: `Duplicate ID in ${field}` };
    }
    seen.add(item);
    ids.push(item);
  }
  return { ok: true, value: ids };
}

function formatFact(row: CareerFactRow, skillIds?: number[]): CareerFact {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    organization: row.organization,
    organizationDescription: row.organization_description,
    summary: row.summary,
    outcomes: row.outcomes,
    context: row.context,
    startMonth: row.start_month,
    endMonth: row.end_month,
    duration: row.duration,
    recency: row.recency,
    proficiency: row.proficiency,
    proficiencyLevel: row.proficiency_level,
    source: row.source,
    confirmed: row.confirmed,
    confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
    extractionNote: row.extraction_note ?? null,
    skillIds: skillIds ?? row.skill_ids ?? [],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function parseYearMonth(record: Record<string, unknown>, field: string): ParseResult<string | null> {
  const raw = Object.hasOwn(record, field) ? record[field] : undefined;
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string" || singleLineControlPattern.test(raw)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (!yearMonthPattern.test(trimmed)) {
    return { ok: false, error: `${field} must use YYYY-MM` };
  }
  return { ok: true, value: trimmed };
}

function parseFactInput(body: Record<string, unknown>): ParseResult<CareerFactInput> {
  const category = parseEnumField(body, "category", factCategories, { required: true });
  if (!category.ok) return category;
  const title = parseTextField(body, "title", 200, { required: true });
  if (!title.ok) return title;
  const organization = parseTextField(body, "organization", 200, { required: false });
  if (!organization.ok) return organization;
  const organizationDescription = parseTextField(body, "organizationDescription", 500, {
    required: false,
    multiLine: true,
  });
  if (!organizationDescription.ok) return organizationDescription;
  const summary = parseTextField(body, "summary", 4000, { required: true, multiLine: true });
  if (!summary.ok) return summary;
  const outcomes = parseTextField(body, "outcomes", 2000, { required: false, multiLine: true });
  if (!outcomes.ok) return outcomes;
  const context = parseTextField(body, "context", 1000, { required: false, multiLine: true });
  if (!context.ok) return context;
  const startMonth = parseYearMonth(body, "startMonth");
  if (!startMonth.ok) return startMonth;
  const endMonth = parseYearMonth(body, "endMonth");
  if (!endMonth.ok) return endMonth;
  if (startMonth.value && endMonth.value && endMonth.value < startMonth.value) {
    return { ok: false, error: "endMonth cannot be earlier than startMonth" };
  }
  const duration = parseTextField(body, "duration", 120, { required: false });
  if (!duration.ok) return duration;
  const recency = parseTextField(body, "recency", 120, { required: false });
  if (!recency.ok) return recency;
  const proficiency = parseEnumField(body, "proficiency", factProficiencies, { required: false });
  if (!proficiency.ok) return proficiency;
  const proficiencyLevel = parseTextField(body, "proficiencyLevel", 40, { required: false });
  if (!proficiencyLevel.ok) return proficiencyLevel;
  const skillIds = parseUniquePositiveIdArray(body, "skillIds", { required: false, maxItems: 50 });
  if (!skillIds.ok) return skillIds;

  return {
    ok: true,
    value: {
      category: category.value ?? "other",
      title: title.value ?? "",
      organization: organization.value,
      organizationDescription: organizationDescription.value,
      summary: summary.value ?? "",
      outcomes: outcomes.value,
      context: context.value,
      startMonth: startMonth.value,
      endMonth: endMonth.value,
      duration: duration.value,
      recency: recency.value,
      proficiency: proficiency.value,
      proficiencyLevel: proficiencyLevel.value,
      skillIds: skillIds.value,
    },
  };
}

function formatSkill(row: SkillRow, factIds?: number[]): ProfileSkill {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    proficiency: row.proficiency,
    notes: row.notes,
    source: row.source,
    confirmed: row.confirmed,
    confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
    extractionNote: row.extraction_note ?? null,
    factIds: factIds ?? row.fact_ids ?? [],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function parseEnumField<T extends string>(
  record: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
  options: { required: boolean },
): ParseResult<T | null> {
  const raw = Object.hasOwn(record, field) ? record[field] : undefined;
  if (raw === undefined || raw === null) {
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `Invalid ${field}` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }
  if (!(allowed as readonly string[]).includes(trimmed)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  return { ok: true, value: trimmed as T };
}

function parseConfirmBody(body: Record<string, unknown>): ParseResult<boolean> {
  if (!Object.hasOwn(body, "confirmed") || typeof body.confirmed !== "boolean") {
    return { ok: false, error: "Expected boolean confirmed" };
  }
  return { ok: true, value: body.confirmed };
}

function parseSkillInput(body: Record<string, unknown>): ParseResult<SkillInput> {
  const name = parseTextField(body, "name", 120, { required: true });
  if (!name.ok) return name;
  const category = parseEnumField(body, "category", skillCategories, { required: true });
  if (!category.ok) return category;
  const proficiency = parseTextField(body, "proficiency", 80, { required: false });
  if (!proficiency.ok) return proficiency;
  const notes = parseTextField(body, "notes", 500, { required: false, multiLine: true });
  if (!notes.ok) return notes;
  const factIds = parseUniquePositiveIdArray(body, "factIds", { required: false, maxItems: 50 });
  if (!factIds.ok) return factIds;

  return {
    ok: true,
    value: {
      name: name.value ?? "",
      category: category.value ?? "technical",
      proficiency: proficiency.value,
      notes: notes.value,
      factIds: factIds.value,
    },
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "23505";
}

async function verifyOwnedIds(
  client: QueryExecutor,
  table: "skills" | "career_facts",
  accountId: number,
  ids: number[],
  fieldName: string,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const sql = table === "skills"
    ? `SELECT id FROM skills WHERE account_id = $1 AND id = ANY($2::integer[])`
    : `SELECT id FROM career_facts WHERE account_id = $1 AND id = ANY($2::integer[])`;
  const found = await client.query<{ id: number }>(sql, [accountId, ids]);
  if (found.rows.length !== ids.length) {
    throw new ValidationError(`Invalid or unknown ID in ${fieldName}`);
  }
}

function parseLinkInput(body: Record<string, unknown>): ParseResult<ProfileLinkInput> {
  const label = parseTextField(body, "label", 120, { required: true });
  if (!label.ok) return label;
  const url = parseHttpUrl(Object.hasOwn(body, "url") ? body.url : undefined, "url", { required: true });
  if (!url.ok) return url;
  const includeOnCv = parseBooleanField(body, "includeOnCv", true);
  if (!includeOnCv.ok) return includeOnCv;
  const includeOnCoverLetter = parseBooleanField(body, "includeOnCoverLetter", true);
  if (!includeOnCoverLetter.ok) return includeOnCoverLetter;
  const sortOrder = parseOptionalNonNegativeInt(body, "sortOrder");
  if (!sortOrder.ok) return sortOrder;

  return {
    ok: true,
    value: {
      label: label.value ?? "",
      url: url.value ?? "",
      includeOnCv: includeOnCv.value,
      includeOnCoverLetter: includeOnCoverLetter.value,
      sortOrder: sortOrder.value,
    },
  };
}

function parseTextField(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  options: { required: boolean; multiLine?: boolean; emptyAsEmptyString?: boolean },
): ParseResult<string | null> {
  const raw = Object.hasOwn(record, field) ? record[field] : undefined;
  if (raw === undefined || raw === null) {
    if (options.emptyAsEmptyString) {
      return { ok: true, value: "" };
    }
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }

  const pattern = options.multiLine ? multiLineControlPattern : singleLineControlPattern;
  if (typeof raw !== "string" || pattern.test(raw)) {
    return { ok: false, error: `Invalid ${field}` };
  }

  const trimmed = raw.trim();
  if (trimmed === "") {
    if (options.emptyAsEmptyString) {
      return { ok: true, value: "" };
    }
    return options.required
      ? { ok: false, error: `${field} is required` }
      : { ok: true, value: null };
  }

  if (trimmed.length > maxLength) {
    return { ok: false, error: `${field} exceeds ${maxLength} characters` };
  }

  return { ok: true, value: trimmed };
}

function parseOptionalEmail(record: Record<string, unknown>, field: string): ParseResult<string | null> {
  const raw = Object.hasOwn(record, field) ? record[field] : undefined;
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string" || singleLineControlPattern.test(raw)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  if (trimmed.length > 254 || /\s/.test(trimmed) || !emailPattern.test(trimmed)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  const localPart = trimmed.split("@", 1)[0];
  if (localPart.length === 0 || localPart.length > 64) {
    return { ok: false, error: `Invalid ${field}` };
  }
  return { ok: true, value: trimmed };
}

function parseBooleanField(
  record: Record<string, unknown>,
  field: string,
  defaultValue: boolean,
): ParseResult<boolean> {
  if (!Object.hasOwn(record, field) || record[field] === undefined) {
    return { ok: true, value: defaultValue };
  }
  if (typeof record[field] !== "boolean") {
    return { ok: false, error: `Expected boolean ${field}` };
  }
  return { ok: true, value: record[field] as boolean };
}

function parseProfileInput(body: unknown): ParseResult<ProfileInput> {
  if (!isPlainObject(body)) {
    return { ok: false, error: "Expected a JSON object" };
  }

  const displayName = parseTextField(body, "displayName", 120, { required: false, emptyAsEmptyString: true });
  if (!displayName.ok) return displayName;
  const headline = parseTextField(body, "headline", 200, { required: false });
  if (!headline.ok) return headline;
  const introduction = parseTextField(body, "introduction", 2000, { required: false, multiLine: true });
  if (!introduction.ok) return introduction;
  const contactEmail = parseOptionalEmail(body, "contactEmail");
  if (!contactEmail.ok) return contactEmail;
  const phone = parseTextField(body, "phone", 50, { required: false });
  if (!phone.ok) return phone;
  const city = parseTextField(body, "city", 120, { required: false });
  if (!city.ok) return city;
  const country = parseTextField(body, "country", 120, { required: false });
  if (!country.ok) return country;
  const streetAddress = parseTextField(body, "streetAddress", 200, { required: false });
  if (!streetAddress.ok) return streetAddress;

  const includeEmailOnCv = parseBooleanField(body, "includeEmailOnCv", true);
  if (!includeEmailOnCv.ok) return includeEmailOnCv;
  const includeEmailOnCoverLetter = parseBooleanField(body, "includeEmailOnCoverLetter", true);
  if (!includeEmailOnCoverLetter.ok) return includeEmailOnCoverLetter;
  const includePhoneOnCv = parseBooleanField(body, "includePhoneOnCv", true);
  if (!includePhoneOnCv.ok) return includePhoneOnCv;
  const includePhoneOnCoverLetter = parseBooleanField(body, "includePhoneOnCoverLetter", true);
  if (!includePhoneOnCoverLetter.ok) return includePhoneOnCoverLetter;
  const includeCityOnCv = parseBooleanField(body, "includeCityOnCv", true);
  if (!includeCityOnCv.ok) return includeCityOnCv;
  const includeCityOnCoverLetter = parseBooleanField(body, "includeCityOnCoverLetter", true);
  if (!includeCityOnCoverLetter.ok) return includeCityOnCoverLetter;
  const includeCountryOnCv = parseBooleanField(body, "includeCountryOnCv", true);
  if (!includeCountryOnCv.ok) return includeCountryOnCv;
  const includeCountryOnCoverLetter = parseBooleanField(body, "includeCountryOnCoverLetter", true);
  if (!includeCountryOnCoverLetter.ok) return includeCountryOnCoverLetter;
  const includeStreetAddressOnCv = parseBooleanField(body, "includeStreetAddressOnCv", false);
  if (!includeStreetAddressOnCv.ok) return includeStreetAddressOnCv;
  const includeStreetAddressOnCoverLetter = parseBooleanField(body, "includeStreetAddressOnCoverLetter", false);
  if (!includeStreetAddressOnCoverLetter.ok) return includeStreetAddressOnCoverLetter;

  return {
    ok: true,
    value: {
      displayName: displayName.value ?? "",
      headline: headline.value,
      introduction: introduction.value,
      contactEmail: contactEmail.value,
      phone: phone.value,
      city: city.value,
      country: country.value,
      streetAddress: streetAddress.value,
      includeEmailOnCv: includeEmailOnCv.value,
      includeEmailOnCoverLetter: includeEmailOnCoverLetter.value,
      includePhoneOnCv: includePhoneOnCv.value,
      includePhoneOnCoverLetter: includePhoneOnCoverLetter.value,
      includeCityOnCv: includeCityOnCv.value,
      includeCityOnCoverLetter: includeCityOnCoverLetter.value,
      includeCountryOnCv: includeCountryOnCv.value,
      includeCountryOnCoverLetter: includeCountryOnCoverLetter.value,
      includeStreetAddressOnCv: includeStreetAddressOnCv.value,
      includeStreetAddressOnCoverLetter: includeStreetAddressOnCoverLetter.value,
    },
  };
}

function checkMutationAuthAndOrigin(
  request: IncomingMessage,
  response: ServerResponse,
): boolean {
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return false;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return false;
  }
  return true;
}

async function authenticateMutationBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Record<string, unknown> | null> {
  if (!checkMutationAuthAndOrigin(request, response)) {
    return null;
  }
  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Expected application/json" });
    return null;
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) {
    sendJson(
      response,
      bodyResult.status,
      { error: bodyResult.error },
      bodyResult.status === 413 ? { Connection: "close" } : undefined,
    );
    return null;
  }

  if (!isPlainObject(bodyResult.body)) {
    sendJson(response, 400, { error: "Expected a JSON object" });
    return null;
  }

  return bodyResult.body;
}

async function ensureProfileRow(client: QueryExecutor, accountId: number): Promise<void> {
  await client.query(
    `INSERT INTO profiles (account_id)
     VALUES ($1)
     ON CONFLICT (account_id) DO NOTHING`,
    [accountId],
  );
}

function handleProfileError(
  response: ServerResponse,
  route: string,
  error: unknown,
  fallbackMessage: string,
): void {
  if (error instanceof ValidationError) {
    sendJson(response, 400, { error: error.message });
    return;
  }
  if (error instanceof ConflictError) {
    sendJson(response, 409, { error: error.message });
    return;
  }
  logServerError(route, 500, error);
  if (!response.destroyed && !response.headersSent) {
    sendJson(response, 500, { error: fallbackMessage });
  }
}

async function selectProfileLinks(client: QueryExecutor, accountId: number): Promise<ProfileLink[]> {
  const result = await client.query<ProfileLinkRow>(
    `SELECT id, label, url, include_on_cv, include_on_cover_letter, sort_order, created_at, updated_at
     FROM profile_links
     WHERE account_id = $1
     ORDER BY sort_order ASC, id ASC`,
    [accountId],
  );
  return result.rows.map(formatLink);
}

async function selectSkills(
  client: QueryExecutor,
  accountId: number,
  categoryFilter: "technical" | "professional" | null = null,
): Promise<ProfileSkill[]> {
  const result = await client.query<SkillRow>(
    `SELECT s.id, s.name, s.category, s.proficiency, s.notes, s.source, s.confirmed, s.confirmed_at,
            s.extraction_note, s.created_at, s.updated_at,
            COALESCE(
              ARRAY_AGG(cfs.fact_id ORDER BY cfs.fact_id ASC) FILTER (WHERE cfs.fact_id IS NOT NULL),
              '{}'::integer[]
            ) AS fact_ids
     FROM skills s
     LEFT JOIN career_fact_skills cfs
       ON cfs.skill_id = s.id AND cfs.account_id = s.account_id
     WHERE s.account_id = $1
       AND ($2::text IS NULL OR s.category = $2)
     GROUP BY s.id
     ORDER BY s.category ASC, s.name ASC, s.id ASC`,
    [accountId, categoryFilter],
  );
  return result.rows.map((row) => formatSkill(row));
}

async function selectFacts(
  client: QueryExecutor,
  accountId: number,
  confirmedFilter: boolean | null = null,
): Promise<CareerFact[]> {
  const result = await client.query<CareerFactRow>(
    `SELECT cf.id, cf.category, cf.title, cf.organization, cf.organization_description,
            cf.summary, cf.outcomes, cf.context, cf.start_month, cf.end_month,
            cf.duration, cf.recency, cf.proficiency, cf.proficiency_level,
            cf.source, cf.confirmed, cf.confirmed_at, cf.extraction_note, cf.created_at, cf.updated_at,
            COALESCE(
              ARRAY_AGG(cfs.skill_id ORDER BY cfs.skill_id ASC) FILTER (WHERE cfs.skill_id IS NOT NULL),
              '{}'::integer[]
            ) AS skill_ids
     FROM career_facts cf
     LEFT JOIN career_fact_skills cfs
       ON cfs.fact_id = cf.id AND cfs.account_id = cf.account_id
     WHERE cf.account_id = $1
       AND ($2::boolean IS NULL OR cf.confirmed = $2)
     GROUP BY cf.id
     ORDER BY cf.id ASC`,
    [accountId, confirmedFilter],
  );
  return result.rows.map((row) => formatFact(row));
}

async function getProfileBundle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const session = await runWithSession(request, async (client, accountId) => {
      const profileResult = await client.query<ProfileRow>(
        `SELECT display_name, headline, introduction, contact_email, phone, city, country, street_address,
                include_email_on_cv, include_email_on_cover_letter,
                include_phone_on_cv, include_phone_on_cover_letter,
                include_city_on_cv, include_city_on_cover_letter,
                include_country_on_cv, include_country_on_cover_letter,
                include_street_address_on_cv, include_street_address_on_cover_letter,
                updated_at
         FROM profiles
         WHERE account_id = $1`,
        [accountId],
      );
      const profile = profileResult.rows[0]
        ? formatProfile(profileResult.rows[0])
        : defaultProfile();
      const links = await selectProfileLinks(client, accountId);
      const skills = await selectSkills(client, accountId);
      const facts = await selectFacts(client, accountId);
      return {
        profile,
        links,
        skills,
        facts,
      };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 200, session.result);
  } catch (error) {
    handleProfileError(response, "GET /api/profile", error, "Could not load career profile");
  }
}

async function upsertProfile(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseProfileInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, async (client, accountId) => {
      const v = input.value;
      const result = await client.query<ProfileRow>(
        `INSERT INTO profiles (
           account_id, display_name, headline, introduction, contact_email, phone,
           city, country, street_address,
           include_email_on_cv, include_email_on_cover_letter,
           include_phone_on_cv, include_phone_on_cover_letter,
           include_city_on_cv, include_city_on_cover_letter,
           include_country_on_cv, include_country_on_cover_letter,
           include_street_address_on_cv, include_street_address_on_cover_letter
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
         ON CONFLICT (account_id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           headline = EXCLUDED.headline,
           introduction = EXCLUDED.introduction,
           contact_email = EXCLUDED.contact_email,
           phone = EXCLUDED.phone,
           city = EXCLUDED.city,
           country = EXCLUDED.country,
           street_address = EXCLUDED.street_address,
           include_email_on_cv = EXCLUDED.include_email_on_cv,
           include_email_on_cover_letter = EXCLUDED.include_email_on_cover_letter,
           include_phone_on_cv = EXCLUDED.include_phone_on_cv,
           include_phone_on_cover_letter = EXCLUDED.include_phone_on_cover_letter,
           include_city_on_cv = EXCLUDED.include_city_on_cv,
           include_city_on_cover_letter = EXCLUDED.include_city_on_cover_letter,
           include_country_on_cv = EXCLUDED.include_country_on_cv,
           include_country_on_cover_letter = EXCLUDED.include_country_on_cover_letter,
           include_street_address_on_cv = EXCLUDED.include_street_address_on_cv,
           include_street_address_on_cover_letter = EXCLUDED.include_street_address_on_cover_letter,
           updated_at = CURRENT_TIMESTAMP
         RETURNING display_name, headline, introduction, contact_email, phone, city, country, street_address,
                   include_email_on_cv, include_email_on_cover_letter,
                   include_phone_on_cv, include_phone_on_cover_letter,
                   include_city_on_cv, include_city_on_cover_letter,
                   include_country_on_cv, include_country_on_cover_letter,
                   include_street_address_on_cv, include_street_address_on_cover_letter,
                   updated_at`,
        [
          accountId,
          v.displayName,
          v.headline,
          v.introduction,
          v.contactEmail,
          v.phone,
          v.city,
          v.country,
          v.streetAddress,
          v.includeEmailOnCv,
          v.includeEmailOnCoverLetter,
          v.includePhoneOnCv,
          v.includePhoneOnCoverLetter,
          v.includeCityOnCv,
          v.includeCityOnCoverLetter,
          v.includeCountryOnCv,
          v.includeCountryOnCoverLetter,
          v.includeStreetAddressOnCv,
          v.includeStreetAddressOnCoverLetter,
        ],
      );
      return { profile: formatProfile(result.rows[0]) };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 200, session.result);
  } catch (error) {
    handleProfileError(response, "PUT /api/profile", error, "Could not save career profile");
  }
}

function send204(response: ServerResponse): void {
  applySecurityHeaders(response);
  response.writeHead(204).end();
}

async function syncCareerFactSkills(
  client: QueryExecutor,
  accountId: number,
  ownerColumn: "fact_id" | "skill_id",
  ownerId: number,
  linkedIds: number[],
  replaceExisting: boolean,
): Promise<number[]> {
  if (replaceExisting) {
    const deleteSql = ownerColumn === "fact_id"
      ? `DELETE FROM career_fact_skills WHERE fact_id = $1 AND account_id = $2`
      : `DELETE FROM career_fact_skills WHERE skill_id = $1 AND account_id = $2`;
    await client.query(deleteSql, [ownerId, accountId]);
  }
  if (linkedIds.length > 0) {
    const insertSql = ownerColumn === "fact_id"
      ? `INSERT INTO career_fact_skills (account_id, fact_id, skill_id)
         SELECT $1, $3, linked_id
         FROM UNNEST($2::integer[]) AS linked_id`
      : `INSERT INTO career_fact_skills (account_id, fact_id, skill_id)
         SELECT $1, linked_id, $3
         FROM UNNEST($2::integer[]) AS linked_id`;
    await client.query(insertSql, [accountId, linkedIds, ownerId]);
  }
  return [...linkedIds].sort((a, b) => a - b);
}

async function deleteOwnedResource(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
  options: {
    table: "profile_links" | "skills" | "career_facts";
    route: string;
    notFoundMessage: string;
    errorMessage: string;
  },
): Promise<void> {
  try {
    if (!checkMutationAuthAndOrigin(request, response)) {
      return;
    }

    const resourceId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (resourceId === null) {
        return { deleted: false, wake: false };
      }
      if (options.table === "profile_links") {
        const deleted = await client.query(
          `DELETE FROM profile_links WHERE id = $1 AND account_id = $2`,
          [resourceId, accountId],
        );
        return { deleted: (deleted.rowCount ?? 0) > 0, wake: false };
      }
      const sql = options.table === "skills"
        ? `DELETE FROM skills WHERE id = $1 AND account_id = $2 RETURNING confirmed`
        : `DELETE FROM career_facts WHERE id = $1 AND account_id = $2 RETURNING confirmed`;
      const deleted = await client.query<{ confirmed: boolean }>(sql, [resourceId, accountId]);
      if ((deleted.rowCount ?? 0) === 0) {
        return { deleted: false, wake: false };
      }
      let wake = false;
      if (deleted.rows[0]?.confirmed) {
        const ev = await handleProfileOrPreferenceEvidenceChange(client, accountId);
        wake = ev.queuedJobIds.length > 0;
      }
      return { deleted: true, wake };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result.deleted) {
      sendJson(response, 404, { error: options.notFoundMessage });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    send204(response);
  } catch (error) {
    handleProfileError(response, options.route, error, options.errorMessage);
  }
}

async function listLinks(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, (client, accountId) => selectProfileLinks(client, accountId));
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { links: session.result });
  } catch (error) {
    handleProfileError(response, "GET /api/profile/links", error, "Could not load profile links");
  }
}

async function createLink(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseLinkInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        await ensureProfileRow(client, accountId);
        let sortOrder = input.value.sortOrder;
        if (sortOrder === null) {
          const maxResult = await client.query<{ next_order: number }>(
            `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
             FROM profile_links
             WHERE account_id = $1`,
            [accountId],
          );
          sortOrder = maxResult.rows[0].next_order;
        }
        const inserted = await client.query<ProfileLinkRow>(
          `INSERT INTO profile_links (account_id, label, url, include_on_cv, include_on_cover_letter, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, label, url, include_on_cv, include_on_cover_letter, sort_order, created_at, updated_at`,
          [
            accountId,
            input.value.label,
            input.value.url,
            input.value.includeOnCv,
            input.value.includeOnCoverLetter,
            sortOrder,
          ],
        );
        return formatLink(inserted.rows[0]);
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 201, session.result, {
      Location: `/api/profile/links/${session.result.id}`,
    });
  } catch (error) {
    handleProfileError(response, "POST /api/profile/links", error, "Could not create profile link");
  }
}

async function reorderLinks(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const linkIds = parseUniquePositiveIdArray(body, "linkIds", { required: true, maxItems: 100 });
    if (!linkIds.ok) {
      sendJson(response, 400, { error: linkIds.error });
      return;
    }

    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        const existingResult = await client.query<{ id: number }>(
          `SELECT id FROM profile_links WHERE account_id = $1`,
          [accountId],
        );
        const existingIds = new Set(existingResult.rows.map((row) => row.id));
        if (
          existingIds.size !== linkIds.value.length ||
          !linkIds.value.every((id) => existingIds.has(id))
        ) {
          throw new ValidationError("linkIds must include every link on your profile");
        }

        if (linkIds.value.length > 0) {
          const positions = linkIds.value.map((_, index) => index);
          await client.query(
            `UPDATE profile_links AS pl
             SET sort_order = ordered.new_order,
                 updated_at = CURRENT_TIMESTAMP
             FROM UNNEST($2::integer[], $3::integer[]) AS ordered(link_id, new_order)
             WHERE pl.account_id = $1 AND pl.id = ordered.link_id`,
            [accountId, linkIds.value, positions],
          );
        }

        return selectProfileLinks(client, accountId);
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 200, { links: session.result });
  } catch (error) {
    handleProfileError(response, "PUT /api/profile/links/order", error, "Could not reorder profile links");
  }
}

async function updateLinkById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseLinkInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const linkId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (linkId === null) {
        return null;
      }
      const updated = await client.query<ProfileLinkRow>(
        `UPDATE profile_links
         SET label = $3,
             url = $4,
             include_on_cv = $5,
             include_on_cover_letter = $6,
             sort_order = COALESCE($7, sort_order),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND account_id = $2
         RETURNING id, label, url, include_on_cv, include_on_cover_letter, sort_order, created_at, updated_at`,
        [
          linkId,
          accountId,
          input.value.label,
          input.value.url,
          input.value.includeOnCv,
          input.value.includeOnCoverLetter,
          input.value.sortOrder,
        ],
      );
      return updated.rows[0] ? formatLink(updated.rows[0]) : null;
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Link not found" });
      return;
    }
    sendJson(response, 200, session.result);
  } catch (error) {
    handleProfileError(response, "PUT /api/profile/links/:id", error, "Could not update profile link");
  }
}

async function listSkills(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, async (client, accountId) => {
      const requestUrl = new URL(request.url ?? "/api/profile/skills", "https://127.0.0.1");
      const rawCategory = requestUrl.searchParams.get("category");
      let categoryFilter: "technical" | "professional" | null = null;
      if (rawCategory !== null) {
        if (rawCategory !== "technical" && rawCategory !== "professional") {
          throw new ValidationError("Invalid category filter");
        }
        categoryFilter = rawCategory;
      }
      return selectSkills(client, accountId, categoryFilter);
    });
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { skills: session.result });
  } catch (error) {
    handleProfileError(response, "GET /api/profile/skills", error, "Could not load skills");
  }
}

async function createSkill(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseSkillInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        await ensureProfileRow(client, accountId);
        await verifyOwnedIds(client, "career_facts", accountId, input.value.factIds, "factIds");

        let insertedRow: SkillRow;
        try {
          const inserted = await client.query<SkillRow>(
            `INSERT INTO skills (account_id, name, category, proficiency, notes, source, confirmed, confirmed_at)
             VALUES ($1, $2, $3, $4, $5, 'manual', true, CURRENT_TIMESTAMP)
             RETURNING id, name, category, proficiency, notes, source, confirmed, confirmed_at, created_at, updated_at`,
            [accountId, input.value.name, input.value.category, input.value.proficiency, input.value.notes],
          );
          insertedRow = inserted.rows[0];
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new ConflictError("A skill with this name already exists");
          }
          throw error;
        }

        const sortedFactIds = await syncCareerFactSkills(
          client,
          accountId,
          "skill_id",
          insertedRow.id,
          input.value.factIds,
          false,
        );
        return formatSkill(insertedRow, sortedFactIds);
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 201, session.result, {
      Location: `/api/profile/skills/${session.result.id}`,
    });
  } catch (error) {
    handleProfileError(response, "POST /api/profile/skills", error, "Could not create skill");
  }
}

async function updateSkillById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseSkillInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const skillId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        if (skillId === null) {
          return null;
        }
        await verifyOwnedIds(client, "career_facts", accountId, input.value.factIds, "factIds");

        let updatedRow: SkillRow | undefined;
        try {
          const updated = await client.query<SkillRow>(
            `UPDATE skills
             SET name = $3,
                 category = $4,
                 proficiency = $5,
                 notes = $6,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND account_id = $2
             RETURNING id, name, category, proficiency, notes, source, confirmed, confirmed_at, extraction_note, created_at, updated_at`,
            [
              skillId,
              accountId,
              input.value.name,
              input.value.category,
              input.value.proficiency,
              input.value.notes,
            ],
          );
          updatedRow = updated.rows[0];
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new ConflictError("A skill with this name already exists");
          }
          throw error;
        }

        if (!updatedRow) {
          return null;
        }

        const sortedFactIds = await syncCareerFactSkills(
          client,
          accountId,
          "skill_id",
          skillId,
          input.value.factIds,
          true,
        );
        let wake = false;
        if (updatedRow.confirmed) {
          const ev = await handleProfileOrPreferenceEvidenceChange(client, accountId);
          wake = ev.queuedJobIds.length > 0;
        }
        return { skill: formatSkill(updatedRow, sortedFactIds), wake };
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Skill not found" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, session.result.skill);
  } catch (error) {
    handleProfileError(response, "PUT /api/profile/skills/:id", error, "Could not update skill");
  }
}

async function confirmSkillById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const confirmed = parseConfirmBody(body);
    if (!confirmed.ok) {
      sendJson(response, 400, { error: confirmed.error });
      return;
    }

    const skillId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (skillId === null) {
        return null;
      }
      const updated = await client.query<SkillRow>(
        `UPDATE skills
         SET confirmed = $3,
             confirmed_at = CASE WHEN $3 THEN COALESCE(confirmed_at, CURRENT_TIMESTAMP) ELSE NULL END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND account_id = $2
         RETURNING id, name, category, proficiency, notes, source, confirmed, confirmed_at, extraction_note, created_at, updated_at`,
        [skillId, accountId, confirmed.value],
      );
      if (!updated.rows[0]) {
        return null;
      }
      const factIdsResult = await client.query<{ fact_id: number }>(
        `SELECT fact_id FROM career_fact_skills WHERE skill_id = $1 AND account_id = $2 ORDER BY fact_id ASC`,
        [skillId, accountId],
      );
      const ev = await handleProfileOrPreferenceEvidenceChange(client, accountId);
      return {
        skill: formatSkill(updated.rows[0], factIdsResult.rows.map((row) => row.fact_id)),
        wake: ev.queuedJobIds.length > 0,
      };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Skill not found" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, session.result.skill);
  } catch (error) {
    handleProfileError(response, "POST /api/profile/skills/:id/confirm", error, "Could not update skill confirmation");
  }
}

async function listFacts(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const session = await runWithSession(request, async (client, accountId) => {
      const requestUrl = new URL(request.url ?? "/api/profile/facts", "https://127.0.0.1");
      const rawConfirmed = requestUrl.searchParams.get("confirmed");
      let confirmedFilter: boolean | null = null;
      if (rawConfirmed !== null) {
        if (rawConfirmed === "true") {
          confirmedFilter = true;
        } else if (rawConfirmed === "false") {
          confirmedFilter = false;
        } else {
          throw new ValidationError("Invalid confirmed filter");
        }
      }
      return selectFacts(client, accountId, confirmedFilter);
    });
    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    sendJson(response, 200, { facts: session.result });
  } catch (error) {
    handleProfileError(response, "GET /api/profile/facts", error, "Could not load career facts");
  }
}

async function createFact(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseFactInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        await ensureProfileRow(client, accountId);
        await verifyOwnedIds(client, "skills", accountId, input.value.skillIds, "skillIds");

        const v = input.value;
        const inserted = await client.query<CareerFactRow>(
          `INSERT INTO career_facts (
             account_id, category, title, organization, organization_description,
             summary, outcomes, context, start_month, end_month,
             duration, recency, proficiency, proficiency_level,
             source, confirmed, confirmed_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'manual', false, NULL)
           RETURNING id, category, title, organization, organization_description,
                     summary, outcomes, context, start_month, end_month,
                     duration, recency, proficiency, proficiency_level,
                     source, confirmed, confirmed_at, created_at, updated_at`,
          [
            accountId,
            v.category,
            v.title,
            v.organization,
            v.organizationDescription,
            v.summary,
            v.outcomes,
            v.context,
            v.startMonth,
            v.endMonth,
            v.duration,
            v.recency,
            v.proficiency,
            v.proficiencyLevel,
          ],
        );
        const insertedRow = inserted.rows[0];

        const sortedSkillIds = await syncCareerFactSkills(
          client,
          accountId,
          "fact_id",
          insertedRow.id,
          v.skillIds,
          false,
        );
        return formatFact(insertedRow, sortedSkillIds);
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }

    sendJson(response, 201, session.result, {
      Location: `/api/profile/facts/${session.result.id}`,
    });
  } catch (error) {
    handleProfileError(response, "POST /api/profile/facts", error, "Could not create career fact");
  }
}

async function updateFactById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const input = parseFactInput(body);
    if (!input.ok) {
      sendJson(response, 400, { error: input.error });
      return;
    }

    const factId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, (_pool, accountId) =>
      withTransaction(async (client) => {
        if (factId === null) {
          return null;
        }
        await verifyOwnedIds(client, "skills", accountId, input.value.skillIds, "skillIds");

        const v = input.value;
        const updated = await client.query<CareerFactRow>(
          `UPDATE career_facts
           SET category = $3,
               title = $4,
               organization = $5,
               organization_description = $6,
               summary = $7,
               outcomes = $8,
               context = $9,
               start_month = $10,
               end_month = $11,
               duration = $12,
               recency = $13,
               proficiency = $14,
               proficiency_level = $15,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND account_id = $2
           RETURNING id, category, title, organization, organization_description,
                     summary, outcomes, context, start_month, end_month,
                     duration, recency, proficiency, proficiency_level,
                     source, confirmed, confirmed_at, extraction_note, created_at, updated_at`,
          [
            factId,
            accountId,
            v.category,
            v.title,
            v.organization,
            v.organizationDescription,
            v.summary,
            v.outcomes,
            v.context,
            v.startMonth,
            v.endMonth,
            v.duration,
            v.recency,
            v.proficiency,
            v.proficiencyLevel,
          ],
        );
        const updatedRow = updated.rows[0];
        if (!updatedRow) {
          return null;
        }

        const sortedSkillIds = await syncCareerFactSkills(
          client,
          accountId,
          "fact_id",
          factId,
          v.skillIds,
          true,
        );
        let wake = false;
        if (updatedRow.confirmed) {
          const ev = await handleProfileOrPreferenceEvidenceChange(client, accountId);
          wake = ev.queuedJobIds.length > 0;
        }
        return { fact: formatFact(updatedRow, sortedSkillIds), wake };
      }),
    );

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Career fact not found" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, session.result.fact);
  } catch (error) {
    handleProfileError(response, "PUT /api/profile/facts/:id", error, "Could not update career fact");
  }
}

async function confirmFactById(
  request: IncomingMessage,
  response: ServerResponse,
  rawId: string,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const confirmed = parseConfirmBody(body);
    if (!confirmed.ok) {
      sendJson(response, 400, { error: confirmed.error });
      return;
    }

    const factId = parsePositiveIntId(rawId);
    const session = await runWithSession(request, async (client, accountId) => {
      if (factId === null) {
        return null;
      }
      const updated = await client.query<CareerFactRow>(
        `UPDATE career_facts
         SET confirmed = $3,
             confirmed_at = CASE WHEN $3 THEN COALESCE(confirmed_at, CURRENT_TIMESTAMP) ELSE NULL END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND account_id = $2
         RETURNING id, category, title, organization, organization_description,
                   summary, outcomes, context, start_month, end_month,
                   duration, recency, proficiency, proficiency_level,
                   source, confirmed, confirmed_at, extraction_note, created_at, updated_at`,
        [factId, accountId, confirmed.value],
      );
      if (!updated.rows[0]) {
        return null;
      }
      const skillIdsResult = await client.query<{ skill_id: number }>(
        `SELECT skill_id FROM career_fact_skills WHERE fact_id = $1 AND account_id = $2 ORDER BY skill_id ASC`,
        [factId, accountId],
      );
      const ev = await handleProfileOrPreferenceEvidenceChange(client, accountId);
      return {
        fact: formatFact(updated.rows[0], skillIdsResult.rows.map((row) => row.skill_id)),
        wake: ev.queuedJobIds.length > 0,
      };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (!session.result) {
      sendJson(response, 404, { error: "Career fact not found" });
      return;
    }
    if (session.result.wake) wakeSharedBackgroundWorker();
    sendJson(response, 200, session.result.fact);
  } catch (error) {
    handleProfileError(response, "POST /api/profile/facts/:id/confirm", error, "Could not update fact confirmation");
  }
}

async function startCvExtract(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const body = await authenticateMutationBody(request, response);
    if (!body) return;

    const rawText = typeof body.text === "string" ? body.text : "";
    const trimmed = rawText.trim();
    if (trimmed.length === 0 || trimmed.length > 200_000 || rawText.includes("\u0000")) {
      sendJson(response, 400, { error: "Provide non-empty CV text (max 200,000 characters)." });
      return;
    }

    let uploadedFileId: number | null = null;
    if (body.uploadedFileId !== undefined && body.uploadedFileId !== null) {
      if (typeof body.uploadedFileId !== "number" || !Number.isSafeInteger(body.uploadedFileId) || body.uploadedFileId <= 0) {
        sendJson(response, 400, { error: "Invalid uploadedFileId." });
        return;
      }
      uploadedFileId = body.uploadedFileId;
    }

    const session = await runWithSession(request, async (client, accountId) => {
      if (uploadedFileId !== null) {
        const fileCheck = await client.query(
          "SELECT 1 FROM uploaded_files WHERE id = $1 AND owner_id = $2",
          [uploadedFileId, accountId],
        );
        if (fileCheck.rowCount === 0) {
          return { kind: "not_found" as const };
        }
      }
      const inserted = await client.query<JobRow>(
        `INSERT INTO background_jobs (
           owner_id, job_type, uploaded_file_id, status, input_payload
         )
         VALUES ($1, 'cv_extract', $2, 'queued', $3::jsonb)
         RETURNING id, owner_id, job_type, posting_id, uploaded_file_id, status,
                   ai_request_attempt_id, result_summary, error_message, run_after,
                   attempts, created_at, updated_at, completed_at`,
        [accountId, uploadedFileId, JSON.stringify({ text: trimmed })],
      );
      return { kind: "created" as const, job: serializeJobRow(inserted.rows[0]) };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    if (session.result.kind === "not_found") {
      sendJson(response, 404, { error: "Uploaded CV file not found." });
      return;
    }
    wakeSharedBackgroundWorker();
    sendJson(response, 201, { job: session.result.job }, {
      Location: `/api/jobs/${session.result.job.id}`,
    });
  } catch (error) {
    handleProfileError(response, "POST /api/profile/cv-extract", error, "Could not queue CV extraction");
  }
}

/** Routes authenticated career profile, links, skills, and facts API requests. */
export async function handleProfileRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  if (path === "/api/profile/cv-extract") {
    if (request.method === "POST") {
      await startCvExtract(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }

  if (path === "/api/profile") {
    if (request.method === "GET") {
      await getProfileBundle(request, response);
      return;
    }
    if (request.method === "PUT") {
      await upsertProfile(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or PUT" }, { Allow: "GET, PUT" });
    return;
  }

  if (path === "/api/profile/links") {
    if (request.method === "GET") {
      await listLinks(request, response);
      return;
    }
    if (request.method === "POST") {
      await createLink(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
    return;
  }

  if (path === "/api/profile/links/order") {
    if (request.method === "PUT") {
      await reorderLinks(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use PUT" }, { Allow: "PUT" });
    return;
  }

  const linkMatch = /^\/api\/profile\/links\/([^/]+)$/.exec(path);
  if (linkMatch) {
    if (request.method === "PUT") {
      await updateLinkById(request, response, linkMatch[1]);
      return;
    }
    if (request.method === "DELETE") {
      await deleteOwnedResource(request, response, linkMatch[1], {
        table: "profile_links",
        route: "DELETE /api/profile/links/:id",
        notFoundMessage: "Link not found",
        errorMessage: "Could not delete profile link",
      });
      return;
    }
    sendJson(response, 405, { error: "Use PUT or DELETE" }, { Allow: "PUT, DELETE" });
    return;
  }

  if (path === "/api/profile/skills") {
    if (request.method === "GET") {
      await listSkills(request, response);
      return;
    }
    if (request.method === "POST") {
      await createSkill(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
    return;
  }

  const skillConfirmMatch = /^\/api\/profile\/skills\/([^/]+)\/confirm$/.exec(path);
  if (skillConfirmMatch) {
    if (request.method === "POST") {
      await confirmSkillById(request, response, skillConfirmMatch[1]);
      return;
    }
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }

  const skillMatch = /^\/api\/profile\/skills\/([^/]+)$/.exec(path);
  if (skillMatch) {
    if (request.method === "PUT") {
      await updateSkillById(request, response, skillMatch[1]);
      return;
    }
    if (request.method === "DELETE") {
      await deleteOwnedResource(request, response, skillMatch[1], {
        table: "skills",
        route: "DELETE /api/profile/skills/:id",
        notFoundMessage: "Skill not found",
        errorMessage: "Could not delete skill",
      });
      return;
    }
    sendJson(response, 405, { error: "Use PUT or DELETE" }, { Allow: "PUT, DELETE" });
    return;
  }

  if (path === "/api/profile/facts") {
    if (request.method === "GET") {
      await listFacts(request, response);
      return;
    }
    if (request.method === "POST") {
      await createFact(request, response);
      return;
    }
    sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
    return;
  }

  const factConfirmMatch = /^\/api\/profile\/facts\/([^/]+)\/confirm$/.exec(path);
  if (factConfirmMatch) {
    if (request.method === "POST") {
      await confirmFactById(request, response, factConfirmMatch[1]);
      return;
    }
    sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
    return;
  }

  const factMatch = /^\/api\/profile\/facts\/([^/]+)$/.exec(path);
  if (factMatch) {
    if (request.method === "PUT") {
      await updateFactById(request, response, factMatch[1]);
      return;
    }
    if (request.method === "DELETE") {
      await deleteOwnedResource(request, response, factMatch[1], {
        table: "career_facts",
        route: "DELETE /api/profile/facts/:id",
        notFoundMessage: "Career fact not found",
        errorMessage: "Could not delete career fact",
      });
      return;
    }
    sendJson(response, 405, { error: "Use PUT or DELETE" }, { Allow: "PUT, DELETE" });
    return;
  }

  sendJson(response, 404, { error: "Not found" });
}
