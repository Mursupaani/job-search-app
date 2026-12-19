import { isSavedPosting, type SavedPosting } from "./postings.ts";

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
  | { status: "ok"; postings: SavedPosting[] }
  | { status: "unauthenticated" };

export type GetPostingResult =
  | { status: "ok"; posting: SavedPosting }
  | { status: "not-found" }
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

/** Updates optional company name and/or position title on a saved job posting. */
export async function updatePosting(
  id: number,
  input: { companyName?: string | null; positionTitle?: string | null },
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
): Promise<ListPostingsResult> {
  const response = await fetchFn("/api/postings", {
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
  return { status: "ok", postings };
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
