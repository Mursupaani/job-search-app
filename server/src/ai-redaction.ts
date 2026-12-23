import { sha256Buffer } from "./ai-crypto.ts";

export interface RedactionProfileLink {
  url: string;
}

export interface RedactionSkill {
  name: string;
  category: string;
  proficiency: string | null;
  confirmed: boolean;
}

export interface RedactionCareerFact {
  category: string;
  title: string;
  organization: string | null;
  organizationDescription: string | null;
  summary: string;
  outcomes: string | null;
  context: string | null;
  duration: string | null;
  recency: string | null;
  proficiency: string | null;
  confirmed: boolean;
}

export interface RedactionProfileInput {
  displayName: string;
  contactEmail: string | null;
  signInEmail: string | null;
  phone: string | null;
  streetAddress: string | null;
  links: RedactionProfileLink[];
  skills: RedactionSkill[];
  facts: RedactionCareerFact[];
}

export interface KnownRedactionEntities {
  exactReplacements: Array<{ value: string; placeholder: string }>;
  partialTokens: Array<{ token: string; reason: string; placeholder: string }>;
}

export type UncertainSpanKind =
  | "partial_name"
  | "partial_org"
  | "email"
  | "url"
  | "handle"
  | "address"
  | "digits";

export interface UncertainSpan {
  id: string;
  kind: UncertainSpanKind;
  start: number;
  end: number;
  text: string;
  snippet: string;
  reason: string;
  suggestedReplacement: string;
}

export interface RedactionResult {
  redactedText: string;
  autoRedactions: number;
  uncertainSpans: UncertainSpan[];
  needsCleanExcerpt: boolean;
  keptSafeTexts: string[];
}

export interface SpanResolution {
  spanId: string;
  action: "edit" | "remove" | "keep_safe";
  replacement?: string;
}

export interface SerializedProfileForAi {
  skills: Array<{ name: string; category: string; proficiency: string | null }>;
  facts: Array<{
    category: string;
    title: string | null;
    organizationDescription: string | null;
    summary: string;
    outcomes: string | null;
    context: string | null;
    duration: string | null;
    recency: string | null;
    proficiency: string | null;
  }>;
}

export interface CanonicalPayloadInput {
  taskType: string;
  modelId: string;
  systemInstruction: string;
  promptText: string;
  maxOutputTokens: number;
  responseMimeType?: "application/json";
  responseJsonSchema?: Record<string, unknown>;
}

const GENERIC_STOP_TOKENS = new Set([
  "the", "and", "for", "with", "inc", "ltd", "llc", "oy", "oyj", "ab", "gmbh",
  "corp", "corporation", "company", "group", "team", "lab", "labs", "app",
  "web", "dev", "software", "systems", "services", "solutions", "tech",
  "technology", "digital", "global", "nordic", "finland", "helsinki", "example",
  "senior", "junior", "lead", "engineer", "developer", "manager", "designer",
  "street", "avenue", "road", "katu", "tie", "polku", "kuja",
  "full", "stack", "based", "product", "engineering", "backend", "frontend",
  "platform", "service", "tracker", "portal", "dashboard", "inventory",
  "client", "server", "engine", "data", "cloud", "mobile", "open", "source",
  "personal", "community", "project", "system", "site", "page", "builder",
  "editor", "viewer", "search", "chat", "agent", "model", "test", "demo",
  "prototype", "internal", "modern", "smart", "auto", "real", "time", "live",
  "work", "task", "plan", "note", "notes", "file", "files", "code", "user",
  "users", "auth", "home", "core", "base", "main", "tool", "tools", "helper",
  "library", "studio", "works", "seed", "react", "node", "java", "python",
  "rust", "typescript", "javascript", "postgres", "postgresql", "docker",
  "linux", "github", "gitlab", "next", "plus", "mini", "micro", "multi",
  "cross", "fast", "sync", "link", "view", "form", "list", "grid", "chart",
  "graph", "store", "shop", "mail", "feed", "blog", "wiki", "docs", "info",
  "media", "game", "book", "learn", "study", "course", "career", "resume",
  "profile", "match", "score", "check", "scan", "build", "host", "network",
  "security", "design", "analytics", "automation", "assistant", "workflow",
  "pipeline", "monitoring", "testing", "deployment", "integration",
  "management", "consulting", "research", "finance", "health", "education",
  "logistics", "retail", "energy", "gaming", "travel", "sports", "food",
  "green", "blue", "north", "south", "east", "west", "first", "second",
  "third", "world", "local", "remote", "hybrid", "office", "daily", "weekly",
  "monthly", "annual", "active", "custom", "public", "private", "shared",
  "simple", "basic", "advanced", "standard", "premium", "enterprise",
  "startup", "scale",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addExact(
  list: Array<{ value: string; placeholder: string }>,
  seen: Set<string>,
  raw: string | null | undefined,
  placeholder: string,
): void {
  const trimmed = raw?.trim() ?? "";
  if (trimmed.length < 2) {
    return;
  }
  const key = trimmed.toLowerCase();
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  list.push({ value: trimmed, placeholder });
}

function addPartialTokens(
  list: Array<{ token: string; reason: string; placeholder: string }>,
  seen: Set<string>,
  raw: string | null | undefined,
  reason: string,
  placeholder: string,
  options: { minLength?: number; skipTokens?: ReadonlySet<string> } = {},
): void {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    return;
  }
  const minLength = options.minLength ?? 4;
  const skipTokens = options.skipTokens;
  const parts = trimmed
    .split(/[\s,.;:()[\]/\\|@+-]+/)
    .map((part) => part.trim())
    .filter((part) => {
      const lower = part.toLowerCase();
      return (
        part.length >= minLength &&
        !GENERIC_STOP_TOKENS.has(lower) &&
        !(skipTokens && skipTokens.has(lower))
      );
    });
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    list.push({ token: part, reason, placeholder });
  }
}

