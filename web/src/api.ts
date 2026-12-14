export type SessionState = "authenticated" | "unauthenticated";
export type SignInResult = "signed-in" | "invalid-credentials";

/** Checks whether the current browser session cookie is active. */
export async function checkSession(): Promise<SessionState> {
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
    return (data as { authenticated: boolean }).authenticated
      ? "authenticated"
      : "unauthenticated";
  }
  throw new Error("Unexpected session check response");
}

/** Authenticates with username or email and password, setting the session cookie. */
export async function signIn(
  identifier: string,
  password: string,
): Promise<SignInResult> {
  const response = await fetch("/auth/sign-in", {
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
