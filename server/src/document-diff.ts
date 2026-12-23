import {
  ALLOWED_FONT_FAMILIES,
  sanitizeTypstLinkUrl,
  validateTypstColorHex,
  validateTypstFontSizePt,
  type CoverLetterBlock,
  type CoverLetterTextRun,
  type CvEducationItem,
  type CvExperienceItem,
  type CvLanguageItem,
  type TypstFontFamilyKey,
  type TypstParagraphAlign,
} from "./typst-templates.ts";

export interface CvContent {
  headline: string | null;
  summary: string | null;
  experience: CvExperienceItem[];
  skills: string[];
  education: CvEducationItem[];
  languages: CvLanguageItem[];
}

export interface CoverLetterContent {
  dateText: string | null;
  recipientLines: string[];
  subject: string | null;
  blocks: CoverLetterBlock[];
}

export interface DocumentLayout {
  fontFamily: TypstFontFamilyKey;
  fontSizePt: number;
  accentColorHex: string;
}

export interface ContactSnapshot {
  fullName: string;
  location: string | null;
  email: string | null;
  phone: string | null;
  links: { label: string; url: string }[];
}

export interface CvExperienceDiffItem {
  key: string;
  status: "added" | "removed" | "modified" | "unchanged";
  title: string;
  organization: string | null;
  period: string | null;
  location: string | null;
  addedBullets: string[];
  removedBullets: string[];
}

export interface CvSemanticDiff {
  headline: { status: "added" | "removed" | "modified" | "unchanged"; before: string | null; after: string | null };
  summary: { status: "added" | "removed" | "modified" | "unchanged"; before: string | null; after: string | null };
  skills: { added: string[]; removed: string[] };
  experience: CvExperienceDiffItem[];
  education: { added: string[]; removed: string[] };
  languages: { added: string[]; removed: string[] };
  hasChanges: boolean;
}

const MAX_SHORT_TEXT = 240;
const MAX_LONG_TEXT = 4000;
const MAX_ITEMS = 50;
const MAX_BULLETS = 30;
const MAX_BLOCKS = 80;
const MAX_RUNS = 100;
const ALLOWED_ALIGNMENTS = new Set<TypstParagraphAlign>(["left", "center", "right", "justify"]);

function cleanOptString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function cleanReqString(value: unknown, maxLen: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLen);
}

export function normalizeDocumentLayout(raw: unknown, defaultFontSizePt = 10): DocumentLayout {
  const obj = typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const rawFont = typeof obj.fontFamily === "string" ? obj.fontFamily : "sans";
  const fontFamily = Object.hasOwn(ALLOWED_FONT_FAMILIES, rawFont)
    ? (rawFont as TypstFontFamilyKey)
    : "sans";
  let fontSizePt = defaultFontSizePt;
  if (typeof obj.fontSizePt === "number" || typeof obj.fontSizePt === "string") {
    const parsed = Number(obj.fontSizePt);
    if (Number.isFinite(parsed)) {
      fontSizePt = validateTypstFontSizePt(parsed, defaultFontSizePt);
    }
  }
  const rawColor = typeof obj.accentColorHex === "string" ? obj.accentColorHex.toLowerCase() : undefined;
  const accentColorHex = validateTypstColorHex(rawColor, "#1f4e79");
  return { fontFamily, fontSizePt, accentColorHex };
}

