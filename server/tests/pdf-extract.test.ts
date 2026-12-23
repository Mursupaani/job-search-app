import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractPdfText,
  MAX_PDF_BYTES,
  normalizeExtractedText,
  PdfExtractError,
  validatePdfBytes,
} from "../src/pdf-extract.ts";
import {
  buildMultiPagePdf,
  buildNonPdfBytes,
  buildScannedEmptyPdf,
  buildTwoColumnFinnishCvPdf,
} from "./pdf-fixtures.ts";

test("validatePdfBytes rejects empty, oversized, non-PDF, and truncated files", () => {
  assert.throws(
    () => validatePdfBytes(Buffer.alloc(0)),
    (err: unknown) => err instanceof PdfExtractError && err.code === "PDF_EMPTY" && err.status === 400,
  );

  assert.throws(
    () => validatePdfBytes(Buffer.alloc(MAX_PDF_BYTES + 1, 0x25)),
    (err: unknown) => err instanceof PdfExtractError && err.code === "PDF_TOO_LARGE" && err.status === 413,
  );

  assert.throws(
    () => validatePdfBytes(buildNonPdfBytes()),
    (err: unknown) => err instanceof PdfExtractError && err.code === "PDF_INVALID" && err.status === 422,
  );

  assert.throws(
    () => validatePdfBytes(Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "latin1")),
    (err: unknown) => err instanceof PdfExtractError && err.code === "PDF_INVALID" && err.status === 422,
  );

  // Valid PDF passes.
  assert.doesNotThrow(() => validatePdfBytes(buildTwoColumnFinnishCvPdf()));
});

test("normalizeExtractedText applies NFC normalization and expands common ligatures", () => {
  // Decomposed ä, ö, å + fi/fl ligatures + soft hyphen
  const raw = "Ka\u0308ytto\u0308liittyma\u0308 A\u030alands \uFB01le \uFB02ow pro\u00ADfile\r\n  two   spaces  ";
  const normalized = normalizeExtractedText(raw);
  assert.equal(normalized, "Käyttöliittymä Ålands file flow profile\ntwo spaces");
  assert.equal(normalized, normalized.normalize("NFC"));
});

test("extractPdfText preserves two-column reading order, right-aligned dates, and Finnish characters", async () => {
  const pdf = buildTwoColumnFinnishCvPdf();
  const result = await extractPdfText(pdf);

  assert.equal(result.pageCount, 1);
  assert.equal(result.text, result.text.normalize("NFC"));

  // Header appears before both columns.
  const headerIdx = result.text.indexOf("Aino Esimerkki");
  const taidotIdx = result.text.indexOf("Taidot");
  const typescriptIdx = result.text.indexOf("TypeScript");
  const postgresIdx = result.text.indexOf("PostgreSQL");
  const dockerIdx = result.text.indexOf("Docker ja Linux");
  const kieletIdx = result.text.indexOf("Kielet");
  const suomiIdx = result.text.indexOf("Suomi (äidinkieli)");
  const englantiIdx = result.text.indexOf("Englanti (sujuva)");

  const tyokokemusIdx = result.text.indexOf("Työkokemus");
  const vanhempiIdx = result.text.indexOf("Vanhempi kehittäjä");
  const kallioIdx = result.text.indexOf("Kallio Ohjelmisto Oy");
  const kayttoIdx = result.text.indexOf("Käyttöliittymät ja tietokannat");
  const alandsIdx = result.text.indexOf("Ålands Teknologia Oy");
  const koulutusIdx = result.text.indexOf("Koulutus: Tietojenkäsittelytiede");

  assert.ok(headerIdx >= 0);
  // Entire left sidebar must appear top-to-bottom without interleaving with the right column.
  assert.ok(
    headerIdx < taidotIdx &&
      taidotIdx < typescriptIdx &&
      typescriptIdx < postgresIdx &&
      postgresIdx < dockerIdx &&
      dockerIdx < kieletIdx &&
      kieletIdx < suomiIdx &&
      suomiIdx < englantiIdx,
    `Expected non-interleaved left column order, got:\n${result.text}`,
  );
  assert.ok(
    englantiIdx < tyokokemusIdx &&
      tyokokemusIdx < vanhempiIdx &&
      vanhempiIdx < kallioIdx &&
      kallioIdx < kayttoIdx &&
      kayttoIdx < alandsIdx &&
      alandsIdx < koulutusIdx,
    `Expected non-interleaved right column after left column, got:\n${result.text}`,
  );

  // Right-aligned dates stay on the same line as their role title.
  const lines = result.text.split("\n");
  assert.ok(
    lines.some((line) => line.includes("Vanhempi kehittäjä") && line.includes("2022–2026")),
    `Expected right-aligned date on same line as Vanhempi kehittäjä, got:\n${result.text}`,
  );
  assert.ok(
    lines.some((line) => line.includes("Kehittäjä") && line.includes("2019–2022")),
    `Expected right-aligned date on same line as Kehittäjä, got:\n${result.text}`,
  );
});

test("extractPdfText rejects scanned/empty PDFs with Paste CV text fallback guidance", async () => {
  const pdf = buildScannedEmptyPdf();
  await assert.rejects(
    () => extractPdfText(pdf),
    (err: unknown) =>
      err instanceof PdfExtractError &&
      err.code === "PDF_SCANNED_OR_EMPTY" &&
      err.status === 422 &&
      err.fallback === "paste_cv_text" &&
      /Paste CV text/i.test(err.message),
  );
});

test("extractPdfText rejects PDFs exceeding the page limit", async () => {
  const pdf = buildMultiPagePdf(31);
  await assert.rejects(
    () => extractPdfText(pdf),
    (err: unknown) =>
      err instanceof PdfExtractError &&
      err.code === "PDF_TOO_MANY_PAGES" &&
      err.status === 422,
  );
});
