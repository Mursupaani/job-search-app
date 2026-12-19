import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { checkSession, signIn, signOut } from "./api.ts";
import { CareerProfileWorkspace } from "./CareerProfileWorkspace.tsx";
import { AppShell } from "./components/AppShell.tsx";
import { AuthScreen } from "./components/AuthScreen.tsx";
import {
  formatAppHash,
  parseAppHash,
  type AppRoute,
  type MatchingTab,
  type ProfileTab,
  type WorkspaceSection,
} from "./hash-nav.ts";
import { MatchingWorkspace } from "./MatchingWorkspace.tsx";
import { PostingsWorkspace } from "./PostingsWorkspace.tsx";
import {
  applyThemeClass,
  getSystemTheme,
  readStoredTheme,
  resolveTheme,
  storeTheme,
  subscribeSystemTheme,
  type ResolvedTheme,
  type ThemeMode,
} from "./theme.ts";

type ViewState = "loading" | "signed-out" | "signed-in" | "error";

export function App() {
  const [view, setView] = useState<ViewState>("loading");
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window === "undefined" ? { section: "postings" } : parseAppHash(window.location.hash),
  );
  const [themeMode, setThemeMode] = useState<ThemeMode>(() =>
    typeof window === "undefined" ? "system" : readStoredTheme(),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);
  const [busy, setBusy] = useState(false);

  const resolvedTheme = resolveTheme(themeMode, systemTheme);

  useEffect(() => {
    applyThemeClass(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => subscribeSystemTheme(setSystemTheme), []);

  useEffect(() => {
    function handleHashChange() {
      setRoute(parseAppHash(window.location.hash));
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  const navigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    if (typeof window !== "undefined") {
      const nextHash = formatAppHash(nextRoute);
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, "", nextHash);
      }
    }
  }, []);

  const handleToggleTheme = useCallback(() => {
    const next: ThemeMode = resolvedTheme === "dark" ? "light" : "dark";
    setThemeMode(next);
    storeTheme(next);
  }, [resolvedTheme]);

  const loadSession = useCallback(async (isCancelled: () => boolean) => {
    setView("loading");
    setStatusMessage("");
    setStatusError(false);
    try {
      const session = await checkSession();
      if (isCancelled()) return;
      setView(session === "authenticated" ? "signed-in" : "signed-out");
    } catch {
      if (isCancelled()) return;
      setView("error");
      setStatusError(true);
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
    setStatusError(false);
    setStatusMessage("");

    try {
      const result = await signIn(identifier, submittedPassword);
      if (result === "signed-in") {
        setIdentifier("");
        setStatusMessage("");
        setStatusError(false);
        setView("signed-in");
      } else if (result === "busy") {
        setStatusError(true);
        setStatusMessage("Sign-in is temporarily busy. Try again shortly.");
      } else {
        setStatusError(true);
        setStatusMessage("Username, email, or password is incorrect.");
      }
    } catch {
      setStatusError(true);
      setStatusMessage("Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setStatusError(false);
    setStatusMessage("Signing out…");
    try {
      await signOut();
      navigate({ section: "postings" });
      setView("signed-out");
      setStatusError(false);
      setStatusMessage("Signed out.");
    } catch {
      setStatusError(true);
      setStatusMessage("Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  const handleSessionExpired = useCallback(() => {
    navigate({ section: "postings" });
    setView("signed-out");
    setStatusError(false);
    setStatusMessage("Your session ended. Sign in again.");
  }, [navigate]);

  const handleSelectSection = useCallback(
    (section: WorkspaceSection) => {
      if (section === "postings") {
        navigate({ section: "postings" });
      } else if (section === "profile") {
        navigate({
          section: "profile",
          tab: route.section === "profile" ? route.tab : "details",
        });
      } else {
        navigate({
          section: "matching",
          tab: route.section === "matching" ? route.tab : "interview",
        });
      }
    },
    [navigate, route],
  );

  const handleSelectProfileTab = useCallback(
    (tab: ProfileTab) => {
      navigate({ section: "profile", tab });
    },
    [navigate],
  );

  const handleSelectMatchingTab = useCallback(
    (tab: MatchingTab) => {
      navigate({ section: "matching", tab });
    },
    [navigate],
  );

  if (view !== "signed-in") {
    return (
      <AuthScreen
        mode={view}
        identifier={identifier}
        password={password}
        busy={busy}
        statusMessage={statusMessage}
        statusError={statusError}
        resolvedTheme={resolvedTheme}
        onChangeIdentifier={setIdentifier}
        onChangePassword={setPassword}
        onSubmitSignIn={(event) => void handleSignIn(event)}
        onRetrySession={() => void loadSession(() => false)}
        onToggleTheme={handleToggleTheme}
      />
    );
  }

  return (
    <AppShell
      activeSection={route.section}
      resolvedTheme={resolvedTheme}
      busy={busy}
      statusMessage={statusMessage}
      statusError={statusError}
      onSelectSection={handleSelectSection}
      onToggleTheme={handleToggleTheme}
      onSignOut={() => void handleSignOut()}
    >
      {route.section === "postings" && (
        <PostingsWorkspace busy={busy} onSessionExpired={handleSessionExpired} />
      )}
      {route.section === "profile" && (
        <CareerProfileWorkspace
          activeTab={route.tab}
          busy={busy}
          onSelectTab={handleSelectProfileTab}
          onSessionExpired={handleSessionExpired}
        />
      )}
      {route.section === "matching" && (
        <MatchingWorkspace
          activeTab={route.tab}
          busy={busy}
          onSelectTab={handleSelectMatchingTab}
          onSessionExpired={handleSessionExpired}
        />
      )}
    </AppShell>
  );
}