export function normalizeCvContent(raw: unknown): CvContent {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Invalid CV content object.");
  }
  const obj = raw as Record<string, unknown>;
  const rawExp = Array.isArray(obj.experience) ? obj.experience.slice(0, MAX_ITEMS) : [];
  const experience: CvExperienceItem[] = [];
  for (const item of rawExp) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const title = cleanReqString(rec.title, MAX_SHORT_TEXT);
    if (!title) continue;
    const rawBullets = Array.isArray(rec.bullets) ? rec.bullets.slice(0, MAX_BULLETS) : [];
    const bullets = rawBullets
      .map((b) => (typeof b === "string" ? b.trim().slice(0, 1000) : ""))
      .filter(Boolean);
    experience.push({
      title,
      organization: cleanOptString(rec.organization, MAX_SHORT_TEXT),
      period: cleanOptString(rec.period, 120),
      location: cleanOptString(rec.location, 160),
      bullets,
    });
  }

  const rawSkills = Array.isArray(obj.skills) ? obj.skills.slice(0, 100) : [];
  const skills = rawSkills
    .map((s) => (typeof s === "string" ? s.trim().slice(0, 120) : ""))
    .filter(Boolean);

  const rawEdu = Array.isArray(obj.education) ? obj.education.slice(0, MAX_ITEMS) : [];
  const education: CvEducationItem[] = [];
  for (const item of rawEdu) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const degree = cleanReqString(rec.degree, MAX_SHORT_TEXT);
    if (!degree) continue;
    education.push({
      degree,
      institution: cleanOptString(rec.institution, MAX_SHORT_TEXT),
      period: cleanOptString(rec.period, 120),
      details: cleanOptString(rec.details, 1000),
    });
  }

  const rawLangs = Array.isArray(obj.languages) ? obj.languages.slice(0, MAX_ITEMS) : [];
  const languages: CvLanguageItem[] = [];
  for (const item of rawLangs) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const language = cleanReqString(rec.language, 100);
    if (!language) continue;
    languages.push({
      language,
      proficiency: cleanOptString(rec.proficiency, 100),
    });
  }

  return {
    headline: cleanOptString(obj.headline, MAX_SHORT_TEXT),
    summary: cleanOptString(obj.summary, MAX_LONG_TEXT),
    experience,
    skills,
    education,
    languages,
  };
}

function normalizeTextRun(raw: unknown): CoverLetterTextRun | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.text !== "string" || rec.text.length === 0) return null;
  const run: CoverLetterTextRun = {
    text: rec.text.slice(0, 10_000),
  };
  if (rec.bold === true) run.bold = true;
  if (rec.italic === true) run.italic = true;
  if (typeof rec.fontFamily === "string" && Object.hasOwn(ALLOWED_FONT_FAMILIES, rec.fontFamily)) {
    run.fontFamily = rec.fontFamily as TypstFontFamilyKey;
  }
  if (typeof rec.fontSizePt === "number" && Number.isFinite(rec.fontSizePt)) {
    run.fontSizePt = validateTypstFontSizePt(rec.fontSizePt, 10.5);
  }
  if (typeof rec.colorHex === "string" && /^#[0-9a-fA-F]{6}$/.test(rec.colorHex)) {
    run.colorHex = rec.colorHex.toLowerCase();
  }
  if (typeof rec.linkUrl === "string" && rec.linkUrl.trim()) {
    const safe = sanitizeTypstLinkUrl(rec.linkUrl);
    if (safe) run.linkUrl = safe;
  }
  return run;
}

export function normalizeCoverLetterContent(raw: unknown): CoverLetterContent {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Invalid cover letter content object.");
  }
  const obj = raw as Record<string, unknown>;
  const recipientLines = Array.isArray(obj.recipientLines)
    ? obj.recipientLines
        .slice(0, 10)
        .map((line) => (typeof line === "string" ? line.trim().slice(0, MAX_SHORT_TEXT) : ""))
        .filter(Boolean)
    : [];

  const rawBlocks = Array.isArray(obj.blocks) ? obj.blocks.slice(0, MAX_BLOCKS) : [];
  const blocks: CoverLetterBlock[] = [];
  for (const rawBlock of rawBlocks) {
    if (typeof rawBlock !== "object" || rawBlock === null || Array.isArray(rawBlock)) continue;
    const rec = rawBlock as Record<string, unknown>;
    if (rec.type === "paragraph") {
      const runs = (Array.isArray(rec.runs) ? rec.runs.slice(0, MAX_RUNS) : [])
        .map(normalizeTextRun)
        .filter((r): r is CoverLetterTextRun => r !== null);
      const align = typeof rec.align === "string" && ALLOWED_ALIGNMENTS.has(rec.align as TypstParagraphAlign)
        ? (rec.align as TypstParagraphAlign)
        : "left";
      const indentLevel = typeof rec.indentLevel === "number" && Number.isFinite(rec.indentLevel)
        ? Math.min(4, Math.max(0, Math.round(rec.indentLevel)))
        : 0;
      const spaceAfterPt = typeof rec.spaceAfterPt === "number" && Number.isFinite(rec.spaceAfterPt)
        ? Math.min(24, Math.max(0, Number(rec.spaceAfterPt.toFixed(2))))
        : 8;
      blocks.push({ type: "paragraph", align, indentLevel, spaceAfterPt, runs });
    } else if (rec.type === "bullet_list" || rec.type === "numbered_list") {
      const rawItems = Array.isArray(rec.items) ? rec.items.slice(0, MAX_ITEMS) : [];
      const items = rawItems
        .map((itemRuns) =>
          (Array.isArray(itemRuns) ? itemRuns.slice(0, MAX_RUNS) : [])
            .map(normalizeTextRun)
            .filter((r): r is CoverLetterTextRun => r !== null),
        )
        .filter((runs) => runs.length > 0);
      if (items.length === 0) continue;
      const spaceAfterPt = typeof rec.spaceAfterPt === "number" && Number.isFinite(rec.spaceAfterPt)
        ? Math.min(24, Math.max(0, Number(rec.spaceAfterPt.toFixed(2))))
        : 8;
      blocks.push({ type: rec.type, items, spaceAfterPt });
    }
  }

  return {
    dateText: cleanOptString(obj.dateText, 120),
    recipientLines,
    subject: cleanOptString(obj.subject, MAX_SHORT_TEXT),
    blocks,
  };
}

