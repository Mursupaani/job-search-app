import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { renderPdfInSandbox, TypstSandboxClientError } from "../src/typst-client.ts";
import { MAX_TYPST_SOURCE_BYTES } from "../src/typst-render.ts";
import { buildCoverLetterTypstSource, buildCvTypstSource } from "../src/typst-templates.ts";

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Generates a real valid 2x2 RGB PNG image for end-to-end Typst photo embedding tests. */
function buildTinyValidPng(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  // 2 rows, each with filter byte 0 + 6 bytes RGB
  const raw = Buffer.from([
    0, 31, 78, 121, 31, 78, 121,
    0, 72, 101, 129, 72, 101, 129,
  ]);
  const idat = deflateSync(raw);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

async function extractPdfTextFromSandbox(pdfBytes: Buffer): Promise<{ text: string; pageCount: number }> {
  const base = process.env.DOCUMENT_SANDBOX_URL?.trim();
  assert.ok(base, "DOCUMENT_SANDBOX_URL must be set for sandbox integration tests.");
  const res = await fetch(`${base.replace(/\/+$/, "")}/extract/pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: new Uint8Array(pdfBytes),
  });
  assert.equal(res.status, 200, `Expected 200 from /extract/pdf, got ${res.status}`);
  return (await res.json()) as { text: string; pageCount: number };
}

test("Typst sandbox renders built-in CV with photo and cover letter with literal #, $, lists, and links", async () => {
  const sandboxUrl = process.env.DOCUMENT_SANDBOX_URL?.trim();
  assert.ok(sandboxUrl, "DOCUMENT_SANDBOX_URL must be set.");

  const cvSource = buildCvTypstSource({
    language: "fi",
    fullName: "Aino Esimerkki",
    headline: "Vanhempi kehittäjä",
    location: "Helsinki, Suomi",
    email: "aino@example.test",
    phone: "+358 40 000 0000",
    links: [{ label: "GitHub", url: "https://example.test/aino" }],
    photoFilename: "photo.png",
    summary: "Rakensin palveluja budjetilla $250k ja tagilla #tuotanto.",
    experience: [
      {
        title: "Senior Developer",
        organization: "Kallio Software Example Oy",
        period: "2022–2026",
        location: "Helsinki",
        bullets: ["Paransin suorituskykyä 40% Ålands Teknologia -projektissa."],
      },
    ],
    skills: ["TypeScript", "PostgreSQL", "Typst"],
    education: [{ degree: "DI", institution: "Esimerkkiyliopisto", period: "2018" }],
    languages: [{ language: "Suomi", proficiency: "äidinkieli" }],
  });

  const cvPdf = await renderPdfInSandbox({
    typstSource: cvSource,
    photo: { filename: "photo.png", bytes: buildTinyValidPng() },
  });
  assert.equal(cvPdf.subarray(0, 5).toString("ascii"), "%PDF-");
  const cvExtracted = await extractPdfTextFromSandbox(cvPdf);
  assert.equal(cvExtracted.pageCount, 1);
  assert.ok(cvExtracted.text.includes("Aino Esimerkki"));
  assert.ok(cvExtracted.text.includes("$250k"));
  assert.ok(cvExtracted.text.includes("#tuotanto"));
  assert.ok(cvExtracted.text.includes("Ålands Teknologia"));
  assert.ok(!cvExtracted.text.includes('"·"'), "Contact separator should not render literal quotes.");

  const letterSource = buildCoverLetterTypstSource({
    language: "en",
    senderName: "Aino Esimerkki",
    senderEmail: "aino@example.test",
    dateText: "2026-12-23",
    recipientLines: ["Hiring Team", "Saimaa Cloud Example Oy"],
    subject: "Cover letter with #hash and $dollar",
    blocks: [
      {
        type: "paragraph",
        align: "left",
        runs: [
          { text: "Literal tokens: #read(\"/etc/passwd\") and $100 remain plain text. " },
          { text: "Portfolio", linkUrl: "https://example.test/portfolio" },
          { text: " and " },
          { text: "disarmed", linkUrl: "javascript:alert(1)" },
        ],
      },
      {
        type: "bullet_list",
        items: [[{ text: "Bullet item with äöå" }], [{ text: "Second bullet #ok" }]],
      },
      {
        type: "numbered_list",
        items: [[{ text: "First numbered item" }], [{ text: "Second numbered item" }]],
      },
    ],
  });

  const letterPdf1 = await renderPdfInSandbox({ typstSource: letterSource });
  const letterPdf2 = await renderPdfInSandbox({ typstSource: letterSource });
  const extracted1 = await extractPdfTextFromSandbox(letterPdf1);
  const extracted2 = await extractPdfTextFromSandbox(letterPdf2);
  assert.equal(extracted1.pageCount, extracted2.pageCount);
  assert.equal(extracted1.text, extracted2.text);
  assert.ok(extracted1.text.includes("#read(\"/etc/passwd\")"));
  assert.ok(extracted1.text.includes("$100"));
  assert.ok(extracted1.text.includes("äöå"));
  assert.ok(extracted1.text.includes("disarmed"));
});

test("Typst sandbox blocks path traversal, package imports, recursion, oversized source, and bad methods", async () => {
  const base = process.env.DOCUMENT_SANDBOX_URL?.trim();
  assert.ok(base, "DOCUMENT_SANDBOX_URL must be set.");
  const renderUrl = `${base.replace(/\/+$/, "")}/render/pdf`;

  const getRes = await fetch(renderUrl, { method: "GET" });
  assert.equal(getRes.status, 405);

  const traversalError = await renderPdfInSandbox({
    typstSource: '#read("/etc/passwd")',
  }).catch((error: unknown) => error);
  assert.ok(traversalError instanceof TypstSandboxClientError);
  assert.equal(traversalError.status, 422);

  const parentTraversalError = await renderPdfInSandbox({
    typstSource: '#read("../src/document-sandbox-server.ts")',
  }).catch((error: unknown) => error);
  assert.ok(parentTraversalError instanceof TypstSandboxClientError);
  assert.equal(parentTraversalError.status, 422);

  const pkgError = await renderPdfInSandbox({
    typstSource: '#import "@preview/example:0.1.0": *\nHello',
  }).catch((error: unknown) => error);
  assert.ok(pkgError instanceof TypstSandboxClientError);
  assert.equal(pkgError.status, 422);

  const recursionError = await renderPdfInSandbox({
    typstSource: "#let f(x) = f(x + 1)\n#f(0)",
  }).catch((error: unknown) => error);
  assert.ok(recursionError instanceof TypstSandboxClientError);
  assert.ok(recursionError.status === 422 || recursionError.status === 504);

  const oversizeError = await renderPdfInSandbox({
    typstSource: "a".repeat(MAX_TYPST_SOURCE_BYTES + 1),
  }).catch((error: unknown) => error);
  assert.ok(oversizeError instanceof TypstSandboxClientError);
  assert.equal(oversizeError.status, 413);

  const badPhotoRes = await fetch(renderUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      typstSource: "Hello",
      photo: { filename: "photo.png", dataBase64: Buffer.from("not-a-png").toString("base64") },
    }),
  });
  assert.equal(badPhotoRes.status, 422);

  // Confirm sandbox remains healthy immediately after rejected compiles.
  const recoveryPdf = await renderPdfInSandbox({ typstSource: "Healthy after errors." });
  assert.equal(recoveryPdf.subarray(0, 5).toString("ascii"), "%PDF-");
});
