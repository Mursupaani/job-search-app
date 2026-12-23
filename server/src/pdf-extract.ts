import { getDocumentProxy } from "unpdf";

export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_PDF_PAGES = 30;
export const MAX_EXTRACTED_CHARS = 500_000;
export const MIN_MEANINGFUL_CHARS = 40;
export const EXTRACTION_TIMEOUT_MS = 15_000;

export type PdfExtractErrorCode =
  | "PDF_EMPTY"
  | "PDF_TOO_LARGE"
  | "PDF_INVALID"
  | "PDF_TOO_MANY_PAGES"
  | "PDF_TEXT_TOO_LARGE"
  | "PDF_SCANNED_OR_EMPTY"
  | "PDF_TIMEOUT"
  | "PDF_EXTRACTION_FAILED";

export type PdfExtractErrorStatus = 400 | 413 | 422 | 504;

export interface PdfExtractResult {
  text: string;
  pageCount: number;
}

export class PdfExtractError extends Error {
  readonly code: PdfExtractErrorCode;
  readonly status: PdfExtractErrorStatus;
  readonly fallback?: "paste_cv_text";

  constructor(
    code: PdfExtractErrorCode,
    status: PdfExtractErrorStatus,
    message: string,
    fallback?: "paste_cv_text",
  ) {
    super(message);
    this.name = "PdfExtractError";
    this.code = code;
    this.status = status;
    this.fallback = fallback;
  }
}

interface PositionedItem {
  str: string;
  x0: number;
  x1: number;
  y: number;
  fontSize: number;
}

const ligatureReplacements: ReadonlyArray<[RegExp, string]> = [
  [/\uFB00/g, "ff"],
  [/\uFB01/g, "fi"],
  [/\uFB02/g, "fl"],
  [/\uFB03/g, "ffi"],
  [/\uFB04/g, "ffl"],
  [/\uFB05/g, "st"],
  [/\uFB06/g, "st"],
  [/\u00AD/g, ""], // soft hyphen
  [/\u00A0/g, " "], // non-breaking space
];

