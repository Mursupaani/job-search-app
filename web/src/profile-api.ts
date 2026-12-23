import { readErrorMessage } from "./api.ts";
import type { BackgroundJobView } from "./postings.ts";
import {
  isCareerFact,
  isCareerProfile,
  isProfileBundle,
  isProfileLink,
  isProfileSkill,
  type CareerFact,
  type CareerFactInput,
  type CareerProfile,
  type ProfileBundle,
  type ProfileInput,
  type ProfileLink,
  type ProfileLinkInput,
  type ProfileSkill,
  type SkillCategory,
  type SkillInput,
} from "./profile.ts";

export type GetProfileBundleResult =
  | { status: "ok"; bundle: ProfileBundle }
  | { status: "unauthenticated" };

export type SaveProfileResult =
  | { status: "ok"; profile: CareerProfile }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type ListLinksResult =
  | { status: "ok"; links: ProfileLink[] }
  | { status: "unauthenticated" };

export type CreateLinkResult =
  | { status: "created"; link: ProfileLink }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type UpdateLinkResult =
  | { status: "ok"; link: ProfileLink }
  | { status: "validation-error"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ReorderLinksResult =
  | { status: "ok"; links: ProfileLink[] }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type DeleteResourceResult =
  | { status: "deleted" }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ListSkillsResult =
  | { status: "ok"; skills: ProfileSkill[] }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type CreateSkillResult =
  | { status: "created"; skill: ProfileSkill }
  | { status: "validation-error"; message: string }
  | { status: "conflict"; message: string }
  | { status: "unauthenticated" };

export type UpdateSkillResult =
  | { status: "ok"; skill: ProfileSkill }
  | { status: "validation-error"; message: string }
  | { status: "conflict"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ConfirmSkillResult =
  | { status: "ok"; skill: ProfileSkill }
  | { status: "validation-error"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ListFactsResult =
  | { status: "ok"; facts: CareerFact[] }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type CreateFactResult =
  | { status: "created"; fact: CareerFact }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type UpdateFactResult =
  | { status: "ok"; fact: CareerFact }
  | { status: "validation-error"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ConfirmFactResult =
  | { status: "ok"; fact: CareerFact }
  | { status: "validation-error"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

function sameOriginJson(
  url: string,
  method: "POST" | "PUT",
  body: unknown,
  fetchFn: typeof fetch,
): Promise<Response> {
  return fetchFn(url, {
    method,
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function sameOriginGet(url: string, fetchFn: typeof fetch): Promise<Response> {
  return fetchFn(url, {
    method: "GET",
    mode: "same-origin",
    redirect: "error",
  });
}

async function sameOriginDelete(
  url: string,
  actionLabel: string,
  fetchFn: typeof fetch,
): Promise<DeleteResourceResult> {
  const response = await fetchFn(url, {
    method: "DELETE",
    mode: "same-origin",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status !== 204) {
    throw new Error(`Unexpected ${actionLabel} status: ${response.status}`);
  }
  return { status: "deleted" };
}

function isRecordWithArray<T>(
  data: unknown,
  key: string,
  guard: (item: unknown) => item is T,
): T[] | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return null;
  }
  const items = (data as Record<string, unknown>)[key];
  if (!Array.isArray(items) || !items.every(guard)) {
    return null;
  }
  return items;
}

/** Loads the signed-in account's career profile, links, skills, and career facts. */
export async function getProfileBundle(
  fetchFn: typeof fetch = fetch,
): Promise<GetProfileBundleResult> {
  const response = await sameOriginGet("/api/profile", fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected profile load status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileBundle(data)) {
    throw new Error("Unexpected profile response");
  }
  return { status: "ok", bundle: data };
}

/** Saves application & contact details and CV/cover-letter visibility toggles. */
export async function saveProfile(
  input: ProfileInput,
  fetchFn: typeof fetch = fetch,
): Promise<SaveProfileResult> {
  const response = await sameOriginJson("/api/profile", "PUT", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check your application details and try again."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected save profile status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !isCareerProfile((data as { profile?: unknown }).profile)
  ) {
    throw new Error("Unexpected save profile response");
  }
  return { status: "ok", profile: (data as { profile: CareerProfile }).profile };
}

/** Lists custom profile links in saved display order. */
export async function listProfileLinks(
  fetchFn: typeof fetch = fetch,
): Promise<ListLinksResult> {
  const response = await sameOriginGet("/api/profile/links", fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected links list status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const links = isRecordWithArray(data, "links", isProfileLink);
  if (!links) {
    throw new Error("Unexpected links list response");
  }
  return { status: "ok", links };
}

/** Adds a custom profile link. */
export async function createProfileLink(
  input: ProfileLinkInput,
  fetchFn: typeof fetch = fetch,
): Promise<CreateLinkResult> {
  const response = await sameOriginJson("/api/profile/links", "POST", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the link label and URL."),
    };
  }
  if (response.status !== 201) {
    throw new Error(`Unexpected create link status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileLink(data)) {
    throw new Error("Unexpected create link response");
  }
  return { status: "created", link: data };
}

/** Updates an existing custom profile link by ID. */
export async function updateProfileLink(
  id: number,
  input: ProfileLinkInput,
  fetchFn: typeof fetch = fetch,
): Promise<UpdateLinkResult> {
  const response = await sameOriginJson(
    `/api/profile/links/${encodeURIComponent(String(id))}`,
    "PUT",
    input,
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the link label and URL."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected update link status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileLink(data)) {
    throw new Error("Unexpected update link response");
  }
  return { status: "ok", link: data };
}

/** Persists a new ordering of all custom profile links. */
export async function reorderProfileLinksApi(
  linkIds: number[],
  fetchFn: typeof fetch = fetch,
): Promise<ReorderLinksResult> {
  const response = await sameOriginJson(
    "/api/profile/links/order",
    "PUT",
    { linkIds },
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not save link order."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected reorder links status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const links = isRecordWithArray(data, "links", isProfileLink);
  if (!links) {
    throw new Error("Unexpected reorder links response");
  }
  return { status: "ok", links };
}

/** Deletes a custom profile link by ID. */
export function deleteProfileLink(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteResourceResult> {
  return sameOriginDelete(
    `/api/profile/links/${encodeURIComponent(String(id))}`,
    "delete link",
    fetchFn,
  );
}

/** Lists skills for the signed-in account, optionally filtered by category. */
export async function listProfileSkills(
  category?: SkillCategory,
  fetchFn: typeof fetch = fetch,
): Promise<ListSkillsResult> {
  const url = category
    ? `/api/profile/skills?category=${encodeURIComponent(category)}`
    : "/api/profile/skills";
  const response = await sameOriginGet(url, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Invalid skill filter."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected skills list status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const skills = isRecordWithArray(data, "skills", isProfileSkill);
  if (!skills) {
    throw new Error("Unexpected skills list response");
  }
  return { status: "ok", skills };
}

/** Creates a skill and links any selected career facts. */
export async function createProfileSkill(
  input: SkillInput,
  fetchFn: typeof fetch = fetch,
): Promise<CreateSkillResult> {
  const response = await sameOriginJson("/api/profile/skills", "POST", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 409) {
    return {
      status: "conflict",
      message: await readErrorMessage(response, "A skill with this name already exists."),
    };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the skill fields and try again."),
    };
  }
  if (response.status !== 201) {
    throw new Error(`Unexpected create skill status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileSkill(data)) {
    throw new Error("Unexpected create skill response");
  }
  return { status: "created", skill: data };
}

/** Updates an existing skill and its linked career facts. */
export async function updateProfileSkill(
  id: number,
  input: SkillInput,
  fetchFn: typeof fetch = fetch,
): Promise<UpdateSkillResult> {
  const response = await sameOriginJson(
    `/api/profile/skills/${encodeURIComponent(String(id))}`,
    "PUT",
    input,
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 409) {
    return {
      status: "conflict",
      message: await readErrorMessage(response, "A skill with this name already exists."),
    };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the skill fields and try again."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected update skill status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileSkill(data)) {
    throw new Error("Unexpected update skill response");
  }
  return { status: "ok", skill: data };
}

/** Explicitly confirms or unconfirms a skill by ID. */
export async function setSkillConfirmed(
  id: number,
  confirmed: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<ConfirmSkillResult> {
  const response = await sameOriginJson(
    `/api/profile/skills/${encodeURIComponent(String(id))}/confirm`,
    "POST",
    { confirmed },
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not update skill confirmation."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected confirm skill status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isProfileSkill(data)) {
    throw new Error("Unexpected confirm skill response");
  }
  return { status: "ok", skill: data };
}

/** Deletes a skill by ID without deleting linked career facts. */
export function deleteProfileSkill(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteResourceResult> {
  return sameOriginDelete(
    `/api/profile/skills/${encodeURIComponent(String(id))}`,
    "delete skill",
    fetchFn,
  );
}

/** Lists career facts for the signed-in account, optionally filtered by confirmation status. */
export async function listCareerFacts(
  confirmed?: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<ListFactsResult> {
  const url =
    confirmed === undefined
      ? "/api/profile/facts"
      : `/api/profile/facts?confirmed=${confirmed ? "true" : "false"}`;
  const response = await sameOriginGet(url, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Invalid career fact filter."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected facts list status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const facts = isRecordWithArray(data, "facts", isCareerFact);
  if (!facts) {
    throw new Error("Unexpected facts list response");
  }
  return { status: "ok", facts };
}

/** Creates an unconfirmed career fact and links any selected skills. */
export async function createCareerFact(
  input: CareerFactInput,
  fetchFn: typeof fetch = fetch,
): Promise<CreateFactResult> {
  const response = await sameOriginJson("/api/profile/facts", "POST", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the career fact fields and try again."),
    };
  }
  if (response.status !== 201) {
    throw new Error(`Unexpected create fact status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isCareerFact(data)) {
    throw new Error("Unexpected create fact response");
  }
  return { status: "created", fact: data };
}

/** Updates an existing career fact while preserving its confirmation status. */
export async function updateCareerFact(
  id: number,
  input: CareerFactInput,
  fetchFn: typeof fetch = fetch,
): Promise<UpdateFactResult> {
  const response = await sameOriginJson(
    `/api/profile/facts/${encodeURIComponent(String(id))}`,
    "PUT",
    input,
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the career fact fields and try again."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected update fact status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isCareerFact(data)) {
    throw new Error("Unexpected update fact response");
  }
  return { status: "ok", fact: data };
}

/** Explicitly confirms or unconfirms a career fact by ID. */
export async function setCareerFactConfirmed(
  id: number,
  confirmed: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<ConfirmFactResult> {
  const response = await sameOriginJson(
    `/api/profile/facts/${encodeURIComponent(String(id))}/confirm`,
    "POST",
    { confirmed },
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not update career fact confirmation."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected confirm fact status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isCareerFact(data)) {
    throw new Error("Unexpected confirm fact response");
  }
  return { status: "ok", fact: data };
}

/** Deletes a career fact by ID without deleting linked skills. */
export function deleteCareerFact(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteResourceResult> {
  return sameOriginDelete(
    `/api/profile/facts/${encodeURIComponent(String(id))}`,
    "delete career fact",
    fetchFn,
  );
}

export interface UploadedCvFile {
  id: number;
  purpose: "cv_pdf";
  originalFilename: string;
  byteSize: number;
  sha256Hex: string;
  createdAt: string;
}

export type UploadCvFileResult =
  | { status: "created"; file: UploadedCvFile; extractedText: string; pageCount: number }
  | { status: "rejected"; message: string; fallback?: "paste_cv_text" }
  | { status: "unauthenticated" };

/** Lists private PDF CVs uploaded by the signed-in account. */
export async function listCvFiles(
  fetchFn: typeof fetch = fetch,
): Promise<{ status: "ok"; files: UploadedCvFile[] } | { status: "unauthenticated" }> {
  const response = await sameOriginGet("/api/profile/cv-files", fetchFn);
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) throw new Error(`Unexpected CV files status: ${response.status}`);
  const data = (await response.json()) as { files?: UploadedCvFile[] };
  return { status: "ok", files: Array.isArray(data.files) ? data.files : [] };
}

/** Uploads a PDF CV (max 20 MB) for encrypted storage and sandboxed Layer 1 text extraction. */
export async function uploadCvFile(
  file: File,
  fetchFn: typeof fetch = fetch,
): Promise<UploadCvFileResult> {
  const response = await fetchFn("/api/profile/cv-files", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    headers: {
      "Content-Type": "application/pdf",
      "X-Filename": file.name.slice(0, 255),
    },
    body: file,
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) {
    let fallback: "paste_cv_text" | undefined;
    let message = "Could not extract text from this PDF. Please use Paste CV text instead.";
    try {
      const payload = (await response.json()) as { error?: unknown; fallback?: unknown };
      if (typeof payload.error === "string" && payload.error.trim()) {
        message = payload.error;
      }
      if (payload.fallback === "paste_cv_text") {
        fallback = "paste_cv_text";
      }
    } catch {
      // keep fallback message
    }
    return { status: "rejected", message, fallback };
  }
  const data = (await response.json()) as {
    file: UploadedCvFile;
    extractedText: string;
    pageCount: number;
  };
  return {
    status: "created",
    file: data.file,
    extractedText: data.extractedText,
    pageCount: data.pageCount,
  };
}

/** Deletes a previously uploaded CV PDF file owned by the signed-in account. */
export function deleteCvFile(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteResourceResult> {
  return sameOriginDelete(
    `/api/profile/cv-files/${encodeURIComponent(String(id))}`,
    "delete CV file",
    fetchFn,
  );
}

/** Queues a Layer 2 CV extraction job from pasted or Layer 1-extracted CV text. */
export async function startCvExtract(
  input: { text: string; uploadedFileId?: number | null },
  fetchFn: typeof fetch = fetch,
): Promise<
  | { status: "created"; job: BackgroundJobView }
  | { status: "error"; message: string }
  | { status: "unauthenticated" }
> {
  const response = await sameOriginJson("/api/profile/cv-extract", "POST", input, fetchFn);
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) {
    return {
      status: "error",
      message: await readErrorMessage(response, "Could not start CV extraction."),
    };
  }
  const data = (await response.json()) as { job: BackgroundJobView };
  return { status: "created", job: data.job };
}
