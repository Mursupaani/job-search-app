import {
  isImportedPostingDraft,
  isSavedPosting,
  type BackgroundJobView,
  type ImportedPostingDraft,
  type PostingViewCounts,
  type PostingViewFilter,
  type SavedPosting,
} from "./postings.ts";

export type AccountRole = "admin" | "member";
export type SessionInfo =
  | { authenticated: true; role: AccountRole }
  | { authenticated: false };
export type SessionState = "authenticated" | "unauthenticated";
export type SignInResult = "signed-in" | "invalid-credentials" | "busy";

export type CreatePostingResult =
  | { status: "created"; posting: SavedPosting }
  | { status: "validation-error"; message: string }
  | { status: "unauthenticated" };

export type UpdatePostingResult =
  | { status: "updated"; posting: SavedPosting }
  | { status: "validation-error"; message: string }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ListPostingsResult =
  | { status: "ok"; postings: SavedPosting[]; counts?: PostingViewCounts }
  | { status: "unauthenticated" };

export type GetPostingResult =
  | { status: "ok"; posting: SavedPosting }
  | { status: "not-found" }
  | { status: "unauthenticated" };

export type ImportPostingUrlResult =
  | { status: "ok"; draft: ImportedPostingDraft }
  | { status: "import-error"; code: string; message: string; fallbackHint: string }
  | { status: "unauthenticated" };

export async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (
      typeof data === "object" &&
      data !== null &&
      typeof (data as { error?: unknown }).error === "string" &&
      (data as { error: string }).error.trim() !== ""
    ) {
      return (data as { error: string }).error;
    }
  } catch {
    // Ignore non-JSON error bodies and fall back to the default message.
  }
  return fallback;
}

/** Checks whether the current browser session cookie is active and returns its role. */
export async function checkSession(): Promise<SessionInfo> {
  const response = await fetch("/auth/session", {
    method: "GET",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status !== 200) {
    throw new Error(`Unexpected session check status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (
    typeof data === "object" &&
    data !== null &&
    typeof (data as { authenticated?: unknown }).authenticated === "boolean"
  ) {
    if (!(data as { authenticated: boolean }).authenticated) {
      return { authenticated: false };
    }
    const rawRole = (data as { role?: unknown }).role;
    return {
      authenticated: true,
      role: rawRole === "admin" ? "admin" : "member",
    };
  }
  throw new Error("Unexpected session check response");
}

/** Authenticates with username or email and password, setting the session cookie. */
export async function signIn(
  identifier: string,
  password: string,
  fetchFn: typeof fetch = fetch,
): Promise<SignInResult> {
  const response = await fetchFn("/auth/sign-in", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (response.status === 204) {
    return "signed-in";
  }
  if (response.status === 401) {
    return "invalid-credentials";
  }
  if (response.status === 503) {
    return "busy";
  }
  throw new Error(`Unexpected sign-in status: ${response.status}`);
}

/** Revokes the active session on the server and clears the session cookie. */
export async function signOut(): Promise<void> {
  const response = await fetch("/auth/sign-out", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (response.status !== 204) {
    throw new Error(`Unexpected sign-out status: ${response.status}`);
  }
}

/** Fetches and parses a public HTTPS job posting URL for form prefill without saving to the database. */
export async function importPostingFromUrl(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<ImportPostingUrlResult> {
  const response = await fetchFn("/api/postings/import-url", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 422 || response.status === 400) {
    let code = "import_failed";
    let message = "Could not import job posting details from this URL.";
    let fallbackHint =
      "Paste the job posting text directly below or use the employer's direct career-page link.";
    try {
      const data: unknown = await response.json();
      if (typeof data === "object" && data !== null) {
        const record = data as Record<string, unknown>;
        if (typeof record.code === "string" && record.code.trim() !== "") {
          code = record.code;
        }
        if (typeof record.error === "string" && record.error.trim() !== "") {
          message = record.error;
        }
        if (typeof record.fallbackHint === "string" && record.fallbackHint.trim() !== "") {
          fallbackHint = record.fallbackHint;
        }
      }
    } catch {
      // Fall back to default error messaging.
    }
    return { status: "import-error", code, message, fallbackHint };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected import posting status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isImportedPostingDraft(data)) {
    throw new Error("Unexpected import posting response");
  }
  return { status: "ok", draft: data };
}

/** Saves a pasted job posting and optional source URL, company name, and position title for the signed-in account. */
export async function createPosting(
  input: {
    originalText: string;
    sourceUrl: string | null;
    companyName?: string | null;
    positionTitle?: string | null;
  },
  fetchFn: typeof fetch = fetch,
): Promise<CreatePostingResult> {
  const response = await fetchFn("/api/postings", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 400) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the job posting details and try again."),
    };
  }
  if (response.status === 413) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Posting exceeds the 64 KB size limit."),
    };
  }
  if (response.status !== 201) {
    throw new Error(`Unexpected create posting status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) {
    throw new Error("Unexpected create posting response");
  }
  return { status: "created", posting: data };
}

/** Updates optional company name, position title, original text, completeness override, or confirmed details on a saved job posting. */
export async function updatePosting(
  id: number,
  input: {
    companyName?: string | null;
    positionTitle?: string | null;
    originalText?: string;
    isCompleteOverride?: boolean;
    userConfirmedDetails?: Record<string, unknown>;
  },
  fetchFn: typeof fetch = fetch,
): Promise<UpdatePostingResult> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}`, {
    method: "PATCH",
    mode: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status === 400) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Check the position title and company name."),
    };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected update posting status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) {
    throw new Error("Unexpected update posting response");
  }
  return { status: "updated", posting: data };
}

/** Lists saved job postings for the signed-in account, newest first. */
export async function listPostings(
  fetchFn: typeof fetch = fetch,
  view: PostingViewFilter = "all",
): Promise<ListPostingsResult> {
  const url = view === "all" ? "/api/postings" : `/api/postings?view=${encodeURIComponent(view)}`;
  const response = await fetchFn(url, {
    method: "GET",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected postings list status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !Array.isArray((data as { postings?: unknown }).postings)
  ) {
    throw new Error("Unexpected postings list response");
  }
  const postings = (data as { postings: unknown[] }).postings;
  if (!postings.every(isSavedPosting)) {
    throw new Error("Unexpected postings list response");
  }
  const counts = (data as { counts?: PostingViewCounts }).counts;
  return { status: "ok", postings, ...(counts ? { counts } : {}) };
}

/** Loads a single saved job posting by ID for the signed-in account. */
export async function getPosting(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<GetPostingResult> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}`, {
    method: "GET",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 404) {
    return { status: "not-found" };
  }
  if (response.status !== 200) {
    throw new Error(`Unexpected get posting status: ${response.status}`);
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) {
    throw new Error("Unexpected get posting response");
  }
  return { status: "ok", posting: data };
}

