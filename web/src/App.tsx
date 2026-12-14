import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { checkSession, signIn, signOut } from "./api.ts";

type ViewState = "loading" | "signed-out" | "signed-in" | "error";

export function App() {
  const [view, setView] = useState<ViewState>("loading");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadSession = useCallback(async (isCancelled: () => boolean) => {
    setView("loading");
    setStatusMessage("");
    try {
      const session = await checkSession();
      if (isCancelled()) return;
      setView(session === "authenticated" ? "signed-in" : "signed-out");
    } catch {
      if (isCancelled()) return;
      setView("error");
      setStatusMessage("Could not check your session.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSession(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadSession]);

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedPassword = password;
    setPassword("");
    setBusy(true);
    setStatusMessage("Signing in…");

    try {
      const result = await signIn(identifier, submittedPassword);
      if (result === "signed-in") {
        setIdentifier("");
        setStatusMessage("");
        setView("signed-in");
      } else {
        setStatusMessage("Username, email, or password is incorrect.");
      }
    } catch {
      setStatusMessage("Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setStatusMessage("Signing out…");
    try {
      await signOut();
      setView("signed-out");
      setStatusMessage("Signed out.");
    } catch {
      setStatusMessage("Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <h1>Job Search</h1>

      {view === "loading" && (
        <p role="status" className="status-message">
          Checking session…
        </p>
      )}

      {view === "error" && (
        <section aria-live="polite">
          <p role="status" className="status-message">
            {statusMessage}
          </p>
          <button
            type="button"
            className="primary-button"
            onClick={() => void loadSession(() => false)}
          >
            Try again
          </button>
        </section>
      )}

      {view === "signed-out" && (
        <form className="auth-form" onSubmit={(event) => void handleSignIn(event)}>
          <div className="field">
            <label htmlFor="identifier">Username or email</label>
            <input
              id="identifier"
              name="identifier"
              autoComplete="username"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          <button type="submit" className="primary-button" disabled={busy}>
            Sign in
          </button>
          <p role="status" className="status-message">
            {statusMessage}
          </p>
        </form>
      )}

      {view === "signed-in" && (
        <section className="signed-in-panel">
          <p>
            You are signed in. The job postings workspace will live here in the
            next issue.
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void handleSignOut()}
          >
            Sign out
          </button>
          <p role="status" className="status-message">
            {statusMessage}
          </p>
        </section>
      )}
    </main>
  );
}
