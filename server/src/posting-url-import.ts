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

const chromeSelector = "script, style, noscript, template, svg, iframe, nav, header, footer, aside";

const placeholderValues = new Set(["unavailable", "n/a", "na", "none", "not specified", "unknown"]);

function cleanNonPlaceholder(raw: unknown): string | null {
  const cleaned = normalizeSingleLine(raw);
  if (!cleaned || placeholderValues.has(cleaned.toLowerCase())) {
    return null;
  }
  return cleaned;
}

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
    const cleaned = cleanNonPlaceholder(value);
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
    const cleaned = cleanNonPlaceholder(address);
    return cleaned ? [cleaned] : [];
  }
  if (typeof address === "object" && address !== null && !Array.isArray(address)) {
    const addr = address as Record<string, unknown>;
    const parts = [
      cleanNonPlaceholder(addr.addressLocality),
      cleanNonPlaceholder(addr.addressRegion),
      cleanNonPlaceholder(addr.addressCountry),
    ].filter((part): part is string => part !== null);
    if (parts.length > 0) {
      return [parts.join(", ")];
    }
  }
  const fallbackName = cleanNonPlaceholder(record.name);
  return fallbackName ? [fallbackName] : [];
}

function formatSalaryValue(raw: unknown): string | null {
  if (typeof raw === "string") {
    return cleanNonPlaceholder(raw);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const currency = cleanNonPlaceholder(record.currency) ?? "";
  const val = record.value;
  if (typeof val === "number" || typeof val === "string") {
    const amount = cleanNonPlaceholder(String(val));
    if (!amount) return null;
    return [amount, currency].filter(Boolean).join(" ");
  }
  if (typeof val === "object" && val !== null && !Array.isArray(val)) {
    const range = val as Record<string, unknown>;
    const min = range.minValue != null ? cleanNonPlaceholder(String(range.minValue)) : null;
    const max = range.maxValue != null ? cleanNonPlaceholder(String(range.maxValue)) : null;
    const exact = range.value != null ? cleanNonPlaceholder(String(range.value)) : null;
    const unit = cleanNonPlaceholder(range.unitText);

    let amountPart = "";
    if (min !== null && max !== null) {
      amountPart = `${min}–${max}`;
    } else if (min !== null) {
      amountPart = `from ${min}`;
    } else if (max !== null) {
      amountPart = `up to ${max}`;
    } else if (exact !== null) {
      amountPart = exact;
    }

    if (!amountPart) return null;
    const base = [amountPart, currency].filter(Boolean).join(" ");
    return unit ? `${base} / ${unit}` : base;
  }
  return null;
}

function normalizeForDedupe(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function extractTextOrList(raw: unknown): string {
  if (typeof raw === "string") {
    return raw.includes("<") ? htmlFragmentToText(raw) : normalizeMultilineText(raw);
  }
  if (Array.isArray(raw)) {
    const parts = raw
      .map((item) => extractTextOrList(item))
      .filter((item) => item.length > 0);
    return parts.join(", ");
  }
  if (typeof raw === "object" && raw !== null) {
    const record = raw as Record<string, unknown>;
    if (typeof record.name === "string") {
      return cleanNonPlaceholder(record.name) ?? "";
    }
    if (typeof record.credentialCategory === "string") {
      return cleanNonPlaceholder(record.credentialCategory) ?? "";
    }
    if (typeof record.description === "string") {
      return extractTextOrList(record.description);
    }
    if (record.monthsOfExperience != null) {
      const months = cleanNonPlaceholder(String(record.monthsOfExperience));
      return months ? `${months} months` : "";
    }
  }
  return "";
}

function buildSupplementarySections(
  node: Record<string, unknown>,
  descriptionText: string,
): string[] {
  const sections: string[] = [];
  const descriptionNorm = normalizeForDedupe(descriptionText);

  const pushSection = (label: string, raw: unknown, inline: boolean) => {
    const text = extractTextOrList(raw).trim();
    if (!text) return;
    const textNorm = normalizeForDedupe(text);
    if (!textNorm || (descriptionNorm.length > 0 && descriptionNorm.includes(textNorm))) {
      return;
    }
    sections.push(inline ? `${label}: ${text}` : `${label}:\n${text}`);
  };

  pushSection("Qualifications", node.qualifications, false);
  pushSection("Responsibilities", node.responsibilities, false);
  pushSection("Skills", node.skills, true);
  pushSection("Experience requirements", node.experienceRequirements, true);
  pushSection("Education requirements", node.educationRequirements, true);
  pushSection("Benefits", node.jobBenefits, false);

  return sections;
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
  const jobLocationType = cleanNonPlaceholder(node.jobLocationType);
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
  supplementarySections: string[];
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
  const supplementarySections = buildSupplementarySections(chosen, descriptionText);
  const metadataLines = buildMetadataLines(chosen);

  return { positionTitle, companyName, descriptionText, supplementarySections, metadataLines };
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

function extractAdditionalHtmlContent(root: HTMLElement, existingText: string): string {
  root.querySelectorAll(chromeSelector).forEach((el) => el.remove());
  const container = pickContentContainer(root);
  const htmlText = normalizeMultilineText(nodeToReadableText(container));
  if (!htmlText) {
    return "";
  }

  const existingNorm = normalizeForDedupe(
    existingText
      .split("\n")
      .map((line) => line.replace(/^-\s+/, ""))
      .join(" "),
  );

  const lines = htmlText.split("\n");
  const isContentLine = new Array<boolean>(lines.length).fill(false);

  // First pass: keep non-duplicate lines of substantial length.
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const normLine = normalizeForDedupe(trimmed.replace(/^-\s+/, ""));
    if (normLine.length >= 25 && !existingNorm.includes(normLine)) {
      isContentLine[i] = true;
    }
  }

  const isKept = [...isContentLine];

  // Second pass: keep a single short non-duplicate heading directly above a kept content line.
  for (let i = 0; i < lines.length; i += 1) {
    if (isContentLine[i]) continue;
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const normLine = normalizeForDedupe(trimmed.replace(/^-\s+/, ""));
    if (normLine.length < 3 || normLine.length >= 25 || existingNorm.includes(normLine)) {
      continue;
    }
    let nextNonEmpty = i + 1;
    while (nextNonEmpty < lines.length && lines[nextNonEmpty].trim() === "") {
      nextNonEmpty += 1;
    }
    if (nextNonEmpty < lines.length && isContentLine[nextNonEmpty]) {
      isKept[i] = true;
    }
  }

  const outputLines: string[] = [];
  let pendingBlank = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === "") {
      if (outputLines.length > 0) {
        pendingBlank = true;
      }
      continue;
    }
    if (isKept[i]) {
      if (pendingBlank) {
        outputLines.push("");
        pendingBlank = false;
      }
      outputLines.push(lines[i]);
    }
  }

  const merged = normalizeMultilineText(outputLines.join("\n"));
  return merged.length >= minExtractedTextLength ? merged : "";
}