/** Marks a posting as applied, freezing its assessment and cancelling pending jobs. */
export async function markPostingApplied(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<UpdatePostingResult> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}/mark-applied`, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (response.status === 404) return { status: "not-found" };
  if (!response.ok) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not mark posting as applied."),
    };
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) throw new Error("Unexpected mark-applied response");
  return { status: "updated", posting: data };
}

/** Declines (passes on) a posting and cancels any active assessment job. */
export async function passPosting(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<UpdatePostingResult> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}/pass`, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (response.status === 404) return { status: "not-found" };
  if (!response.ok) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not pass on posting."),
    };
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) throw new Error("Unexpected pass posting response");
  return { status: "updated", posting: data };
}

/** Reopens a previously passed posting so it returns to active views. */
export async function reopenPosting(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<UpdatePostingResult> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}/reopen`, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (response.status === 404) return { status: "not-found" };
  if (!response.ok) {
    return {
      status: "validation-error",
      message: await readErrorMessage(response, "Could not reopen posting."),
    };
  }
  const data: unknown = await response.json();
  if (!isSavedPosting(data)) throw new Error("Unexpected reopen posting response");
  return { status: "updated", posting: data };
}

/** Enqueues a fresh assessment job for one posting. */
export async function reassessPosting(
  id: number,
  fetchFn: typeof fetch = fetch,
): Promise<
  | { status: "ok"; job: BackgroundJobView | null }
  | { status: "unauthenticated" }
  | { status: "error"; message: string }
> {
  const response = await fetchFn(`/api/postings/${encodeURIComponent(String(id))}/reassess`, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) {
    return { status: "error", message: await readErrorMessage(response, "Could not queue reassessment.") };
  }
  const data = (await response.json()) as { job?: BackgroundJobView | null };
  return { status: "ok", job: data.job ?? null };
}

/** Enqueues assessment jobs for all stale unapplied postings. */
export async function reassessStalePostings(
  fetchFn: typeof fetch = fetch,
): Promise<
  | { status: "ok"; count: number }
  | { status: "unauthenticated" }
  | { status: "error"; message: string }
> {
  const response = await fetchFn("/api/postings/reassess-stale", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) {
    return { status: "error", message: await readErrorMessage(response, "Could not queue stale reassessments.") };
  }
  const data = (await response.json()) as { count?: number };
  return { status: "ok", count: data.count ?? 0 };
}

export type JobApiResult =
  | { status: "ok"; job: BackgroundJobView }
  | { status: "unauthenticated" }
  | { status: "error"; message: string };

async function callJobEndpoint(
  url: string,
  method: "GET" | "POST",
  body?: unknown,
  fetchFn: typeof fetch = fetch,
): Promise<JobApiResult> {
  const response = await fetchFn(url, {
    method,
    mode: "same-origin",
    redirect: "error",
    ...(body !== undefined
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (response.status === 401) return { status: "unauthenticated" };
  if (!response.ok) {
    return { status: "error", message: await readErrorMessage(response, "Job action failed.") };
  }
  const data = (await response.json()) as { job: BackgroundJobView };
  return { status: "ok", job: data.job };
}

export function fetchJob(jobId: number, fetchFn: typeof fetch = fetch) {
  return callJobEndpoint(`/api/jobs/${encodeURIComponent(String(jobId))}`, "GET", undefined, fetchFn);
}

export function resolveJobSpans(
  jobId: number,
  resolutions: Array<{ spanId: string; action: "edit" | "remove" | "keep_safe"; replacement?: string }>,
  fetchFn: typeof fetch = fetch,
) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/resolve-spans`,
    "POST",
    { resolutions },
    fetchFn,
  );
}

export function editJobPreview(jobId: number, promptText: string, fetchFn: typeof fetch = fetch) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/edit-preview`,
    "POST",
    { promptText },
    fetchFn,
  );
}

export function sendJobPreview(jobId: number, fetchFn: typeof fetch = fetch) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/send`,
    "POST",
    undefined,
    fetchFn,
  );
}

export function confirmJobDispatch(
  jobId: number,
  payloadHashHex: string,
  confirmNonce: string,
  fetchFn: typeof fetch = fetch,
) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/confirm`,
    "POST",
    { payloadHashHex, confirmNonce },
    fetchFn,
  );
}

export function cancelJob(jobId: number, fetchFn: typeof fetch = fetch) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/cancel`,
    "POST",
    undefined,
    fetchFn,
  );
}

export function retryJob(jobId: number, fetchFn: typeof fetch = fetch) {
  return callJobEndpoint(
    `/api/jobs/${encodeURIComponent(String(jobId))}/retry`,
    "POST",
    undefined,
    fetchFn,
  );
}