function fieldDiff(before: string | null, after: string | null) {
  const b = before?.trim() || null;
  const a = after?.trim() || null;
  if (b === a) return { status: "unchanged" as const, before: b, after: a };
  if (b === null && a !== null) return { status: "added" as const, before: null, after: a };
  if (b !== null && a === null) return { status: "removed" as const, before: b, after: null };
  return { status: "modified" as const, before: b, after: a };
}

function expKey(item: CvExperienceItem): string {
  return `${item.title.trim().toLowerCase()}|${(item.organization ?? "").trim().toLowerCase()}|${(item.period ?? "").trim().toLowerCase()}`;
}

function formatEdu(item: CvEducationItem): string {
  return [item.degree, item.institution, item.period, item.details].filter(Boolean).join(" — ");
}

function formatLang(item: CvLanguageItem): string {
  return item.proficiency ? `${item.language} (${item.proficiency})` : item.language;
}

/** Computes a readable semantic diff between two structured CV versions. */
export function computeCvDiff(baseline: CvContent, current: CvContent): CvSemanticDiff {
  const headline = fieldDiff(baseline.headline, current.headline);
  const summary = fieldDiff(baseline.summary, current.summary);

  const baseSkills = new Set(baseline.skills.map((s) => s.trim()));
  const currSkills = new Set(current.skills.map((s) => s.trim()));
  const addedSkills = current.skills.filter((s) => !baseSkills.has(s.trim()));
  const removedSkills = baseline.skills.filter((s) => !currSkills.has(s.trim()));

  const baseExpMap = new Map<string, CvExperienceItem>();
  for (const item of baseline.experience) {
    baseExpMap.set(expKey(item), item);
  }
  const seenKeys = new Set<string>();
  const experience: CvExperienceDiffItem[] = [];

  for (const curr of current.experience) {
    const key = expKey(curr);
    seenKeys.add(key);
    const prev = baseExpMap.get(key);
    if (!prev) {
      experience.push({
        key,
        status: "added",
        title: curr.title,
        organization: curr.organization ?? null,
        period: curr.period ?? null,
        location: curr.location ?? null,
        addedBullets: [...curr.bullets],
        removedBullets: [],
      });
      continue;
    }
    const prevSet = new Set(prev.bullets.map((b) => b.trim()));
    const currSet = new Set(curr.bullets.map((b) => b.trim()));
    const addedBullets = curr.bullets.filter((b) => !prevSet.has(b.trim()));
    const removedBullets = prev.bullets.filter((b) => !currSet.has(b.trim()));
    const locationChanged = (prev.location ?? null) !== (curr.location ?? null);
    experience.push({
      key,
      status: addedBullets.length > 0 || removedBullets.length > 0 || locationChanged ? "modified" : "unchanged",
      title: curr.title,
      organization: curr.organization ?? null,
      period: curr.period ?? null,
      location: curr.location ?? null,
      addedBullets,
      removedBullets,
    });
  }

  for (const prev of baseline.experience) {
    const key = expKey(prev);
    if (!seenKeys.has(key)) {
      experience.push({
        key,
        status: "removed",
        title: prev.title,
        organization: prev.organization ?? null,
        period: prev.period ?? null,
        location: prev.location ?? null,
        addedBullets: [],
        removedBullets: [...prev.bullets],
      });
    }
  }

  const baseEdu = new Set(baseline.education.map(formatEdu));
  const currEdu = new Set(current.education.map(formatEdu));
  const eduAdded = current.education.map(formatEdu).filter((e) => !baseEdu.has(e));
  const eduRemoved = baseline.education.map(formatEdu).filter((e) => !currEdu.has(e));

  const baseLang = new Set(baseline.languages.map(formatLang));
  const currLang = new Set(current.languages.map(formatLang));
  const langAdded = current.languages.map(formatLang).filter((l) => !baseLang.has(l));
  const langRemoved = baseline.languages.map(formatLang).filter((l) => !currLang.has(l));

  const hasChanges =
    headline.status !== "unchanged" ||
    summary.status !== "unchanged" ||
    addedSkills.length > 0 ||
    removedSkills.length > 0 ||
    experience.some((e) => e.status !== "unchanged") ||
    eduAdded.length > 0 ||
    eduRemoved.length > 0 ||
    langAdded.length > 0 ||
    langRemoved.length > 0;

  return {
    headline,
    summary,
    skills: { added: addedSkills, removed: removedSkills },
    experience,
    education: { added: eduAdded, removed: eduRemoved },
    languages: { added: langAdded, removed: langRemoved },
    hasChanges,
  };
}