/**
 * Extracts structured job posting fields from HTML without logging raw fetched content.
 * Prefers Schema.org JobPosting JSON-LD before falling back to readable HTML extraction,
 * and appends non-duplicate readable HTML sections (such as collapsed accordions) when present.
 */
export function extractPostingFromHtml(html: string, finalUrl: string): PostingImportResult {
  const root = parseHtml(html);

  const jsonLd = extractFromJsonLd(root);
  const jsonLdBodyParts = jsonLd
    ? [jsonLd.descriptionText, ...jsonLd.supplementarySections].filter((part) => part.length > 0)
    : [];
  const jsonLdBody = jsonLdBodyParts.join("\n\n");

  if (jsonLd && jsonLdBody.length >= minExtractedTextLength) {
    const additionalHtml = extractAdditionalHtmlContent(root, jsonLdBody);
    const bodyWithHtml = additionalHtml ? `${jsonLdBody}\n\n${additionalHtml}` : jsonLdBody;
    const combined =
      jsonLd.metadataLines.length > 0
        ? `${bodyWithHtml}\n\n${jsonLd.metadataLines.join("\n")}`
        : bodyWithHtml;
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

  root.querySelectorAll(chromeSelector).forEach((el) => el.remove());
  const container = pickContentContainer(root);
  const visibleText = normalizeMultilineText(nodeToReadableText(container));

  if (detectBotChallenge(html, visibleText)) {
    return {
      ok: false,
      code: "bot_challenge",
      error: "This site returned a bot-verification challenge instead of the job posting.",
      fallbackHint: defaultFallbackHint,
    };
  }

  if (detectLoginWall(root, visibleText)) {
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