/** Normalizes Unicode to NFC, expands common ligatures, and cleans line whitespace. */
export function normalizeExtractedText(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n");
  for (const [pattern, replacement] of ligatureReplacements) {
    text = text.replace(pattern, replacement);
  }
  text = text.normalize("NFC");
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Validates PDF size, magic header (%PDF-1.x / %PDF-2.x), and trailing %%EOF marker. */
export function validatePdfBytes(buffer: Buffer): void {
  if (buffer.length === 0) {
    throw new PdfExtractError("PDF_EMPTY", 400, "Uploaded PDF file is empty.");
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw new PdfExtractError(
      "PDF_TOO_LARGE",
      413,
      `Uploaded PDF exceeds the ${MAX_PDF_BYTES / (1024 * 1024)} MB limit.`,
    );
  }

  const head = buffer.subarray(0, Math.min(1024, buffer.length)).toString("latin1");
  if (!/%PDF-[12]\.\d/.test(head)) {
    throw new PdfExtractError(
      "PDF_INVALID",
      422,
      "File does not appear to be a valid PDF document. You can use Paste CV text instead.",
      "paste_cv_text",
    );
  }

  const tailStart = Math.max(0, buffer.length - 2048);
  const tail = buffer.subarray(tailStart).toString("latin1");
  if (!tail.includes("%%EOF")) {
    throw new PdfExtractError(
      "PDF_INVALID",
      422,
      "PDF file appears truncated or malformed. You can use Paste CV text instead.",
      "paste_cv_text",
    );
  }
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 10;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function groupItemsIntoLines(items: PositionedItem[], yTolerance: number): string[] {
  if (items.length === 0) {
    return [];
  }
  const byYDesc = [...items].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const lineGroups: Array<{ y: number; items: PositionedItem[] }> = [];

  for (const item of byYDesc) {
    const last = lineGroups[lineGroups.length - 1];
    if (last && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
      last.y = (last.y * (last.items.length - 1) + item.y) / last.items.length;
    } else {
      lineGroups.push({ y: item.y, items: [item] });
    }
  }

  const lines: string[] = [];
  for (const group of lineGroups) {
    const ordered = group.items.sort((a, b) => a.x0 - b.x0);
    let line = "";
    let prevEnd: number | null = null;
    for (const part of ordered) {
      const piece = part.str.trim();
      if (piece === "") {
        continue;
      }
      if (line.length > 0 && prevEnd !== null) {
        const gap = part.x0 - prevEnd;
        line += gap > part.fontSize * 0.15 ? " " : "";
      }
      line += piece;
      prevEnd = part.x1;
    }
    const cleaned = line.replace(/[ \t]+/g, " ").trim();
    if (cleaned !== "") {
      lines.push(cleaned);
    }
  }
  return lines;
}

function countDistinctLines(items: PositionedItem[], yTolerance: number): number {
  if (items.length === 0) {
    return 0;
  }
  const ys = items.map((item) => item.y).sort((a, b) => b - a);
  let count = 1;
  let lastY = ys[0];
  for (let i = 1; i < ys.length; i++) {
    if (Math.abs(lastY - ys[i]) > yTolerance) {
      count += 1;
      lastY = ys[i];
    }
  }
  return count;
}

/**
 * Finds the best vertical empty gutter dividing a block into left and right columns.
 * Avoids splitting right-aligned date columns off headings by preferring wide gutters
 * with multiple lines on both sides.
 */
function findVerticalSplit(
  items: PositionedItem[],
  medianFontSize: number,
  yTolerance: number,
): number | null {
  if (items.length < 4) {
    return null;
  }
  const intervals = items
    .map((item) => ({ x0: item.x0, x1: item.x1 }))
    .sort((a, b) => a.x0 - b.x0);

  const minGutterWidth = Math.max(16, medianFontSize * 1.6);
  let currentMaxX = intervals[0].x1;
  let bestSplitX: number | null = null;
  let bestScore = 0;

  for (let i = 1; i < intervals.length; i++) {
    const next = intervals[i];
    if (next.x0 > currentMaxX) {
      const gapWidth = next.x0 - currentMaxX;
      if (gapWidth >= minGutterWidth) {
        const splitX = (currentMaxX + next.x0) / 2;
        const left = items.filter((item) => item.x1 <= splitX);
        const right = items.filter((item) => item.x0 >= splitX);
        const leftLines = countDistinctLines(left, yTolerance);
        const rightLines = countDistinctLines(right, yTolerance);
        const minBalancedLines = Math.max(2, Math.ceil(Math.max(leftLines, rightLines) * 0.4));
        if (leftLines >= minBalancedLines && rightLines >= minBalancedLines) {
          const score = gapWidth * Math.min(leftLines, rightLines);
          if (score > bestScore) {
            bestScore = score;
            bestSplitX = splitX;
          }
        }
      }
      currentMaxX = next.x1;
    } else if (next.x1 > currentMaxX) {
      currentMaxX = next.x1;
    }
  }

  return bestSplitX;
}

/** Splits vertically separated bands (e.g., full-width header above a two-column body). */
function splitHorizontalBands(
  items: PositionedItem[],
  medianFontSize: number,
): PositionedItem[][] {
  if (items.length <= 1) {
    return items.length === 0 ? [] : [items];
  }
  const sorted = [...items].sort((a, b) => b.y - a.y);
  const bandGap = Math.max(medianFontSize * 3.5, 36);
  const bands: PositionedItem[][] = [[sorted[0]]];
  let prevY = sorted[0].y;

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (prevY - item.y > bandGap) {
      bands.push([item]);
    } else {
      bands[bands.length - 1].push(item);
    }
    prevY = item.y;
  }
  return bands;
}

function reconstructBlockLines(
  items: PositionedItem[],
  medianFontSize: number,
  yTolerance: number,
  depth = 0,
): string[] {
  if (items.length === 0) {
    return [];
  }
  if (depth >= 4) {
    return groupItemsIntoLines(items, yTolerance);
  }

  // Try splitting left/right columns along a continuous vertical gutter first
  // so section spacing inside columns does not prematurely interleave columns.
  const splitX = findVerticalSplit(items, medianFontSize, yTolerance);
  if (splitX !== null) {
    const left = items.filter((item) => item.x1 <= splitX);
    const right = items.filter((item) => item.x0 >= splitX);
    if (left.length > 0 && right.length > 0) {
      return [
        ...reconstructBlockLines(left, medianFontSize, yTolerance, depth + 1),
        ...reconstructBlockLines(right, medianFontSize, yTolerance, depth + 1),
      ];
    }
  }

  // Otherwise split vertically separated horizontal bands (e.g., full-width header above columns).
  const bands = splitHorizontalBands(items, medianFontSize);
  if (bands.length > 1) {
    const lines: string[] = [];
    for (const band of bands) {
      lines.push(...reconstructBlockLines(band, medianFontSize, yTolerance, depth + 1));
    }
    return lines;
  }

  return groupItemsIntoLines(items, yTolerance);
}

/** Extracts layout-aware reading-order text from validated PDF bytes. */
export async function extractPdfText(buffer: Buffer): Promise<PdfExtractResult> {
  validatePdfBytes(buffer);

  // Copy into a standalone Uint8Array because PDF.js may transfer/detach the buffer.
  const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    const docOptions = {
      enableScripting: false,
      useSystemFonts: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0,
    } as Parameters<typeof getDocumentProxy>[1] & { enableScripting: boolean };
    pdf = await getDocumentProxy(data, docOptions);

    const pageCount = pdf.numPages;
    if (pageCount < 1) {
      throw new PdfExtractError(
        "PDF_INVALID",
        422,
        "PDF document contains no pages. You can use Paste CV text instead.",
        "paste_cv_text",
      );
    }
    if (pageCount > MAX_PDF_PAGES) {
      throw new PdfExtractError(
        "PDF_TOO_MANY_PAGES",
        422,
        `PDF exceeds the ${MAX_PDF_PAGES}-page limit. You can use Paste CV text instead.`,
        "paste_cv_text",
      );
    }

    const pageTexts: string[] = [];
    let totalChars = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const positioned: PositionedItem[] = [];

      for (const rawItem of content.items) {
        if (!("str" in rawItem) || !("transform" in rawItem)) {
          continue;
        }
        const str = rawItem.str;
        if (str.trim() === "") {
          continue;
        }
        const transform = rawItem.transform;
        const x0 = Number(transform[4] ?? 0);
        const y = Number(transform[5] ?? 0);
        const scaleX = Math.hypot(Number(transform[0] ?? 0), Number(transform[1] ?? 0));
        const scaleY = Math.hypot(Number(transform[2] ?? 0), Number(transform[3] ?? 0));
        const fontSize = Math.max(scaleY || scaleX || 10, 1);
        const rawWidth = typeof rawItem.width === "number" && rawItem.width > 0
          ? rawItem.width
          : str.length * fontSize * 0.5;
        positioned.push({
          str,
          x0,
          x1: x0 + rawWidth,
          y,
          fontSize,
        });
      }

      const medFont = median(positioned.map((item) => item.fontSize));
      const yTolerance = Math.max(3, medFont * 0.45);
      const lines = reconstructBlockLines(positioned, medFont, yTolerance);
      const pageText = normalizeExtractedText(lines.join("\n"));

      totalChars += pageText.length;
      if (totalChars > MAX_EXTRACTED_CHARS) {
        throw new PdfExtractError(
          "PDF_TEXT_TOO_LARGE",
          422,
          "Extracted PDF text exceeds the maximum allowed size. You can use Paste CV text instead.",
          "paste_cv_text",
        );
      }

      if (pageText !== "") {
        pageTexts.push(pageText);
      }
      page.cleanup();
    }

    const fullText = normalizeExtractedText(pageTexts.join("\n\n"));
    const meaningfulChars = (fullText.match(/[\p{L}\p{N}]/gu) ?? []).length;
    if (meaningfulChars < MIN_MEANINGFUL_CHARS) {
      throw new PdfExtractError(
        "PDF_SCANNED_OR_EMPTY",
        422,
        "This PDF appears to be scanned or contains little selectable text. Please use the Paste CV text option instead.",
        "paste_cv_text",
      );
    }

    return { text: fullText, pageCount };
  } catch (error) {
    if (error instanceof PdfExtractError) {
      throw error;
    }
    throw new PdfExtractError(
      "PDF_EXTRACTION_FAILED",
      422,
      "Could not read text from this PDF file. Please use the Paste CV text option instead.",
      "paste_cv_text",
    );
  } finally {
    if (pdf) {
      const destroyable = pdf as { destroy?: () => Promise<void>; cleanup?: () => Promise<void> };
      if (typeof destroyable.destroy === "function") {
        await destroyable.destroy().catch(() => undefined);
      } else if (typeof destroyable.cleanup === "function") {
        await destroyable.cleanup().catch(() => undefined);
      }
    }
  }
}
