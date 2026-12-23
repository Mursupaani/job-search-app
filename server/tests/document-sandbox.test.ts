import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { handleDocumentSandboxRequest } from "../src/document-sandbox-server.ts";
import { MAX_PDF_BYTES } from "../src/pdf-extract.ts";
import {
  buildNonPdfBytes,
  buildScannedEmptyPdf,
  buildTwoColumnFinnishCvPdf,
} from "./pdf-fixtures.ts";

async function withSandboxServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = createServer(handleDocumentSandboxRequest);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("document-sandbox exposes /health, extracts two-column PDFs, and enforces limits", async () => {
  await withSandboxServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const notFound = await fetch(`${baseUrl}/does-not-exist`);
    assert.equal(notFound.status, 404);

    const wrongMethod = await fetch(`${baseUrl}/extract/pdf`, { method: "GET" });
    assert.equal(wrongMethod.status, 405);

    // Valid two-column Finnish CV PDF
    const pdf = buildTwoColumnFinnishCvPdf();
    const okRes = await fetch(`${baseUrl}/extract/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: new Uint8Array(pdf),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { text: string; pageCount: number };
    assert.equal(okBody.pageCount, 1);
    assert.ok(okBody.text.includes("Aino Esimerkki"));
    assert.ok(okBody.text.indexOf("Englanti (sujuva)") < okBody.text.indexOf("Työkokemus"));
    assert.ok(okBody.text.includes("Ålands Teknologia Oy"));

    // Scanned / empty PDF -> 422 with Paste CV text fallback
    const scannedRes = await fetch(`${baseUrl}/extract/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: new Uint8Array(buildScannedEmptyPdf()),
    });
    assert.equal(scannedRes.status, 422);
    const scannedBody = (await scannedRes.json()) as {
      error: string;
      code: string;
      fallback?: string;
    };
    assert.equal(scannedBody.code, "PDF_SCANNED_OR_EMPTY");
    assert.equal(scannedBody.fallback, "paste_cv_text");
    assert.match(scannedBody.error, /Paste CV text/i);

    // Non-PDF bytes -> 422 PDF_INVALID
    const invalidRes = await fetch(`${baseUrl}/extract/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: new Uint8Array(buildNonPdfBytes()),
    });
    assert.equal(invalidRes.status, 422);
    const invalidBody = (await invalidRes.json()) as { code: string };
    assert.equal(invalidBody.code, "PDF_INVALID");

    // Oversized body (> 20 MB) -> 413
    const tooLargeRes = await fetch(`${baseUrl}/extract/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: new Uint8Array(MAX_PDF_BYTES + 1),
    });
    assert.equal(tooLargeRes.status, 413);
  });
});
