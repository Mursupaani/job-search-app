export type WorkspaceSection = "postings" | "profile" | "matching";
export type ProfileTab = "details" | "facts" | "skills" | "links";
export type MatchingTab = "interview" | "preferences" | "settings";

export type AppRoute =
  | { section: "postings" }
  | { section: "profile"; tab: ProfileTab }
  | { section: "matching"; tab: MatchingTab };

const profileTabs: readonly ProfileTab[] = ["details", "facts", "skills", "links"];
const matchingTabs: readonly MatchingTab[] = ["interview", "preferences", "settings"];

function isProfileTab(value: string): value is ProfileTab {
  return (profileTabs as readonly string[]).includes(value);
}

function isMatchingTab(value: string): value is MatchingTab {
  return (matchingTabs as readonly string[]).includes(value);
}

/** Parses a browser URL hash into a valid workspace + sub-tab route with safe defaults. */
export function parseAppHash(rawHash: string): AppRoute {
  const cleaned = rawHash.replace(/^#\/?/, "").trim().toLowerCase();
  if (cleaned === "" || cleaned === "postings") {
    return { section: "postings" };
  }

  const [section, rawSub = ""] = cleaned.split("/", 2);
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
  return { section: "postings" };
}

/** Formats an AppRoute into a canonical URL hash string. */
export function formatAppHash(route: AppRoute): string {
  if (route.section === "postings") {
    return "#postings";
  }
  return `#${route.section}/${route.tab}`;
}