/** Collects known PII, link, employer, and project strings from an account's profile. */
export function buildKnownRedactionEntities(
  profile: RedactionProfileInput,
): KnownRedactionEntities {
  const exactReplacements: Array<{ value: string; placeholder: string }> = [];
  const exactSeen = new Set<string>();
  const partialTokens: Array<{ token: string; reason: string; placeholder: string }> = [];
  const partialSeen = new Set<string>();

  addExact(exactReplacements, exactSeen, profile.displayName, "[REDACTED_NAME]");
  addPartialTokens(partialTokens, partialSeen, profile.displayName, "Possible partial name match", "[REDACTED_NAME]");

  addExact(exactReplacements, exactSeen, profile.contactEmail, "[REDACTED_EMAIL]");
  addExact(exactReplacements, exactSeen, profile.signInEmail, "[REDACTED_EMAIL]");
  addExact(exactReplacements, exactSeen, profile.phone, "[REDACTED_PHONE]");
  if (profile.phone) {
    const compact = profile.phone.replace(/[\s()-]+/g, "");
    if (compact.length >= 6) {
      addExact(exactReplacements, exactSeen, compact, "[REDACTED_PHONE]");
    }
  }
  addExact(exactReplacements, exactSeen, profile.streetAddress, "[REDACTED_ADDRESS]");

  for (const link of profile.links) {
    addExact(exactReplacements, exactSeen, link.url, "[REDACTED_LINK]");
    try {
      const parsed = new URL(link.url);
      if (parsed.hostname) {
        addExact(exactReplacements, exactSeen, parsed.hostname, "[REDACTED_LINK]");
      }
      const pathTrimmed = parsed.pathname.replace(/^\/+|\/+$/g, "");
      if (pathTrimmed.length >= 3) {
        addExact(exactReplacements, exactSeen, pathTrimmed, "[REDACTED_LINK]");
      }
    } catch {
      // Ignore malformed stored URLs.
    }
  }

  const skillTokens = new Set<string>();
  for (const skill of profile.skills) {
    for (const part of skill.name.split(/[\s,.;:()[\]/\\|@+-]+/)) {
      const lower = part.trim().toLowerCase();
      if (lower.length >= 2) {
        skillTokens.add(lower);
      }
    }
  }

  for (const fact of profile.facts) {
    if (fact.organization) {
      addExact(exactReplacements, exactSeen, fact.organization, "[REDACTED_ORG]");
      addPartialTokens(
        partialTokens,
        partialSeen,
        fact.organization,
        "Possible partial employer or organization name",
        "[REDACTED_ORG]",
      );
    }
    if (fact.category === "project") {
      addExact(exactReplacements, exactSeen, fact.title, "[REDACTED_PROJECT]");
      addPartialTokens(
        partialTokens,
        partialSeen,
        fact.title,
        "Possible partial project name",
        "[REDACTED_PROJECT]",
        { minLength: 5, skipTokens: skillTokens },
      );
    }
  }

  // Strip longest strings first so compound names/URLs match completely.
  exactReplacements.sort((a, b) => b.value.length - a.value.length);
  return { exactReplacements, partialTokens };
}

function makeSnippet(text: string, start: number, end: number): string {
  const from = Math.max(0, start - 32);
  const to = Math.min(text.length, end + 32);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < text.length ? "…" : "";
  return `${prefix}${text.slice(from, to)}${suffix}`;
}

