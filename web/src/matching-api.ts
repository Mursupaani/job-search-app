import { readErrorMessage } from "./api.ts";
import {
  isConfirmInterviewResponse,
  isInterviewDraftPayload,
  isMatchingBundle,
  isMatchingSettings,
  isPreferenceRecord,
  isWeightConflict,
  type ConfirmInterviewRequestBody,
  type ConfirmInterviewResponse,
  type InterviewDraftPayload,
  type InterviewDraftRequestBody,
  type MatchingBundle,
  type MatchingSettings,
  type MatchingSettingsInput,
  type PreferenceInput,
  type PreferenceRecord,
  type ScoringPool,
  type WeightConflict,
} from "./matching.ts";

export type GetMatchingBundleResult =
  | { status: "ok"; bundle: MatchingBundle }
  | { status: "unauthenticated" };

export type SaveMatchingSettingsResult =
  | { status: "ok"; settings: MatchingSettings }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type ListPreferencesResult =
  | { status: "ok"; preferences: PreferenceRecord[] }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type ConflictFailure =
  | { status: "duplicate-conflict"; message: string }
  | { status: "weight-conflict"; message: string; conflicts: WeightConflict[] };

export type CreatePreferenceResult =
  | { status: "created"; preference: PreferenceRecord }
  | { status: "validation-error"; message: string }
  | ConflictFailure
  | { status: "unauthenticated" };

export type UpdatePreferenceResult =
  | { status: "ok"; preference: PreferenceRecord }
  | { status: "validation-error"; message: string }
  | ConflictFailure
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type DeleteMatchingResourceResult =
  | { status: "deleted" }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type InterviewDraftResult =
  | { status: "ok"; interviewDraft: InterviewDraftPayload | null }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type DiscardInterviewDraftResult =
  | { status: "deleted" }
  | { status: "unauthenticated" };

export type ConfirmInterviewResult =
  | { status: "ok"; response: ConfirmInterviewResponse }
  | { status: "validation-error"; message: string }
  | ConflictFailure
  | { status: "unauthenticated" };

function sameOriginGet(url: string, fetchFn: typeof fetch): Promise<Response> {
  return fetchFn(url, {
    method: "GET",
    mode: "same-origin",
    redirect: "error",
  });
}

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

