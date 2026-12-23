export type DocumentLanguage = "en" | "fi";

export type TypstFontFamilyKey = "sans" | "serif" | "mono" | "dejavu-sans" | "dejavu-serif";

export type TypstParagraphAlign = "left" | "center" | "right" | "justify";

export const ALLOWED_FONT_FAMILIES: Readonly<Record<TypstFontFamilyKey, string>> = Object.freeze({
  sans: "Liberation Sans",
  serif: "Liberation Serif",
  mono: "Liberation Mono",
  "dejavu-sans": "DejaVu Sans",
  "dejavu-serif": "DejaVu Serif",
});

export interface DocumentLink {
  label: string;
  url: string;
}

export interface CvExperienceItem {
  title: string;
  organization?: string | null;
  period?: string | null;
  location?: string | null;
  bullets: readonly string[];
}

export interface CvEducationItem {
  degree: string;
  institution?: string | null;
  period?: string | null;
  details?: string | null;
}

export interface CvLanguageItem {
  language: string;
  proficiency?: string | null;
}

export interface CvDocumentData {
  language: DocumentLanguage;
  fullName: string;
  headline?: string | null;
  location?: string | null;
  email?: string | null;
  phone?: string | null;
  links?: readonly DocumentLink[];
  /** Validated photo filename inside the per-render sandbox root (`photo.png` or `photo.jpg`). */
  photoFilename?: string | null;
  summary?: string | null;
  experience: readonly CvExperienceItem[];
  skills: readonly string[];
  education: readonly CvEducationItem[];
  languages: readonly CvLanguageItem[];
  fontFamily?: TypstFontFamilyKey;
  fontSizePt?: number;
  accentColorHex?: string;
}

export interface CoverLetterTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: TypstFontFamilyKey;
  fontSizePt?: number;
  colorHex?: string;
  linkUrl?: string | null;
}

export interface CoverLetterParagraphBlock {
  type: "paragraph";
  align?: TypstParagraphAlign;
  indentLevel?: number;
  spaceAfterPt?: number;
  runs: readonly CoverLetterTextRun[];
}

export interface CoverLetterListBlock {
  type: "bullet_list" | "numbered_list";
  items: readonly (readonly CoverLetterTextRun[])[];
  spaceAfterPt?: number;
}

export type CoverLetterBlock = CoverLetterParagraphBlock | CoverLetterListBlock;

export interface CoverLetterDocumentData {
  language: DocumentLanguage;
  senderName: string;
  senderLocation?: string | null;
  senderEmail?: string | null;
  senderPhone?: string | null;
  senderLinks?: readonly DocumentLink[];
  dateText?: string | null;
  recipientLines?: readonly string[];
  subject?: string | null;
  blocks: readonly CoverLetterBlock[];
  fontFamily?: TypstFontFamilyKey;
  fontSizePt?: number;
  accentColorHex?: string;
}

const allowedAlignments = new Set<TypstParagraphAlign>(["left", "center", "right", "justify"]);
const hexColorPattern = /^#[0-9a-fA-F]{6}$/;
const photoFilenamePattern = /^photo\.(png|jpg)$/;
const maxLinkUrlLength = 2048;

/**
 * Strips NUL and ASCII control characters (preserving `\n` and `\t`) and wraps
 * the value as a quoted Typst string literal so untrusted wording is never
 * parsed as Typst markup or code (`#`, `$`, `@`, `<`, `>`, `*`, `_`, etc.).
 */
export function escapeTypstString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x5c) {
      out += "\\\\";
    } else if (code === 0x22) {
      out += '\\"';
    } else if (code === 0x0a) {
      out += "\\n";
    } else if (code === 0x0d) {
      if (value.charCodeAt(i + 1) === 0x0a) {
        continue;
      }
      out += "\\n";
    } else if (code === 0x09) {
      out += "\\t";
    } else if (code < 0x20 || code === 0x7f) {
      // Drop disallowed control characters.
    } else {
      out += value[i];
    }
  }
  out += '"';
  return out;
}

