import { parse as parseHtml, NodeType, type HTMLElement, type Node } from "node-html-parser";
import {
  safeFetchHtml,
  type SafeFetchErrorCode,
  type SafeFetchOptions,
} from "./safe-url-fetch.ts";

export type PostingImportMethod = "json_ld" | "html_fallback";

export type PostingImportErrorCode =
  | SafeFetchErrorCode
  | "login_wall"
  | "bot_challenge"
  | "empty_content";

export interface PostingImportSuccess {
  ok: true;
  sourceUrl: string;
  companyName: string | null;
  positionTitle: string | null;
  originalText: string;
  method: PostingImportMethod;
  partialWarning: string | null;
}

export interface PostingImportFailure {
  ok: false;
  code: PostingImportErrorCode;
  error: string;
  fallbackHint: string;
}

export type PostingImportResult = PostingImportSuccess | PostingImportFailure;

const maxMetadataLength = 200;
const maxExtractedTextLength = 50_000;
const minExtractedTextLength = 80;
const shortTextWarningThreshold = 300;
const controlCharsPattern = /[\u0000-\u001F\u007F]+/g;

const defaultFallbackHint =
  "Paste the job posting text directly below or use the employer's direct career-page link.";

const blockTags = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "blockquote",
  "pre",
  "tr",
  "dt",
  "dd",
  "hr",
]);

const doubleBreakTags = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "section"]);

const chromeSelector =
  "script, style, noscript, template, svg, iframe, nav, header, footer, aside, [aria-hidden='true']";

function normalizeSingleLine(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(controlCharsPattern, " ").replace(/\s+/g, " ").trim();
  if (cleaned === "") return null;
  return cleaned.length > maxMetadataLength ? cleaned.slice(0, maxMetadataLength).trim() : cleaned;
}

function normalizeMultilineText(raw: string): string {
  const withoutNulls = raw.replace(/\u0000/g, "");
  const normalizedLines = withoutNulls
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trimEnd());
  return normalizedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function nodeToReadableText(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return node.text.replace(/\s+/g, " ");
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return "";
  }

  const el = node as HTMLElement;
  const tag = (el.rawTagName ?? "").toLowerCase();
  if (tag === "br") {
    return "\n";
  }
  if (tag === "hr") {
    return "\n\n";
  }

  const inner = el.childNodes.map(nodeToReadableText).join("");
  if (tag === "li") {
    const trimmed = inner.trim();
    return trimmed === "" ? "" : `\n- ${trimmed}\n`;
  }
  if (doubleBreakTags.has(tag)) {
    return `\n\n${inner}\n\n`;
  }
  if (blockTags.has(tag)) {
    return `\n${inner}\n`;
  }
  return inner;
}

function htmlFragmentToText(fragment: string): string {
  const parsed = parseHtml(fragment);
  parsed.querySelectorAll("script, style, noscript, template, svg, iframe").forEach((el) => {
    el.remove();
  });
  return normalizeMultilineText(nodeToReadableText(parsed));
}

function isJobPostingType(typeValue: unknown): boolean {
  const values = Array.isArray(typeValue) ? typeValue : [typeValue];
  return values.some((entry) => {
    if (typeof entry !== "string") return false;
    const normalized = entry.trim().toLowerCase();
    return (
      normalized === "jobposting" ||
      normalized === "https://schema.org/jobposting" ||
      normalized === "http://schema.org/jobposting"
    );
  });
}

function findJobPostingNodes(value: unknown, found: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      findJobPostingNodes(item, found);
    }
    return;
  }
  if (typeof value !== "object" || value === null) {
    return;
  }
  const record = value as Record<string, unknown>;
  if (isJobPostingType(record["@type"])) {
    found.push(record);
  }
  if ("@graph" in record) {
    findJobPostingNodes(record["@graph"], found);
  }
}

function extractHiringOrgName(raw: unknown): string | null {
  if (typeof raw === "string") {
    return normalizeSingleLine(raw);
  }
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    return normalizeSingleLine(record.name);
  }
  return null;
}

