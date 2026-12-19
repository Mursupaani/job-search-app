import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { checkSession, signIn, signOut } from "./api.ts";
import { CareerProfileWorkspace } from "./CareerProfileWorkspace.tsx";
import { MatchingWorkspace } from "./MatchingWorkspace.tsx";
import { PostingsWorkspace } from "./PostingsWorkspace.tsx";

type ViewState = "loading" | "signed-out" | "signed-in" | "error";
type WorkspaceSection = "postings" | "profile" | "matching";

export function App() {
  const [view, setView] = useState<ViewState>("loading");
  const [activeSection, setActiveSection] = useState<WorkspaceSection>("postings");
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
      } else if (result === "busy") {
        setStatusMessage("Sign-in is temporarily busy. Try again shortly.");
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
      setActiveSection("postings");
      setView("signed-out");
      setStatusMessage("Signed out.");
    } catch {
      setStatusMessage("Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  const handleSessionExpired = useCallback(() => {
    setActiveSection("postings");
    setView("signed-out");
    setStatusMessage("Your session ended. Sign in again.");
  }, []);

  return (
    <main className={view === "signed-in" ? "app-shell app-shell-wide" : "app-shell"}>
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
        <div className="signed-in-shell">
          <header className="shell-header">
            <nav className="workspace-nav" aria-label="Workspace">
              <button
                type="button"
                className={
                  activeSection === "postings"
                    ? "nav-button nav-button-active"
                    : "nav-button"
                }
                aria-current={activeSection === "postings" ? "page" : undefined}
                onClick={() => setActiveSection("postings")}
              >
                Saved postings
              </button>
              <button
                type="button"
                className={
                  activeSection === "profile"
                    ? "nav-button nav-button-active"
                    : "nav-button"
                }
                aria-current={activeSection === "profile" ? "page" : undefined}
                onClick={() => setActiveSection("profile")}
              >
                Career profile
              </button>
              <button
                type="button"
                className={
                  activeSection === "matching"
                    ? "nav-button nav-button-active"
                    : "nav-button"
                }
                aria-current={activeSection === "matching" ? "page" : undefined}
                onClick={() => setActiveSection("matching")}
              >
                Matching
              </button>
            </nav>
            <div className="shell-header-actions">
              <p role="status" aria-live="polite" className="status-message shell-status">
                {statusMessage}
              </p>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void handleSignOut()}
              >
                Sign out
              </button>
            </div>
          </header>

          {activeSection === "postings" && (
            <PostingsWorkspace
              busy={busy}
              onSessionExpired={handleSessionExpired}
            />
          )}
          {activeSection === "profile" && (
            <CareerProfileWorkspace
              busy={busy}
              onSessionExpired={handleSessionExpired}
            />
          )}
          {activeSection === "matching" && (
            <MatchingWorkspace
              busy={busy}
              onSessionExpired={handleSessionExpired}
            />
          )}
        </div>
      )}
    </main>
  );
}
