import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Briefcase,
  Building2,
  ClipboardCheck,
  FileText,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  UserCheck,
  X,
} from "lucide-react";
import type { WorkspaceSection } from "../hash-nav.ts";
import type { ResolvedTheme } from "../theme.ts";
import { Button } from "./ui/Button.tsx";

const SIDEBAR_STORAGE_KEY = "job-search-sidebar-collapsed";

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function storeCollapsedPreference(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
}

interface NavItemConfig {
  id: WorkspaceSection;
  label: string;
  icon: typeof FileText;
}

const navGroups: ReadonlyArray<{ heading: string; items: readonly NavItemConfig[] }> = [
  {
    heading: "Workspace",
    items: [
      { id: "postings", label: "Saved postings", icon: FileText },
      { id: "applications", label: "Applications", icon: ClipboardCheck },
      { id: "companies", label: "Companies", icon: Building2 },
    ],
  },
  {
    heading: "Profile & Matching",
    items: [
      { id: "profile", label: "Career profile", icon: UserCheck },
      { id: "matching", label: "Matching", icon: SlidersHorizontal },
    ],
  },
];

export interface AppShellProps {
  activeSection: WorkspaceSection;
  isAdmin: boolean;
  resolvedTheme: ResolvedTheme;
  busy: boolean;
  statusMessage: string;
  statusError: boolean;
  onSelectSection: (section: WorkspaceSection) => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
  children: ReactNode;
}

export function AppShell({
  activeSection,
  isAdmin,
  resolvedTheme,
  busy,
  statusMessage,
  statusError,
  onSelectSection,
  onToggleTheme,
  onSignOut,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedPreference);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [mobileOpen]);

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      storeCollapsedPreference(next);
      return next;
    });
  }

  function handleNavClick(section: WorkspaceSection) {
    onSelectSection(section);
    setMobileOpen(false);
  }

  function renderSidebarContent(isCollapsed: boolean, isMobile: boolean) {
    return (
      <div className="flex h-full flex-col">
        <div
          className={[
            "flex h-14 shrink-0 items-center border-b border-border-subtle",
            isCollapsed && !isMobile ? "justify-center px-2" : "justify-between px-4",
          ].join(" ")}
        >
          <div
            className={[
              "flex min-w-0 items-center gap-2.5",
              isCollapsed && !isMobile ? "sr-only" : "",
            ].join(" ")}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-contrast">
              <Briefcase className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="truncate text-sm font-semibold tracking-tight text-ink-primary">
              Job Search
            </span>
          </div>

          {isMobile ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close navigation menu"
              onClick={() => setMobileOpen(false)}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={toggleCollapsed}
            >
              {isCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          )}
        </div>

        <nav
          aria-label="Workspace"
          className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4"
        >
          {navGroups.map((group) => (
            <div key={group.heading} className="space-y-1">
              {(!isCollapsed || isMobile) && (
                <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  {group.heading}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    title={isCollapsed && !isMobile ? item.label : undefined}
                    onClick={() => handleNavClick(item.id)}
                    className={[
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                      isCollapsed && !isMobile ? "justify-center px-0" : "",
                      active
                        ? "bg-accent-soft text-accent-ink"
                        : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className={isCollapsed && !isMobile ? "sr-only" : "truncate"}>
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {isAdmin && (
            <div className="space-y-1">
              {(!isCollapsed || isMobile) && (
                <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Administration
                </p>
              )}
              <button
                type="button"
                aria-current={activeSection === "admin" ? "page" : undefined}
                title={isCollapsed && !isMobile ? "Admin" : undefined}
                onClick={() => handleNavClick("admin")}
                className={[
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                  isCollapsed && !isMobile ? "justify-center px-0" : "",
                  activeSection === "admin"
                    ? "bg-accent-soft text-accent-ink"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className={isCollapsed && !isMobile ? "sr-only" : "truncate"}>Admin</span>
              </button>
            </div>
          )}
        </nav>

        <div className="shrink-0 space-y-1.5 border-t border-border-subtle p-2.5">
          <button
            type="button"
            aria-current={activeSection === "ai" ? "page" : undefined}
            title={isCollapsed && !isMobile ? "AI settings" : undefined}
            onClick={() => handleNavClick("ai")}
            className={[
              "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
              isCollapsed && !isMobile ? "justify-center px-0" : "",
              activeSection === "ai"
                ? "bg-accent-soft text-accent-ink"
                : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className={isCollapsed && !isMobile ? "sr-only" : "truncate"}>AI settings</span>
          </button>
          {statusMessage !== "" && (!isCollapsed || isMobile) && (
            <p
              role={statusError ? "alert" : "status"}
              aria-live="polite"
              className={[
                "px-2.5 py-1 text-xs",
                statusError ? "text-danger-ink" : "text-ink-secondary",
              ].join(" ")}
            >
              {statusMessage}
            </p>
          )}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className={[
              "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary",
              isCollapsed && !isMobile ? "justify-center px-0" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className={isCollapsed && !isMobile ? "sr-only" : "truncate"}>
              {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
            </span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onSignOut}
            aria-label="Sign out"
            title={isCollapsed && !isMobile ? "Sign out" : undefined}
            className={[
              "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary disabled:opacity-50",
              isCollapsed && !isMobile ? "justify-center px-0" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className={isCollapsed && !isMobile ? "sr-only" : "truncate"}>Sign out</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-surface-canvas text-ink-primary">
      {/* Desktop collapsible sidebar */}
      <aside
        className={[
          "sticky top-0 hidden h-screen shrink-0 border-r border-border-subtle bg-surface-sidebar transition-[width] duration-200 lg:block",
          collapsed ? "w-16" : "w-60",
        ].join(" ")}
      >
        {renderSidebarContent(collapsed, false)}
      </aside>

      {/* Mobile drawer sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="presentation">
          <div
            className="fixed inset-0 bg-backdrop"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="relative z-10 h-full w-64 max-w-[80vw] border-r border-border-subtle bg-surface-sidebar shadow-xl"
          >
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border-subtle bg-surface-sidebar/95 px-4 backdrop-blur lg:hidden">
          <div className="flex items-center gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </Button>
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-accent-contrast">
                <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <span className="text-sm font-semibold text-ink-primary">Job Search</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            onClick={onToggleTheme}
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