function formatLocationValue(value: unknown): string[] {
  if (typeof value === "string") {
    const cleaned = normalizeSingleLine(value);
    return cleaned ? [cleaned] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(formatLocationValue);
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const record = value as Record<string, unknown>;
  const address = record.address;
  if (typeof address === "string") {
    const cleaned = normalizeSingleLine(address);
    return cleaned ? [cleaned] : [];
  }
  if (typeof address === "object" && address !== null && !Array.isArray(address)) {
    const addr = address as Record<string, unknown>;
    const parts = [
      normalizeSingleLine(addr.addressLocality),
      normalizeSingleLine(addr.addressRegion),
      normalizeSingleLine(addr.addressCountry),
    ].filter((part): part is string => part !== null);
    if (parts.length > 0) {
      return [parts.join(", ")];
    }
  }
  const fallbackName = normalizeSingleLine(record.name);
  return fallbackName ? [fallbackName] : [];
}

function formatSalaryValue(raw: unknown): string | null {
  if (typeof raw === "string") {
    return normalizeSingleLine(raw);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const currency = normalizeSingleLine(record.currency) ?? "";
  const val = record.value;
  if (typeof val === "number" || typeof val === "string") {
    const amount = normalizeSingleLine(String(val));
    if (!amount) return null;
    return [amount, currency].filter(Boolean).join(" ");
  }
  if (typeof val === "object" && val !== null && !Array.isArray(val)) {
    const range = val as Record<string, unknown>;
    const min = range.minValue;
    const max = range.maxValue;
    const exact = range.value;
    const unit = normalizeSingleLine(range.unitText);

    let amountPart = "";
    if (min !== undefined && max !== undefined) {
      amountPart = `${String(min)}–${String(max)}`;
    } else if (min !== undefined) {
      amountPart = `from ${String(min)}`;
    } else if (max !== undefined) {
      amountPart = `up to ${String(max)}`;
    } else if (exact !== undefined) {
      amountPart = String(exact);
    }

    const cleanedAmount = normalizeSingleLine(amountPart);
    if (!cleanedAmount) return null;
    const base = [cleanedAmount, currency].filter(Boolean).join(" ");
    return unit ? `${base} / ${unit}` : base;
  }
  return null;
}

function formatEmploymentType(raw: unknown): string | null {
  const items = Array.isArray(raw) ? raw : [raw];
  const cleaned = items
    .map((entry) => normalizeSingleLine(entry))
    .filter((entry): entry is string => entry !== null);
  return cleaned.length > 0 ? cleaned.join(", ") : null;
}

function buildMetadataLines(node: Record<string, unknown>): string[] {
  const lines: string[] = [];

  const locationParts = [
    ...formatLocationValue(node.jobLocation),
    ...formatLocationValue(node.applicantLocationRequirements),
  ];
  const jobLocationType = normalizeSingleLine(node.jobLocationType);
  if (jobLocationType) {
    locationParts.push(jobLocationType);
  }
  const uniqueLocations = Array.from(new Set(locationParts));
  if (uniqueLocations.length > 0) {
    lines.push(`Location: ${uniqueLocations.join("; ")}`);
  }

  const employmentType = formatEmploymentType(node.employmentType);
  if (employmentType) {
    lines.push(`Employment type: ${employmentType}`);
  }

  const datePosted = normalizeSingleLine(node.datePosted);
  if (datePosted) {
    lines.push(`Date posted: ${datePosted}`);
  }

  const validThrough = normalizeSingleLine(node.validThrough);
  if (validThrough) {
    lines.push(`Valid through: ${validThrough}`);
  }

  const baseSalary = formatSalaryValue(node.baseSalary);
  if (baseSalary) {
    lines.push(`Base salary: ${baseSalary}`);
  }

  return lines;
}

function isJsonLdScript(el: HTMLElement): boolean {
  const typeAttr = el.getAttribute("type");
  if (!typeAttr) return false;
  return typeAttr.split(";", 1)[0].trim().toLowerCase() === "application/ld+json";
}

function extractFromJsonLd(root: HTMLElement): {
  positionTitle: string | null;
  companyName: string | null;
  descriptionText: string;
  metadataLines: string[];
} | null {
  const scripts = root.querySelectorAll("script").filter(isJsonLdScript);
  const candidates: Record<string, unknown>[] = [];

  for (const script of scripts) {
    const rawJson = (script.textContent || script.rawText || "").trim();
    if (!rawJson) continue;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      findJobPostingNodes(parsed, candidates);
    } catch {
      // Ignore malformed JSON-LD blocks without logging untrusted page content.
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const chosen =
    candidates.find((node) => typeof node.description === "string" && node.description.trim().length > 0) ??
    candidates[0];

  const positionTitle = normalizeSingleLine(chosen.title);
  const companyName = extractHiringOrgName(chosen.hiringOrganization);
  const descriptionText =
    typeof chosen.description === "string" ? htmlFragmentToText(chosen.description) : "";
  const metadataLines = buildMetadataLines(chosen);

  return { positionTitle, companyName, descriptionText, metadataLines };
}

function detectBotChallenge(rawHtml: string, visibleText: string): boolean {
  const lowerHtml = rawHtml.toLowerCase();
  const lowerText = visibleText.toLowerCase();

  const htmlMarkers = [
    "cf-browser-verification",
    "challenge-platform",
    "g-recaptcha",
    "h-captcha",
    "datadome",
    "px-captcha",
  ];
  if (visibleText.length < 1500 && htmlMarkers.some((marker) => lowerHtml.includes(marker))) {
    return true;
  }

  const textMarkers = [
    "just a moment...",
    "checking your browser",
    "verify you are human",
    "enable javascript and cookies to continue",
    "attention required! | cloudflare",
    "ddos protection by",
  ];
  return visibleText.length < 1500 && textMarkers.some((marker) => lowerText.includes(marker));
}

function detectLoginWall(root: HTMLElement, visibleText: string): boolean {
  if (visibleText.length > 1500) {
    return false;
  }
  const hasPasswordField = root.querySelector("input[type='password']") !== null;
  const lowerText = visibleText.toLowerCase();
  const loginPhrases = [
    "sign in to continue",
    "sign in to view",
    "log in to continue",
    "log in to view",
    "please sign in",
    "please log in",
    "login required",
    "create an account to apply",
  ];
  return (hasPasswordField && visibleText.length < 900) || loginPhrases.some((p) => lowerText.includes(p));
}

function detectJsOnlyShell(rawHtml: string, visibleText: string): boolean {
  if (visibleText.length >= minExtractedTextLength) {
    return false;
  }
  const lowerText = visibleText.toLowerCase();
  const lowerHtml = rawHtml.toLowerCase();
  return (
    visibleText.length === 0 ||
    lowerText.includes("enable javascript") ||
    lowerText.includes("requires javascript") ||
    lowerHtml.includes("__next_data__") ||
    lowerHtml.includes('id="root"') ||
    lowerHtml.includes('id="app"')
  );
}

function extractFallbackTitle(root: HTMLElement): string | null {
  const h1 = root.querySelector("h1");
  if (h1) {
    const title = normalizeSingleLine(h1.text);
    if (title) return title;
  }
  const ogTitle = root.querySelector("meta[property='og:title']");
  if (ogTitle) {
    const content = normalizeSingleLine(ogTitle.getAttribute("content"));
    if (content) return content;
  }
  const titleTag = root.querySelector("title");
  if (titleTag) {
    return normalizeSingleLine(titleTag.text);
  }
  return null;
}

function pickContentContainer(root: HTMLElement): HTMLElement {
  const selectors = ["main", "article", "[role='main']", "body"];
  for (const selector of selectors) {
    const matches = root.querySelectorAll(selector);
    let best: HTMLElement | null = null;
    let bestLength = 0;
    for (const candidate of matches) {
      const length = normalizeMultilineText(candidate.text).length;
      if (length > bestLength) {
        best = candidate;
        bestLength = length;
      }
    }
    if (best && (selector === "body" || bestLength >= minExtractedTextLength)) {
      return best;
    }
  }
  return root;
}

function finalizeSuccess(
  sourceUrl: string,
  companyName: string | null,
  positionTitle: string | null,
  rawText: string,
  method: PostingImportMethod,
): PostingImportSuccess {
  let originalText = rawText;
  let partialWarning: string | null = null;

  if (originalText.length > maxExtractedTextLength) {
    originalText = originalText.slice(0, maxExtractedTextLength).trimEnd();
    partialWarning =
      "This page was very long and the extracted text was truncated to 50,000 characters. Please review it before saving.";
  } else if (originalText.length < shortTextWarningThreshold) {
    partialWarning =
      "Only a short excerpt was extracted. Please check that the full posting is included or paste any missing details.";
  }

  return {
    ok: true,
    sourceUrl,
    companyName,
    positionTitle,
    originalText,
    method,
    partialWarning,
  };
}

/**
 * Extracts structured job posting fields from HTML without logging raw fetched content.
 * Prefers Schema.org JobPosting JSON-LD before falling back to readable HTML extraction.
 */
export function extractPostingFromHtml(html: string, finalUrl: string): PostingImportResult {
  const root = parseHtml(html);

  const jsonLd = extractFromJsonLd(root);
  if (jsonLd && jsonLd.descriptionText.length >= minExtractedTextLength) {
    const combined =
      jsonLd.metadataLines.length > 0
        ? `${jsonLd.descriptionText}\n\n${jsonLd.metadataLines.join("\n")}`
        : jsonLd.descriptionText;
    return finalizeSuccess(
      finalUrl,
      jsonLd.companyName,
      jsonLd.positionTitle,
      normalizeMultilineText(combined),
      "json_ld",
    );
  }

  const fallbackTitle = jsonLd?.positionTitle ?? extractFallbackTitle(root);
  const fallbackCompany = jsonLd?.companyName ?? null;
  const fallbackMetaLines = jsonLd?.metadataLines ?? [];

  const bodyRoot = parseHtml(html);
  bodyRoot.querySelectorAll(chromeSelector).forEach((el) => el.remove());
  const container = pickContentContainer(bodyRoot);
  const visibleText = normalizeMultilineText(nodeToReadableText(container));

  if (detectBotChallenge(html, visibleText)) {
    return {
      ok: false,
      code: "bot_challenge",
      error: "This site returned a bot-verification challenge instead of the job posting.",
      fallbackHint: defaultFallbackHint,
    };
  }

  if (detectLoginWall(bodyRoot, visibleText)) {
    return {
      ok: false,
      code: "login_wall",
      error: "This link appears to require signing in before the job posting is visible.",
      fallbackHint: defaultFallbackHint,
    };
  }

  if (visibleText.length < minExtractedTextLength || detectJsOnlyShell(html, visibleText)) {
    return {
      ok: false,
      code: "empty_content",
      error: "Could not find readable job posting text on this page (it may require JavaScript).",
      fallbackHint: defaultFallbackHint,
    };
  }

  const combined =
    fallbackMetaLines.length > 0
      ? `${visibleText}\n\n${fallbackMetaLines.join("\n")}`
      : visibleText;

  return finalizeSuccess(
    finalUrl,
    fallbackCompany,
    fallbackTitle,
    normalizeMultilineText(combined),
    "html_fallback",
  );
}

/** Fetches an HTTPS posting page via the SSRF-safe fetcher and extracts prefill fields. Never logs raw HTML. */
export async function importPostingFromUrl(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<PostingImportResult> {
  const fetched = await safeFetchHtml(rawUrl, options);
  if (!fetched.ok) {
    return {
      ok: false,
      code: fetched.code,
      error: fetched.error,
      fallbackHint: defaultFallbackHint,
    };
  }
  return extractPostingFromHtml(fetched.html, fetched.finalUrl);
}