/** Converts structured cover-letter blocks into readable plain text for Copy letter. */
export function coverLetterToPlainText(content: CoverLetterContent): string {
  const parts: string[] = [];
  if (content.dateText) parts.push(content.dateText);
  if (content.recipientLines.length > 0) parts.push(content.recipientLines.join("\n"));
  if (content.subject) parts.push(content.subject);

  for (const block of content.blocks) {
    if (block.type === "paragraph") {
      const text = block.runs.map((r) => r.text).join("");
      if (text.trim()) parts.push(text);
    } else if (block.type === "bullet_list") {
      const lines = block.items
        .map((runs) => runs.map((r) => r.text).join("").trim())
        .filter(Boolean)
        .map((line) => `• ${line}`);
      if (lines.length > 0) parts.push(lines.join("\n"));
    } else if (block.type === "numbered_list") {
      const lines = block.items
        .map((runs) => runs.map((r) => r.text).join("").trim())
        .filter(Boolean)
        .map((line, idx) => `${idx + 1}. ${line}`);
      if (lines.length > 0) parts.push(lines.join("\n"));
    }
  }
  return parts.join("\n\n");
}

/** Extracts plain wording only (ignoring formatting/layout) to decide if an AI consistency check is needed. */
export function extractWordingFingerprint(docType: "cv" | "cover_letter", content: CvContent | CoverLetterContent): string {
  if (docType === "cv") {
    const cv = content as CvContent;
    return JSON.stringify({
      headline: cv.headline ?? "",
      summary: cv.summary ?? "",
      experience: cv.experience.map((e) => ({
        title: e.title,
        organization: e.organization ?? "",
        period: e.period ?? "",
        location: e.location ?? "",
        bullets: e.bullets,
      })),
      skills: cv.skills,
      education: cv.education.map((e) => ({
        degree: e.degree,
        institution: e.institution ?? "",
        period: e.period ?? "",
        details: e.details ?? "",
      })),
      languages: cv.languages.map((l) => ({
        language: l.language,
        proficiency: l.proficiency ?? "",
      })),
    });
  }
  const letter = content as CoverLetterContent;
  return JSON.stringify({
    dateText: letter.dateText ?? "",
    recipientLines: letter.recipientLines,
    subject: letter.subject ?? "",
    blocks: letter.blocks.map((b) =>
      b.type === "paragraph"
        ? { type: "paragraph", text: b.runs.map((r) => r.text).join("") }
        : { type: b.type, items: b.items.map((runs) => runs.map((r) => r.text).join("")) },
    ),
  });
}

export function hasWordingChanged(
  docType: "cv" | "cover_letter",
  prevContent: CvContent | CoverLetterContent,
  nextContent: CvContent | CoverLetterContent,
): boolean {
  return extractWordingFingerprint(docType, prevContent) !== extractWordingFingerprint(docType, nextContent);
}