function overlaps(start: number, end: number, ranges: Array<{ start: number; end: number }>): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

function collectPlaceholderRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const placeholderRegex = /\[REDACTED_[A-Z_]+\]/g;
  let match: RegExpExecArray | null;
  while ((match = placeholderRegex.exec(text)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  return ranges;
}

/**
 * Identifies one exact occurrence of a flagged string by its text plus the
 * characters around it, so keeping one occurrence safe never clears another.
 */
function keepSafeKey(text: string, start: number, end: number): string {
  const before = text.slice(Math.max(0, start - 16), start);
  const after = text.slice(end, end + 16);
  return `${before}\u0000${text.slice(start, end)}\u0000${after}`.toLowerCase();
}

function detectUncertainSpans(
  text: string,
  known: KnownRedactionEntities,
  keptSafeTexts: string[],
): UncertainSpan[] {
  const keptSet = new Set(keptSafeTexts);
  const usedRanges: Array<{ start: number; end: number }> = collectPlaceholderRanges(text);
  const spans: UncertainSpan[] = [];

  const pushMatches = (
    regex: RegExp,
    kind: UncertainSpanKind,
    reason: string,
    suggestedReplacement: string,
  ) => {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      const end = start + value.length;
      if (value.trim() === "" || overlaps(start, end, usedRanges)) {
        continue;
      }
      if (keptSet.has(keepSafeKey(text, start, end))) {
        usedRanges.push({ start, end });
        continue;
      }
      usedRanges.push({ start, end });
      spans.push({
        id: sha256Buffer(`${kind}:${start}:${end}:${value}`).toString("hex").slice(0, 12),
        kind,
        start,
        end,
        text: value,
        snippet: makeSnippet(text, start, end),
        reason,
        suggestedReplacement,
      });
    }
  };

  // Unknown email addresses
  pushMatches(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    "email",
    "Possible email address remaining in text",
    "[REDACTED_EMAIL]",
  );

  // Unknown URLs
  pushMatches(
    /https?:\/\/[^\s<>)"']+/gi,
    "url",
    "Possible URL or personal link remaining in text",
    "[REDACTED_LINK]",
  );

  // @handles
  pushMatches(
    /(?<![A-Za-z0-9._%+-])@[A-Za-z0-9_.-]{2,32}/g,
    "handle",
    "Possible username or social handle",
    "[REDACTED_HANDLE]",
  );

  // Street/postal-code-like patterns
  pushMatches(
    /\b(?:\d{5}\s+[A-ZÅÄÖ][A-Za-zåäö-]{2,}|[A-ZÅÄÖ][A-Za-zåäö-]+(?:katu|tie|polku|kuja|street|avenue|road|st\.?|ave\.?|rd\.?)\s+\d+[A-Za-z0-9\s-]{0,12})\b/gi,
    "address",
    "Possible street address or postal code",
    "[REDACTED_ADDRESS]",
  );

  // Long digit runs (phones, IDs, postal/account numbers)
  pushMatches(
    /(?:\+?\d[\d\s()-]{5,}\d)/g,
    "digits",
    "Long numeric sequence (possible phone or ID number)",
    "[REDACTED_NUMBER]",
  );

  // Partial tokens from saved display name, employers, and projects
  for (const item of known.partialTokens) {
    const tokenRegex = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(item.token)}(?![A-Za-z0-9])`, "gi");
    pushMatches(
      tokenRegex,
      item.placeholder === "[REDACTED_NAME]" ? "partial_name" : "partial_org",
      item.reason,
      item.placeholder,
    );
  }

  spans.sort((a, b) => a.start - b.start);
  return spans;
}

/**
 * Deterministically strips known exact PII/org/project values and returns any
 * remaining uncertain spans that require user resolution before sending.
 */
export function redactFreeText(
  rawText: string,
  known: KnownRedactionEntities,
  keptSafeTexts: string[] = [],
): RedactionResult {
  let text = rawText.replace(/\r\n/g, "\n");
  let autoRedactions = 0;

  for (const item of known.exactReplacements) {
    const pattern = new RegExp(escapeRegExp(item.value), "gi");
    text = text.replace(pattern, () => {
      autoRedactions += 1;
      return item.placeholder;
    });
  }

  const uncertainSpans = detectUncertainSpans(text, known, keptSafeTexts);
  return {
    redactedText: text,
    autoRedactions,
    uncertainSpans,
    needsCleanExcerpt: uncertainSpans.length > 0,
    keptSafeTexts: [...keptSafeTexts],
  };
}

/**
 * Applies user decisions (edit, remove, keep_safe) for flagged uncertain spans,
 * then re-runs the full server-side redactor to verify no new PII was introduced.
 */
export function applySpanResolutions(
  currentRedactedText: string,
  known: KnownRedactionEntities,
  resolutions: SpanResolution[],
  previouslyKeptSafe: string[] = [],
): RedactionResult {
  const currentSpans = detectUncertainSpans(currentRedactedText, known, previouslyKeptSafe);
  const byId = new Map(currentSpans.map((span) => [span.id, span]));
  const keptSet = new Set(previouslyKeptSafe);

  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  for (const resolution of resolutions) {
    const span = byId.get(resolution.spanId);
    if (!span) {
      continue;
    }
    if (resolution.action === "keep_safe") {
      keptSet.add(keepSafeKey(currentRedactedText, span.start, span.end));
    } else if (resolution.action === "remove") {
      edits.push({ start: span.start, end: span.end, replacement: "" });
    } else if (resolution.action === "edit") {
      edits.push({
        start: span.start,
        end: span.end,
        replacement: resolution.replacement ?? span.suggestedReplacement,
      });
    }
  }

  // Apply replacements from end to start so earlier offsets remain valid.
  edits.sort((a, b) => b.start - a.start);
  let updatedText = currentRedactedText;
  for (const edit of edits) {
    updatedText =
      updatedText.slice(0, edit.start) + edit.replacement + updatedText.slice(edit.end);
  }

  return redactFreeText(updatedText, known, Array.from(keptSet));
}

/**
 * Serializes ONLY confirmed, allowlisted career profile fields for AI tasks.
 * Omits all profile PII, links, photos, employer names, and project titles.
 */
export function serializeConfirmedProfileForAi(
  profile: RedactionProfileInput,
  known: KnownRedactionEntities,
): SerializedProfileForAi {
  const skills = profile.skills
    .filter((skill) => skill.confirmed)
    .map((skill) => ({
      name: redactFreeText(skill.name, known, []).redactedText,
      category: skill.category,
      proficiency: skill.proficiency
        ? redactFreeText(skill.proficiency, known, []).redactedText
        : null,
    }));

  const facts = profile.facts
    .filter((fact) => fact.confirmed)
    .map((fact) => ({
      category: fact.category,
      title:
        fact.category === "project"
          ? null
          : redactFreeText(fact.title, known, []).redactedText,
      organizationDescription: fact.organizationDescription
        ? redactFreeText(fact.organizationDescription, known, []).redactedText
        : null,
      summary: redactFreeText(fact.summary, known, []).redactedText,
      outcomes: fact.outcomes
        ? redactFreeText(fact.outcomes, known, []).redactedText
        : null,
      context: fact.context
        ? redactFreeText(fact.context, known, []).redactedText
        : null,
      duration: fact.duration,
      recency: fact.recency,
      proficiency: fact.proficiency,
    }));

  return { skills, facts };
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    // Null-prototype map ensures own "__proto__" keys stay ordinary properties instead of mutating the prototype.
    const sorted: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/** Builds a canonical JSON payload and its SHA-256 digest for restart-safe confirmation binding. */
export function buildCanonicalRedactedPayload(input: CanonicalPayloadInput): {
  canonicalJson: string;
  payloadHash: Buffer;
} {
  const payload: Record<string, unknown> = {
    maxOutputTokens: Math.trunc(input.maxOutputTokens),
    modelId: input.modelId,
    promptText: input.promptText,
  };
  if (input.responseJsonSchema !== undefined) {
    payload.responseJsonSchema = canonicalizeJsonValue(input.responseJsonSchema);
  }
  if (input.responseMimeType !== undefined) {
    payload.responseMimeType = input.responseMimeType;
  }
  payload.systemInstruction = input.systemInstruction;
  payload.taskType = input.taskType;
  const canonicalJson = JSON.stringify(payload);
  return {
    canonicalJson,
    payloadHash: sha256Buffer(canonicalJson),
  };
}

/** Rough conservative token estimate for input reservation (UTF-8 bytes / 3 + overhead). */
export function estimateInputTokens(
  systemInstruction: string,
  promptText: string,
  responseJsonSchema?: Record<string, unknown>,
): number {
  const serializedSchema: string | undefined =
    responseJsonSchema !== undefined ? JSON.stringify(responseJsonSchema) : undefined;
  const schemaBytes =
    typeof serializedSchema === "string"
      ? Buffer.byteLength(serializedSchema, "utf8")
      : 0;
  const bytes =
    Buffer.byteLength(systemInstruction, "utf8") +
    Buffer.byteLength(promptText, "utf8") +
    schemaBytes;
  return Math.max(1, Math.ceil(bytes / 3) + 16);
}
