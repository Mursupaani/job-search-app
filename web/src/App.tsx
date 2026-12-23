import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { AdminWorkspace } from "./AdminWorkspace.tsx";
import { AiSettingsWorkspace } from "./AiSettingsWorkspace.tsx";
import { ApplicationsWorkspace } from "./ApplicationsWorkspace.tsx";
import { checkSession, signIn, signOut, type AccountRole } from "./api.ts";
import { CareerProfileWorkspace } from "./CareerProfileWorkspace.tsx";
import { CompaniesWorkspace } from "./CompaniesWorkspace.tsx";
import { AppShell } from "./components/AppShell.tsx";
import { AuthScreen } from "./components/AuthScreen.tsx";
import {
  formatAppHash,
  parseAppHash,
  type AiTab,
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
  const [role, setRole] = useState<AccountRole>("member");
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
      if (session.authenticated) {
        setRole(session.role);
        setView("signed-in");
      } else {
        setRole("member");
        setView("signed-out");
      }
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
        const session = await checkSession();
        if (session.authenticated) {
          setRole(session.role);
          setView("signed-in");
        } else {
          setView("signed-out");
        }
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
      setRole("member");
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
    setRole("member");
    navigate({ section: "postings" });
    setView("signed-out");
    setStatusError(false);
    setStatusMessage("Your session ended. Sign in again.");
  }, [navigate]);

  const handleSelectSection = useCallback(
    (section: WorkspaceSection) => {
      if (section === "postings") {
        navigate({ section: "postings" });
      } else if (section === "applications") {
        navigate({ section: "applications" });
      } else if (section === "companies") {
        navigate({ section: "companies" });
      } else if (section === "profile") {
        navigate({
          section: "profile",
          tab: route.section === "profile" ? route.tab : "details",
        });
      } else if (section === "matching") {
        navigate({
          section: "matching",
          tab: route.section === "matching" ? route.tab : "interview",
        });
      } else if (section === "ai") {
        navigate({
          section: "ai",
          tab: route.section === "ai" ? route.tab : "settings",
        });
      } else if (section === "admin" && role === "admin") {
        navigate({ section: "admin", tab: "ai" });
      }
    },
    [navigate, route, role],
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

  const handleSelectAiTab = useCallback(
    (tab: AiTab) => {
      navigate({ section: "ai", tab });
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
      activeSection={route.section === "admin" && role !== "admin" ? "postings" : route.section}
      isAdmin={role === "admin"}
      resolvedTheme={resolvedTheme}
      busy={busy}
      statusMessage={statusMessage}
      statusError={statusError}
      onSelectSection={handleSelectSection}
      onToggleTheme={handleToggleTheme}
      onSignOut={() => void handleSignOut()}
    >
      {(route.section === "postings" || (route.section === "admin" && role !== "admin")) && (
        <PostingsWorkspace busy={busy} onSessionExpired={handleSessionExpired} />
      )}
      {route.section === "applications" && (
        <ApplicationsWorkspace
          selectedApplicationId={route.applicationId}
          onSelectApplication={(applicationId) =>
            navigate(
              applicationId !== undefined
                ? { section: "applications", applicationId }
                : { section: "applications" },
            )
          }
          onOpenCompany={(companyId) => navigate({ section: "companies", companyId })}
          onSessionExpired={handleSessionExpired}
        />
      )}
      {route.section === "companies" && (
        <CompaniesWorkspace
          selectedCompanyId={route.companyId}
          onSelectCompany={(companyId) =>
            navigate(
              companyId !== undefined
                ? { section: "companies", companyId }
                : { section: "companies" },
            )
          }
          onOpenApplication={(applicationId) => navigate({ section: "applications", applicationId })}
          onSessionExpired={handleSessionExpired}
        />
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
      {route.section === "ai" && (
        <AiSettingsWorkspace
          activeTab={route.tab}
          busy={busy}
          onSelectTab={handleSelectAiTab}
          onSessionExpired={handleSessionExpired}
        />
      )}
      {route.section === "admin" && role === "admin" && (
        <AdminWorkspace onSessionExpired={handleSessionExpired} />
      )}
    </AppShell>
  );
}
