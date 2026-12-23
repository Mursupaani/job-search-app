export type WorkspaceSection =
  | "postings"
  | "applications"
  | "companies"
  | "profile"
  | "matching"
  | "ai"
  | "admin";
export type ProfileTab = "details" | "facts" | "skills" | "links";
export type MatchingTab = "interview" | "preferences" | "settings";
export type AiTab = "settings" | "gateway" | "logs";
export type AdminTab = "ai";

export type AppRoute =
  | { section: "postings" }
  | { section: "applications"; applicationId?: number }
  | { section: "companies"; companyId?: number }
  | { section: "profile"; tab: ProfileTab }
  | { section: "matching"; tab: MatchingTab }
  | { section: "ai"; tab: AiTab }
  | { section: "admin"; tab: AdminTab };

const profileTabs: readonly ProfileTab[] = ["details", "facts", "skills", "links"];
const matchingTabs: readonly MatchingTab[] = ["interview", "preferences", "settings"];
const aiTabs: readonly AiTab[] = ["settings", "gateway", "logs"];

function isProfileTab(value: string): value is ProfileTab {
  return (profileTabs as readonly string[]).includes(value);
}

function isMatchingTab(value: string): value is MatchingTab {
  return (matchingTabs as readonly string[]).includes(value);
}

function isAiTab(value: string): value is AiTab {
  return (aiTabs as readonly string[]).includes(value);
}

function parseOptionalPositiveId(raw: string): number | undefined {
  if (!/^[1-9][0-9]*$/.test(raw)) return undefined;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

/** Parses a browser URL hash into a valid workspace + sub-tab route with safe defaults. */
export function parseAppHash(rawHash: string): AppRoute {
  const cleaned = rawHash.replace(/^#\/?/, "").trim().toLowerCase();
  if (cleaned === "" || cleaned === "postings") {
    return { section: "postings" };
  }

  const [section, rawSub = ""] = cleaned.split("/", 2);
  if (section === "applications") {
    const applicationId = parseOptionalPositiveId(rawSub);
    return applicationId !== undefined
      ? { section: "applications", applicationId }
      : { section: "applications" };
  }
  if (section === "companies") {
    const companyId = parseOptionalPositiveId(rawSub);
    return companyId !== undefined
      ? { section: "companies", companyId }
      : { section: "companies" };
  }
  if (section === "profile") {
    return {
      section: "profile",
      tab: isProfileTab(rawSub) ? rawSub : "details",
    };
  }
  if (section === "matching") {
    return {
      section: "matching",
      tab: isMatchingTab(rawSub) ? rawSub : "interview",
    };
  }
  if (section === "ai") {
    return {
      section: "ai",
      tab: isAiTab(rawSub) ? rawSub : "settings",
    };
  }
  if (section === "admin") {
    return {
      section: "admin",
      tab: "ai",
    };
  }
  return { section: "postings" };
}

/** Formats an AppRoute into a canonical URL hash string. */
export function formatAppHash(route: AppRoute): string {
  if (route.section === "postings") {
    return "#postings";
  }
  if (route.section === "applications") {
    return route.applicationId ? `#applications/${route.applicationId}` : "#applications";
  }
  if (route.section === "companies") {
    return route.companyId ? `#companies/${route.companyId}` : "#companies";
  }
  return `#${route.section}/${route.tab}`;
}
