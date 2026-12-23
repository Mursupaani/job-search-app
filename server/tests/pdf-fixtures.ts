/**
 * Deterministic, pure-code PDF 1.4 fixture builders for automated tests.
 * Zero binary blobs, 100% fictional data.
 */

interface PdfTextCommand {
  x: number;
  y: number;
  fontSize: number;
  text: string;
}

/** Encodes Unicode text into WinAnsi octal escapes for PDF literal strings. */
function encodeWinAnsiPdfLiteral(text: string): string {
  const map: Record<number, number> = {
    0x2013: 0x96, // en-dash –
    0x2014: 0x97, // em-dash —
    0x2018: 0x91, // ‘
    0x2019: 0x92, // ’
    0x201c: 0x93, // “
    0x201d: 0x94, // ”
    0x2022: 0x95, // •
    0x20ac: 0x80, // €
  };

  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0x3f;
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, "0")}`;
    } else if (code in map) {
      out += `\\${map[code].toString(8).padStart(3, "0")}`;
    } else {
      out += "?";
    }
  }
  return out;
}

function buildPdfFromStreams(pageStreams: string[]): Buffer {
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // 1: Catalog, 2: Pages placeholder
  const catalogId = addObject("<< /Type /Catalog /Pages 2 0 R >>");
  const pagesId = addObject(""); // filled after pages are added
  const fontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");

  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const streamBytes = Buffer.byteLength(stream, "latin1");
    const contentId = addObject(`<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] `
        + `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  void catalogId;

  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function renderTextCommands(commands: PdfTextCommand[]): string {
  const lines = ["BT"];
  for (const cmd of commands) {
    lines.push(`/F1 ${cmd.fontSize} Tf`);
    lines.push(`1 0 0 1 ${cmd.x} ${cmd.y} Tm`);
    lines.push(`(${encodeWinAnsiPdfLiteral(cmd.text)}) Tj`);
  }
  lines.push("ET");
  return lines.join("\n");
}

/**
 * Fictional two-column CV PDF with a full-width header, left sidebar (Taidot/Kielet),
 * right main column with right-aligned dates, and Finnish ä/ö/å characters.
 * Emitted in deliberately interleaved y-order in the PDF content stream so the test
 * genuinely verifies layout-aware column splitting rather than stream order.
 */
export function buildTwoColumnFinnishCvPdf(): Buffer {
  const commands: PdfTextCommand[] = [
    // Full-width header
    { x: 40, y: 790, fontSize: 18, text: "Aino Esimerkki" },
    { x: 40, y: 768, fontSize: 11, text: "Ohjelmistokehittäjä — Helsinki, Suomi" },

    // Interleaved rows in stream order (same Y for left sidebar and right main column)
    { x: 40, y: 720, fontSize: 12, text: "Taidot" },
    { x: 220, y: 720, fontSize: 12, text: "Työkokemus" },

    { x: 40, y: 698, fontSize: 10, text: "TypeScript" },
    { x: 220, y: 698, fontSize: 10, text: "Vanhempi kehittäjä" },
    { x: 495, y: 698, fontSize: 10, text: "2022–2026" },

    { x: 40, y: 678, fontSize: 10, text: "PostgreSQL" },
    { x: 220, y: 678, fontSize: 10, text: "Kallio Ohjelmisto Oy — pilvipalvelut" },

    { x: 40, y: 658, fontSize: 10, text: "Docker ja Linux" },
    { x: 220, y: 658, fontSize: 10, text: "Käyttöliittymät ja tietokannat" },

    { x: 40, y: 626, fontSize: 12, text: "Kielet" },
    { x: 220, y: 626, fontSize: 10, text: "Kehittäjä" },
    { x: 495, y: 626, fontSize: 10, text: "2019–2022" },

    { x: 40, y: 604, fontSize: 10, text: "Suomi (äidinkieli)" },
    { x: 220, y: 604, fontSize: 10, text: "Ålands Teknologia Oy — web-sovellukset" },

    { x: 40, y: 584, fontSize: 10, text: "Englanti (sujuva)" },
    { x: 220, y: 584, fontSize: 10, text: "Koulutus: Tietojenkäsittelytiede" },
  ];

  return buildPdfFromStreams([renderTextCommands(commands)]);
}

/** Valid PDF 1.4 containing only vector/image-like graphics and zero text operators. */
export function buildScannedEmptyPdf(): Buffer {
  const graphicsOnlyStream = [
    "q",
    "0.9 0.9 0.9 rg",
    "40 40 515 762 re",
    "f",
    "0.2 0.2 0.2 RG",
    "2 w",
    "60 700 475 60 re",
    "S",
    "Q",
  ].join("\n");
  return buildPdfFromStreams([graphicsOnlyStream]);
}

/** Valid PDF 1.4 with `pageCount` pages of fictional text. */
export function buildMultiPagePdf(pageCount: number): Buffer {
  const streams: string[] = [];
  for (let i = 1; i <= pageCount; i++) {
    streams.push(
      renderTextCommands([
        { x: 40, y: 760, fontSize: 12, text: `Fictional CV Page ${i} of ${pageCount}` },
        { x: 40, y: 736, fontSize: 10, text: "Experience with TypeScript, PostgreSQL, and automated testing." },
      ]),
    );
  }
  return buildPdfFromStreams(streams);
}

/** Non-PDF bytes (PNG signature) for verifying server-side magic-byte validation. */
export function buildNonPdfBytes(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}
