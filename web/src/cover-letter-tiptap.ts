export type DocumentLanguage = "en" | "fi";
export type TypstFontFamilyKey = "sans" | "serif" | "mono" | "dejavu-sans" | "dejavu-serif";
export type TypstParagraphAlign = "left" | "center" | "right" | "justify";

export const FONT_FAMILY_OPTIONS: ReadonlyArray<{ key: TypstFontFamilyKey; label: string }> = [
  { key: "sans", label: "Liberation Sans" },
  { key: "serif", label: "Liberation Serif" },
  { key: "mono", label: "Liberation Mono" },
  { key: "dejavu-sans", label: "DejaVu Sans" },
  { key: "dejavu-serif", label: "DejaVu Serif" },
];

export const FONT_SIZE_OPTIONS = [9, 10, 10.5, 11, 12, 14] as const;

export const TEXT_COLOR_OPTIONS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: "#1f2933", label: "Charcoal" },
  { hex: "#102a43", label: "Navy" },
  { hex: "#1f4e79", label: "Slate Blue" },
  { hex: "#0f766e", label: "Teal" },
  { hex: "#7c2d12", label: "Umber" },
  { hex: "#486581", label: "Muted Blue" },
];

export const SPACE_AFTER_OPTIONS = [4, 8, 12, 16] as const;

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
  runs: CoverLetterTextRun[];
}

export interface CoverLetterListBlock {
  type: "bullet_list" | "numbered_list";
  items: CoverLetterTextRun[][];
  spaceAfterPt?: number;
}

export type CoverLetterBlock = CoverLetterParagraphBlock | CoverLetterListBlock;

export interface CoverLetterContent {
  dateText: string | null;
  recipientLines: string[];
  subject: string | null;
  blocks: CoverLetterBlock[];
}

export interface TipTapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TipTapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  marks?: TipTapMark[];
  text?: string;
}

const allowedFonts = new Set<string>(FONT_FAMILY_OPTIONS.map((f) => f.key));
const allowedAligns = new Set<string>(["left", "center", "right", "justify"]);
const hexPattern = /^#[0-9a-fA-F]{6}$/;

/** Sanitizes link URLs to https:, http:, or mailto: (matching server/src/typst-templates.ts). */
export function sanitizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return null;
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
    const addr = parsed.pathname.trim();
    return addr.includes("@") && !addr.startsWith("@") && !addr.endsWith("@")
      ? `mailto:${addr}`
      : null;
  }
  return null;
}

function runToTipTapNode(run: CoverLetterTextRun): TipTapNode {
  const marks: TipTapMark[] = [];
  if (run.bold) marks.push({ type: "bold" });
  if (run.italic) marks.push({ type: "italic" });
  if (run.linkUrl) {
    const safe = sanitizeLinkUrl(run.linkUrl);
    if (safe) marks.push({ type: "link", attrs: { href: safe } });
  }
  const styleAttrs: Record<string, unknown> = {};
  if (run.fontFamily && allowedFonts.has(run.fontFamily)) {
    styleAttrs.fontFamily = run.fontFamily;
  }
  if (typeof run.fontSizePt === "number" && Number.isFinite(run.fontSizePt)) {
    styleAttrs.fontSizePt = run.fontSizePt;
  }
  if (run.colorHex && hexPattern.test(run.colorHex)) {
    styleAttrs.colorHex = run.colorHex.toLowerCase();
  }
  if (Object.keys(styleAttrs).length > 0) {
    marks.push({ type: "runStyle", attrs: styleAttrs });
  }
  return marks.length > 0
    ? { type: "text", text: run.text, marks }
    : { type: "text", text: run.text };
}

function tipTapNodesToRuns(nodes: TipTapNode[] | undefined): CoverLetterTextRun[] {
  if (!nodes || nodes.length === 0) return [];
  const runs: CoverLetterTextRun[] = [];
  for (const node of nodes) {
    if (node.type === "hardBreak") {
      runs.push({ text: "\n" });
      continue;
    }
    if (node.type !== "text" || typeof node.text !== "string" || node.text.length === 0) {
      continue;
    }
    const run: CoverLetterTextRun = { text: node.text };
    for (const mark of node.marks ?? []) {
      if (mark.type === "bold") run.bold = true;
      else if (mark.type === "italic") run.italic = true;
      else if (mark.type === "link" && typeof mark.attrs?.href === "string") {
        const safe = sanitizeLinkUrl(mark.attrs.href);
        if (safe) run.linkUrl = safe;
      } else if (mark.type === "runStyle" && mark.attrs) {
        if (typeof mark.attrs.fontFamily === "string" && allowedFonts.has(mark.attrs.fontFamily)) {
          run.fontFamily = mark.attrs.fontFamily as TypstFontFamilyKey;
        }
        if (typeof mark.attrs.fontSizePt === "number" && Number.isFinite(mark.attrs.fontSizePt)) {
          run.fontSizePt = mark.attrs.fontSizePt;
        }
        if (typeof mark.attrs.colorHex === "string" && hexPattern.test(mark.attrs.colorHex)) {
          run.colorHex = mark.attrs.colorHex.toLowerCase();
        }
      }
    }
    runs.push(run);
  }
  return runs;
}