/** Emits a Typst string literal as content in markup mode (`#"..."`). */
function literal(value: string): string {
  return `#${escapeTypstString(value)}`;
}

/**
 * Allows only `https:`, `http:`, and `mailto:` destinations without control
 * characters. Returns `null` when a link must be disarmed as plain text.
 */
export function sanitizeTypstLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > maxLinkUrlLength) {
    return null;
  }
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol === "https:" || parsed.protocol === "http:") {
    return parsed.hostname ? parsed.toString() : null;
  }
  if (parsed.protocol === "mailto:") {
    const address = parsed.pathname.trim();
    return address.includes("@") && !address.startsWith("@") && !address.endsWith("@")
      ? `mailto:${address}`
      : null;
  }
  return null;
}

export function resolveTypstFontFamily(key: TypstFontFamilyKey | undefined): string {
  if (key === undefined) {
    return ALLOWED_FONT_FAMILIES.sans;
  }
  if (!Object.hasOwn(ALLOWED_FONT_FAMILIES, key)) {
    throw new Error(`Unsupported font family: ${String(key)}`);
  }
  return ALLOWED_FONT_FAMILIES[key];
}

export function validateTypstColorHex(hex: string | undefined, fallback: string): string {
  if (hex === undefined) {
    return fallback;
  }
  if (!hexColorPattern.test(hex)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return hex.toLowerCase();
}

export function validateTypstFontSizePt(sizePt: number | undefined, fallback: number): number {
  if (sizePt === undefined) {
    return fallback;
  }
  if (!Number.isFinite(sizePt) || sizePt < 8 || sizePt > 24) {
    throw new Error(`Font size must be between 8 and 24 pt: ${String(sizePt)}`);
  }
  return Number(sizePt.toFixed(2));
}

function validateAlign(align: TypstParagraphAlign | undefined): TypstParagraphAlign {
  if (align === undefined) {
    return "left";
  }
  if (!allowedAlignments.has(align)) {
    throw new Error(`Unsupported paragraph alignment: ${String(align)}`);
  }
  return align;
}

function validateIndentLevel(level: number | undefined): number {
  if (level === undefined) {
    return 0;
  }
  if (!Number.isFinite(level) || level < 0 || level > 4) {
    throw new Error(`Indent level must be between 0 and 4: ${String(level)}`);
  }
  return Number(level.toFixed(2));
}

function validateSpaceAfterPt(spacePt: number | undefined, fallback: number): number {
  if (spacePt === undefined) {
    return fallback;
  }
  if (!Number.isFinite(spacePt) || spacePt < 0 || spacePt > 24) {
    throw new Error(`Paragraph spacing must be between 0 and 24 pt: ${String(spacePt)}`);
  }
  return Number(spacePt.toFixed(2));
}

function validatePhotoFilename(filename: string | null | undefined): string | null {
  if (filename === undefined || filename === null || filename === "") {
    return null;
  }
  if (!photoFilenamePattern.test(filename)) {
    throw new Error(`Invalid CV photo filename: ${filename}`);
  }
  return filename;
}

function renderLinkContent(link: DocumentLink): string {
  const safeUrl = sanitizeTypstLinkUrl(link.url);
  const labelText = link.label.trim() || link.url.trim();
  if (!safeUrl) {
    return literal(labelText);
  }
  return `#link(${escapeTypstString(safeUrl)})[${literal(labelText)}]`;
}

function renderTextRun(run: CoverLetterTextRun): string {
  if (run.text.length === 0) {
    return "";
  }
  let inner = literal(run.text);
  const textProps: string[] = [];
  if (run.fontFamily !== undefined) {
    textProps.push(`font: ${escapeTypstString(resolveTypstFontFamily(run.fontFamily))}`);
  }
  if (run.fontSizePt !== undefined) {
    textProps.push(`size: ${validateTypstFontSizePt(run.fontSizePt, 10.5)}pt`);
  }
  if (run.colorHex !== undefined) {
    textProps.push(`fill: rgb(${escapeTypstString(validateTypstColorHex(run.colorHex, "#1f2933"))})`);
  }
  if (run.italic) {
    inner = `#emph[${inner}]`;
  }
  if (run.bold) {
    inner = `#strong[${inner}]`;
  }
  if (textProps.length > 0) {
    inner = `#text(${textProps.join(", ")})[${inner}]`;
  }
  if (run.linkUrl) {
    const safeUrl = sanitizeTypstLinkUrl(run.linkUrl);
    if (safeUrl) {
      inner = `#link(${escapeTypstString(safeUrl)})[${inner}]`;
    }
  }
  return inner;
}

function renderContactLine(
  location: string | null | undefined,
  email: string | null | undefined,
  phone: string | null | undefined,
  links: readonly DocumentLink[] | undefined,
): string {
  const parts: string[] = [];
  if (location?.trim()) {
    parts.push(literal(location.trim()));
  }
  if (email?.trim()) {
    const safeMailto = sanitizeTypstLinkUrl(`mailto:${email.trim()}`);
    parts.push(
      safeMailto
        ? `#link(${escapeTypstString(safeMailto)})[${literal(email.trim())}]`
        : literal(email.trim()),
    );
  }
  if (phone?.trim()) {
    parts.push(literal(phone.trim()));
  }
  if (links) {
    for (const link of links) {
      if (link.label.trim() || link.url.trim()) {
        parts.push(renderLinkContent(link));
      }
    }
  }
  return parts.join(' #h(6pt) #text(fill: rgb("#9aa5b1"))["·"] #h(6pt) ');
}

function cvHeadings(language: DocumentLanguage) {
  if (language === "fi") {
    return {
      summary: "Profiili",
      experience: "Työkokemus",
      skills: "Osaaminen",
      education: "Koulutus",
      languages: "Kielet",
    };
  }
  return {
    summary: "Summary",
    experience: "Experience",
    skills: "Skills",
    education: "Education",
    languages: "Languages",
  };
}

/** Builds a standalone A4 Typst CV document from app-controlled template code and escaped user fields. */
export function buildCvTypstSource(data: CvDocumentData): string {
  const fontFamily = resolveTypstFontFamily(data.fontFamily);
  const fontSizePt = validateTypstFontSizePt(data.fontSizePt, 10);
  const accentHex = validateTypstColorHex(data.accentColorHex, "#1f4e79");
  const photoFilename = validatePhotoFilename(data.photoFilename);
  const headings = cvHeadings(data.language);
  const contactLine = renderContactLine(data.location, data.email, data.phone, data.links);

  const lines: string[] = [
    `#set document(title: ${escapeTypstString(data.fullName.trim() || "CV")})`,
    `#set page(paper: "a4", margin: (top: 16mm, bottom: 16mm, left: 16mm, right: 16mm))`,
    `#set text(font: (${escapeTypstString(fontFamily)}, "DejaVu Sans"), size: ${fontSizePt}pt, fill: rgb("#1f2933"), lang: ${escapeTypstString(data.language)})`,
    `#set par(leading: 0.58em, spacing: 0.7em)`,
    `#let accent = rgb(${escapeTypstString(accentHex)})`,
    `#let section-heading(label) = block(above: 12pt, below: 5pt, width: 100%)[`,
    `  #text(weight: "bold", size: 10.5pt, fill: accent)[#upper(label)]`,
    `  #v(-3pt)`,
    `  #line(length: 100%, stroke: 0.6pt + accent)`,
    `]`,
    "",
  ];

  const headerTextLines: string[] = [
    `#text(weight: "bold", size: 19pt, fill: rgb("#102a43"))[${literal(data.fullName.trim() || "Candidate")}]`,
  ];
  if (data.headline?.trim()) {
    headerTextLines.push(
      `#v(2pt)`,
      `#text(size: 11pt, fill: accent)[${literal(data.headline.trim())}]`,
    );
  }
  if (contactLine) {
    headerTextLines.push(
      `#v(4pt)`,
      `#text(size: 8.8pt, fill: rgb("#486581"))[${contactLine}]`,
    );
  }

  if (photoFilename) {
    lines.push(
      `#grid(columns: (1fr, 24mm), gutter: 8mm, align: top,`,
      `  [${headerTextLines.join("\n  ")}],`,
      `  [#image(${escapeTypstString(photoFilename)}, width: 24mm, height: 28mm, fit: "cover")],`,
      `)`,
    );
  } else {
    lines.push(...headerTextLines);
  }
  lines.push("");

  if (data.summary?.trim()) {
    lines.push(
      `#section-heading(${escapeTypstString(headings.summary)})`,
      `#par[${literal(data.summary.trim())}]`,
      "",
    );
  }

  if (data.experience.length > 0) {
    lines.push(`#section-heading(${escapeTypstString(headings.experience)})`);
    for (const item of data.experience) {
      const rightMeta = [item.period?.trim(), item.location?.trim()].filter(Boolean).join(" · ");
      const leftTitle = item.organization?.trim()
        ? `#strong[${literal(item.title.trim())}] #text(fill: rgb("#486581"))[ — ${literal(item.organization.trim())}]`
        : `#strong[${literal(item.title.trim())}]`;
      lines.push(
        `#block(breakable: false, above: 6pt, below: 4pt)[`,
        `  #grid(columns: (1fr, auto), gutter: 8pt, [${leftTitle}], [#text(size: 8.8pt, fill: rgb("#627d98"))[${literal(rightMeta)}]])`,
      );
      if (item.bullets.length > 0) {
        const bulletItems = item.bullets
          .map((bullet) => bullet.trim())
          .filter(Boolean)
          .map((bullet) => `    [${literal(bullet)}]`);
        if (bulletItems.length > 0) {
          lines.push(
            `  #v(2pt)`,
            `  #list(tight: true, spacing: 3pt,`,
            bulletItems.join(",\n"),
            `  )`,
          );
        }
      }
      lines.push(`]`);
    }
    lines.push("");
  }

  const cleanSkills = data.skills.map((skill) => skill.trim()).filter(Boolean);
  if (cleanSkills.length > 0) {
    lines.push(
      `#section-heading(${escapeTypstString(headings.skills)})`,
      `#par[${literal(cleanSkills.join(" · "))}]`,
      "",
    );
  }

  if (data.education.length > 0) {
    lines.push(`#section-heading(${escapeTypstString(headings.education)})`);
    for (const item of data.education) {
      const leftTitle = item.institution?.trim()
        ? `#strong[${literal(item.degree.trim())}] #text(fill: rgb("#486581"))[ — ${literal(item.institution.trim())}]`
        : `#strong[${literal(item.degree.trim())}]`;
      lines.push(
        `#block(breakable: false, above: 4pt, below: 3pt)[`,
        `  #grid(columns: (1fr, auto), gutter: 8pt, [${leftTitle}], [#text(size: 8.8pt, fill: rgb("#627d98"))[${literal(item.period?.trim() ?? "")}]])`,
      );
      if (item.details?.trim()) {
        lines.push(`  #text(size: 9.2pt, fill: rgb("#486581"))[${literal(item.details.trim())}]`);
      }
      lines.push(`]`);
    }
    lines.push("");
  }

  if (data.languages.length > 0) {
    const langParts = data.languages
      .filter((item) => item.language.trim())
      .map((item) =>
        item.proficiency?.trim()
          ? `${item.language.trim()} (${item.proficiency.trim()})`
          : item.language.trim(),
      );
    if (langParts.length > 0) {
      lines.push(
        `#section-heading(${escapeTypstString(headings.languages)})`,
        `#par[${literal(langParts.join(" · "))}]`,
        "",
      );
    }
  }

  return lines.join("\n");
}

/** Builds a standalone A4 Typst cover letter document (no photo; literal-escaped wording and allowlisted links). */
export function buildCoverLetterTypstSource(data: CoverLetterDocumentData): string {
  const fontFamily = resolveTypstFontFamily(data.fontFamily);
  const fontSizePt = validateTypstFontSizePt(data.fontSizePt, 10.5);
  const accentHex = validateTypstColorHex(data.accentColorHex, "#1f4e79");
  const contactLine = renderContactLine(
    data.senderLocation,
    data.senderEmail,
    data.senderPhone,
    data.senderLinks,
  );

  const lines: string[] = [
    `#set document(title: ${escapeTypstString(data.subject?.trim() || "Cover Letter")})`,
    `#set page(paper: "a4", margin: (top: 20mm, bottom: 20mm, left: 22mm, right: 22mm))`,
    `#set text(font: (${escapeTypstString(fontFamily)}, "DejaVu Sans"), size: ${fontSizePt}pt, fill: rgb("#1f2933"), lang: ${escapeTypstString(data.language)})`,
    `#set par(leading: 0.65em, spacing: 0.85em)`,
    `#let accent = rgb(${escapeTypstString(accentHex)})`,
    `#text(weight: "bold", size: 15pt, fill: rgb("#102a43"))[${literal(data.senderName.trim() || "Candidate")}]`,
  ];

  if (contactLine) {
    lines.push(
      `#v(2pt)`,
      `#text(size: 8.8pt, fill: rgb("#486581"))[${contactLine}]`,
    );
  }
  lines.push(
    `#v(6pt)`,
    `#line(length: 100%, stroke: 0.8pt + accent)`,
    `#v(10pt)`,
  );

  if (data.dateText?.trim()) {
    lines.push(
      `#align(right)[#text(size: 9.5pt, fill: rgb("#486581"))[${literal(data.dateText.trim())}]]`,
      `#v(4pt)`,
    );
  }

  if (data.recipientLines && data.recipientLines.length > 0) {
    const cleanLines = data.recipientLines.map((line) => line.trim()).filter(Boolean);
    if (cleanLines.length > 0) {
      lines.push(
        `#block(below: 10pt)[${cleanLines.map((line) => literal(line)).join(" #linebreak() ")}]`,
      );
    }
  }

  if (data.subject?.trim()) {
    lines.push(
      `#block(above: 4pt, below: 10pt)[#strong[${literal(data.subject.trim())}]]`,
    );
  }

  for (const block of data.blocks) {
    if (block.type === "paragraph") {
      const align = validateAlign(block.align);
      const indent = validateIndentLevel(block.indentLevel);
      const spaceAfter = validateSpaceAfterPt(block.spaceAfterPt, 8);
      const content = block.runs.map(renderTextRun).join("");
      const body = `#par(justify: ${align === "justify" ? "true" : "false"})[${content}]`;
      const aligned = align === "left" || align === "justify" ? body : `#align(${align})[${body}]`;
      const indented =
        indent > 0 ? `#pad(left: ${Number((indent * 14).toFixed(2))}pt)[${aligned}]` : aligned;
      lines.push(`#block(below: ${spaceAfter}pt)[${indented}]`);
    } else if (block.type === "bullet_list" || block.type === "numbered_list") {
      const spaceAfter = validateSpaceAfterPt(block.spaceAfterPt, 8);
      const listFn = block.type === "bullet_list" ? "list" : "enum";
      const items = block.items
        .map((runs) => `  [${runs.map(renderTextRun).join("")}]`)
        .filter((item) => item !== "  []");
      if (items.length > 0) {
        lines.push(
          `#block(below: ${spaceAfter}pt)[`,
          `#${listFn}(tight: true, spacing: 4pt,`,
          items.join(",\n"),
          `)`,
          `]`,
        );
      }
    }
  }

  return `${lines.join("\n")}\n`;
}
