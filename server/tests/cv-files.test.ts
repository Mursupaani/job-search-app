import assert from "node:assert/strict";
import { test } from "node:test";
import { Pool } from "pg";
import {
  decryptBinarySecret,
  readMasterEncryptionKey,
  uploadedFileAad,
} from "../src/ai-crypto.ts";
import { MAX_PDF_BYTES } from "../src/pdf-extract.ts";
import { createFictionalAccount } from "./fictional-account.ts";
import {
  buildNonPdfBytes,
  buildScannedEmptyPdf,
  buildTwoColumnFinnishCvPdf,
} from "./pdf-fixtures.ts";

const origin = "https://127.0.0.1:3000";

async function signIn(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 204);
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";", 1)[0];
}

test("/api/profile/cv-files enforces auth, CSRF, encrypted storage, layout extraction, fallback rejection, and cross-account 404 isolation", async () => {
  const ownerA = await createFictionalAccount("fictional-cv-a", "cv.a@example.test", {
    role: "member",
  });
  const ownerB = await createFictionalAccount("fictional-cv-b", "cv.b@example.test", {
    role: "member",
  });

  // Unauthenticated -> 401
  assert.equal((await fetch(`${origin}/api/profile/cv-files`, { signal: AbortSignal.timeout(5000) })).status, 401);
  assert.equal(
    (
      await fetch(`${origin}/api/profile/cv-files`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/pdf" },
        body: new Uint8Array(buildTwoColumnFinnishCvPdf()),
        signal: AbortSignal.timeout(5000),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(`${origin}/api/profile/cv-files/1`, {
        method: "DELETE",
        headers: { Origin: origin },
        signal: AbortSignal.timeout(5000),
      })
    ).status,
    401,
  );

  const cookieA = await signIn(ownerA.username, ownerA.password);
  const cookieB = await signIn(ownerB.username, ownerB.password);

  // CSRF check on mutating routes
  const csrfPost = await fetch(`${origin}/api/profile/cv-files`, {
    method: "POST",
    headers: {
      Cookie: cookieA,
      Origin: "https://evil.example.test",
      "Content-Type": "application/pdf",
    },
    body: new Uint8Array(buildTwoColumnFinnishCvPdf()),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(csrfPost.status, 403);

  const csrfDelete = await fetch(`${origin}/api/profile/cv-files/1`, {
    method: "DELETE",
    headers: {
      Cookie: cookieA,
      Origin: origin,
      "Sec-Fetch-Site": "cross-site",
    },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(csrfDelete.status, 403);

  // Upload valid two-column Finnish CV PDF
  const pdf = buildTwoColumnFinnishCvPdf();
  const uploadRes = await fetch(`${origin}/api/profile/cv-files`, {
    method: "POST",
    headers: {
      Cookie: cookieA,
      Origin: origin,
      "Content-Type": "application/pdf",
      "X-Filename": "Aino_CV_2026.pdf",
    },
    body: new Uint8Array(pdf),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(uploadRes.status, 201);
  const uploadJson = (await uploadRes.json()) as {
    file: {
      id: number;
      purpose: string;
      originalFilename: string;
      byteSize: number;
      sha256Hex: string;
      createdAt: string;
    };
    extractedText: string;
    pageCount: number;
  };
  assert.equal(uploadRes.headers.get("location"), `/api/profile/cv-files/${uploadJson.file.id}`);
  assert.equal(uploadJson.file.purpose, "cv_pdf");
  assert.equal(uploadJson.file.originalFilename, "Aino_CV_2026.pdf");
  assert.equal(uploadJson.file.byteSize, pdf.length);
  assert.match(uploadJson.file.sha256Hex, /^[0-9a-f]{64}$/);
  assert.equal(uploadJson.pageCount, 1);

  // Layout-aware reading order + Finnish characters + right-aligned date
  const text = uploadJson.extractedText;
  assert.ok(text.includes("Aino Esimerkki"));
  assert.ok(text.indexOf("Englanti (sujuva)") < text.indexOf("Työkokemus"));
  assert.ok(text.includes("Ålands Teknologia Oy"));
  assert.ok(
    text.split("\n").some((line) => line.includes("Vanhempi kehittäjä") && line.includes("2022–2026")),
  );

  // Verify DB stores AES-256-GCM ciphertext and decrypts with AAD bound to (file_id, owner_id, purpose)
  const masterKey = readMasterEncryptionKey();
  assert.ok(masterKey, "Expected AI_KEY_ENCRYPTION_KEY to be set in app-tests");
  const pool = new Pool();
  try {
    const dbRow = await pool.query<{
      owner_id: number;
      purpose: string;
      ciphertext: Buffer;
      iv: Buffer;
      tag: Buffer;
    }>(
      `SELECT owner_id, purpose, ciphertext, iv, tag FROM uploaded_files WHERE id = $1`,
      [uploadJson.file.id],
    );
    assert.equal(dbRow.rowCount, 1);
    const row = dbRow.rows[0];
    assert.equal(row.ciphertext.includes(Buffer.from("%PDF-")), false);
    const decrypted = decryptBinarySecret(
      { ciphertext: row.ciphertext, iv: row.iv, tag: row.tag },
      masterKey,
      "uploaded-file",
      uploadedFileAad(uploadJson.file.id, row.owner_id, row.purpose),
    );
    assert.equal(decrypted.equals(pdf), true);

    // Scanned / empty PDF -> 422 with Paste CV text fallback and no DB row created
    const scannedRes = await fetch(`${origin}/api/profile/cv-files`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        Origin: origin,
        "Content-Type": "application/pdf",
        "X-Filename": "scanned.pdf",
      },
      body: new Uint8Array(buildScannedEmptyPdf()),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(scannedRes.status, 422);
    const scannedJson = (await scannedRes.json()) as {
      error: string;
      code: string;
      fallback?: string;
    };
    assert.equal(scannedJson.code, "PDF_SCANNED_OR_EMPTY");
    assert.equal(scannedJson.fallback, "paste_cv_text");
    assert.match(scannedJson.error, /Paste CV text/i);

    // Non-PDF bytes (even with .pdf filename and application/pdf header) -> 422 and no DB row
    const nonPdfRes = await fetch(`${origin}/api/profile/cv-files`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        Origin: origin,
        "Content-Type": "application/pdf",
        "X-Filename": "fake.pdf",
      },
      body: new Uint8Array(buildNonPdfBytes()),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(nonPdfRes.status, 422);

    // Oversized (> 20 MB) -> 413 and no DB row
    const oversizedRes = await fetch(`${origin}/api/profile/cv-files`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        Origin: origin,
        "Content-Type": "application/pdf",
        "X-Filename": "huge.pdf",
      },
      body: new Uint8Array(MAX_PDF_BYTES + 1),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(oversizedRes.status, 413);

    const countAfterRejects = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM uploaded_files WHERE owner_id = $1`,
      [row.owner_id],
    );
    assert.equal(countAfterRejects.rows[0].count, "1");
  } finally {
    await pool.end();
  }

  // Owner A list shows metadata only (no ciphertext/iv/tag)
  const listARes = await fetch(`${origin}/api/profile/cv-files`, {
    headers: { Cookie: cookieA },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(listARes.status, 200);
  const listA = (await listARes.json()) as { files: Array<Record<string, unknown>> };
  assert.equal(listA.files.length, 1);
  assert.equal(listA.files[0].originalFilename, "Aino_CV_2026.pdf");
  assert.equal("ciphertext" in listA.files[0], false);
  assert.equal("iv" in listA.files[0], false);
  assert.equal("tag" in listA.files[0], false);

  // Owner B list is empty
  const listBRes = await fetch(`${origin}/api/profile/cv-files`, {
    headers: { Cookie: cookieB },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(listBRes.status, 200);
  const listB = (await listBRes.json()) as { files: unknown[] };
  assert.deepEqual(listB.files, []);

  // Cross-account DELETE -> 404 and file remains for Owner A
  const crossDeleteRes = await fetch(`${origin}/api/profile/cv-files/${uploadJson.file.id}`, {
    method: "DELETE",
    headers: { Cookie: cookieB, Origin: origin },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(crossDeleteRes.status, 404);

  // Owner A DELETE -> 204 and list is now empty
  const deleteRes = await fetch(`${origin}/api/profile/cv-files/${uploadJson.file.id}`, {
    method: "DELETE",
    headers: { Cookie: cookieA, Origin: origin },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(deleteRes.status, 204);

  const listAAfterDelete = (await (
    await fetch(`${origin}/api/profile/cv-files`, {
      headers: { Cookie: cookieA },
      signal: AbortSignal.timeout(5000),
    })
  ).json()) as { files: unknown[] };
  assert.deepEqual(listAAfterDelete.files, []);
});