/** Converts structured CoverLetterBlock[] to a TipTap ProseMirror JSON document. */
export function blocksToTipTapDoc(blocks: readonly CoverLetterBlock[]): TipTapNode {
  const content: TipTapNode[] = [];
  for (const block of blocks) {
    if (block.type === "paragraph") {
      const attrs: Record<string, unknown> = {
        align: block.align && allowedAligns.has(block.align) ? block.align : "left",
        indentLevel: typeof block.indentLevel === "number" ? block.indentLevel : 0,
        spaceAfterPt: typeof block.spaceAfterPt === "number" ? block.spaceAfterPt : 8,
      };
      const runs = block.runs.filter((r) => r.text.length > 0).map(runToTipTapNode);
      content.push(
        runs.length > 0
          ? { type: "paragraph", attrs, content: runs }
          : { type: "paragraph", attrs },
      );
    } else if (block.type === "bullet_list" || block.type === "numbered_list") {
      const listType = block.type === "bullet_list" ? "bulletList" : "orderedList";
      const listItems: TipTapNode[] = block.items.map((itemRuns) => {
        const nodes = itemRuns.filter((r) => r.text.length > 0).map(runToTipTapNode);
        return {
          type: "listItem",
          content: [nodes.length > 0 ? { type: "paragraph", content: nodes } : { type: "paragraph" }],
        };
      });
      if (listItems.length > 0) {
        content.push({ type: listType, content: listItems });
      }
    }
  }
  if (content.length === 0) {
    content.push({ type: "paragraph", attrs: { align: "left", indentLevel: 0, spaceAfterPt: 8 } });
  }
  return { type: "doc", content };
}

/** Converts a TipTap ProseMirror JSON document back into structured CoverLetterBlock[]. */
export function tipTapDocToBlocks(doc: TipTapNode): CoverLetterBlock[] {
  const blocks: CoverLetterBlock[] = [];
  for (const node of doc.content ?? []) {
    if (node.type === "paragraph") {
      const alignRaw = node.attrs?.align;
      const align: TypstParagraphAlign =
        typeof alignRaw === "string" && allowedAligns.has(alignRaw)
          ? (alignRaw as TypstParagraphAlign)
          : "left";
      const indentLevel =
        typeof node.attrs?.indentLevel === "number" && Number.isFinite(node.attrs.indentLevel)
          ? Math.min(4, Math.max(0, Math.round(node.attrs.indentLevel)))
          : 0;
      const spaceAfterPt =
        typeof node.attrs?.spaceAfterPt === "number" && Number.isFinite(node.attrs.spaceAfterPt)
          ? Math.min(24, Math.max(0, Number(node.attrs.spaceAfterPt)))
          : 8;
      blocks.push({
        type: "paragraph",
        align,
        indentLevel,
        spaceAfterPt,
        runs: tipTapNodesToRuns(node.content),
      });
    } else if (node.type === "bulletList" || node.type === "orderedList") {
      const items: CoverLetterTextRun[][] = [];
      for (const li of node.content ?? []) {
        if (li.type !== "listItem") continue;
        const firstPara = li.content?.find((c) => c.type === "paragraph");
        const runs = tipTapNodesToRuns(firstPara?.content);
        if (runs.length > 0) items.push(runs);
      }
      if (items.length > 0) {
        blocks.push({
          type: node.type === "bulletList" ? "bullet_list" : "numbered_list",
          items,
          spaceAfterPt: 8,
        });
      }
    }
  }
  return blocks;
}

/** Converts a CoverLetterContent object to readable plain text for Copy letter. */
export function coverLetterToPlainText(content: CoverLetterContent): string {
  const parts: string[] = [];
  if (content.dateText?.trim()) parts.push(content.dateText.trim());
  if (content.recipientLines.length > 0) parts.push(content.recipientLines.join("\n"));
  if (content.subject?.trim()) parts.push(content.subject.trim());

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