function sameOriginDelete(url: string, fetchFn: typeof fetch): Promise<Response> {
  return fetchFn(url, {
    method: "DELETE",
    mode: "same-origin",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
}

async function parseConflictResponse(response: Response): Promise<ConflictFailure> {
  let code: unknown;
  let errorMsg = "A preference conflict prevented saving.";
  let conflicts: unknown;
  try {
    const data: unknown = await response.json();
    if (typeof data === "object" && data !== null && !Array.isArray(data)) {
      const record = data as Record<string, unknown>;
      code = record.code;
      if (typeof record.error === "string" && record.error.trim() !== "") {
        errorMsg = record.error;
      }
      conflicts = record.conflicts;
    }
  } catch {
    // Keep default message on non-JSON 409 response.
  }

  if (
    code === "WEIGHT_RULE_CONFLICT" &&
    Array.isArray(conflicts) &&
    conflicts.length > 0 &&
    conflicts.every(isWeightConflict)
  ) {
    return {
      status: "weight-conflict",
      message: errorMsg,
      conflicts,
    };
  }

  return {
    status: "duplicate-conflict",
    message: errorMsg,
  };
}

/** Loads matching settings, saved preferences, and any saved interview draft. */
export async function getMatchingBundle(
  fetchFn: typeof fetch = fetch,
): Promise<GetMatchingBundleResult> {
  const response = await sameOriginGet("/api/matching", fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected matching bundle status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isMatchingBundle(data)) {
    throw new Error("Unexpected matching bundle response");
  }
  return { status: "ok", bundle: data };
}

/** Saves scoring minimums, weights, credits, ratings, benefits mode, and hybrid policy. */
export async function saveMatchingSettings(
  input: MatchingSettingsInput,
  fetchFn: typeof fetch = fetch,
): Promise<SaveMatchingSettingsResult> {
  const response = await sameOriginJson("/api/matching/settings", "PUT", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the matching settings and try again."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected save matching settings status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !isMatchingSettings((data as { settings?: unknown }).settings)
  ) {
    throw new Error("Unexpected save matching settings response");
  }
  return { status: "ok", settings: (data as { settings: MatchingSettings }).settings };
}

/** Lists preferences for the signed-in account, optionally filtered by scoring pool. */
export async function listMatchingPreferences(
  pool?: ScoringPool,
  fetchFn: typeof fetch = fetch,
): Promise<ListPreferencesResult> {
  const url = pool
    ? `/api/matching/preferences?pool=${encodeURIComponent(pool)}`
    : "/api/matching/preferences";
  const response = await sameOriginGet(url, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Invalid preference pool filter."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected preferences list status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const prefs =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as { preferences?: unknown }).preferences
      : null;
  if (!Array.isArray(prefs) || !prefs.every(isPreferenceRecord)) {
    throw new Error("Unexpected preferences list response");
  }
  return { status: "ok", preferences: prefs };
}

/** Creates a custom preference in one of the six fixed scoring pools. */
export async function createMatchingPreference(
  input: PreferenceInput,
  fetchFn: typeof fetch = fetch,
): Promise<CreatePreferenceResult> {
  const response = await sameOriginJson("/api/matching/preferences", "POST", input, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 409) {
    return parseConflictResponse(response);
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the preference fields and try again."),
    };
  }
  if (response.status !== 201) {
    throw new Error(`Unexpected create preference status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const pref =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as { preference?: unknown }).preference
      : null;
  if (!isPreferenceRecord(pref)) {
    throw new Error("Unexpected create preference response");
  }
  return { status: "created", preference: pref };
}

/** Updates an existing preference by ID. */
export async function updateMatchingPreference(
  id: number,
  input: PreferenceInput,
  fetchFn: typeof fetch = fetch,
): Promise<UpdatePreferenceResult> {
  const response = await sameOriginJson(
    `/api/matching/preferences/${encodeURIComponent(String(id))}`,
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
    return parseConflictResponse(response);
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the preference fields and try again."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected update preference status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const pref =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as { preference?: unknown }).preference
      : null;
  if (!isPreferenceRecord(pref)) {
    throw new Error("Unexpected update preference response");
  }
  return { status: "ok", preference: pref };
}

/** Deletes a saved preference by ID. */
export async function deleteMatchingPreference(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteMatchingResourceResult> {
  const response = await sameOriginDelete(
    `/api/matching/preferences/${encodeURIComponent(String(id))}`,
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status !== 204) {
    throw new Error(`Unexpected delete preference status: ${response.status}`);
  }
  return { status: "deleted" };
}

/** Loads any saved server-side interview draft for the signed-in account. */
export async function getInterviewDraft(
  fetchFn: typeof fetch = fetch,
): Promise<InterviewDraftResult> {
  const response = await sameOriginGet("/api/matching/interview-draft", fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected get interview draft status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("Unexpected get interview draft response");
  }
  const draft = (data as { interviewDraft?: unknown }).interviewDraft;
  if (draft !== null && !isInterviewDraftPayload(draft)) {
    throw new Error("Unexpected get interview draft response");
  }
  return { status: "ok", interviewDraft: draft };
}

/** Explicitly saves an in-progress interview draft ("Save & continue later"). */
export async function saveInterviewDraft(
  draft: InterviewDraftRequestBody,
  fetchFn: typeof fetch = fetch,
): Promise<InterviewDraftResult> {
  const response = await sameOriginJson("/api/matching/interview-draft", "PUT", draft, fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not save the interview draft."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected save interview draft status: ${response.status}`);
  }
  const data: unknown = await response.json();
  const saved =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as { interviewDraft?: unknown }).interviewDraft
      : null;
  if (!isInterviewDraftPayload(saved)) {
    throw new Error("Unexpected save interview draft response");
  }
  return { status: "ok", interviewDraft: saved };
}

/** Explicitly discards the server-side interview draft ("Discard"). */
export async function discardInterviewDraft(
  fetchFn: typeof fetch = fetch,
): Promise<DiscardInterviewDraftResult> {
  const response = await sameOriginDelete("/api/matching/interview-draft", fetchFn);
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 204) {
    throw new Error(`Unexpected discard interview draft status: ${response.status}`);
  }
  return { status: "deleted" };
}

/** Atomically applies selected interview settings & preferences and clears any draft. */
export async function confirmInterview(
  payload: ConfirmInterviewRequestBody,
  fetchFn: typeof fetch = fetch,
): Promise<ConfirmInterviewResult> {
  const response = await sameOriginJson(
    "/api/matching/interview/confirm",
    "POST",
    payload,
    fetchFn,
  );
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 409) {
    return parseConflictResponse(response);
  }
  if (response.status === 400 || response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not confirm interview suggestions."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected confirm interview status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isConfirmInterviewResponse(data)) {
    throw new Error("Unexpected confirm interview response");
  }
  return { status: "ok", response: data };
}
