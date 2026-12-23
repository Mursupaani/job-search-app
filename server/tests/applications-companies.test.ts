import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { encryptSecret, GEMINI_KEY_AAD } from "../src/ai-crypto.ts";
import {
  listApplicationsForOwner,
  loadApplicationById,
  validateSubmittedVersion,
} from "../src/applications.ts";
import { BackgroundWorker } from "../src/background-worker.ts";
import {
  enqueueCompanySummaryJob,
  findCloseCompanyMatches,
  findOrCreateCompanyByName,
  normalizeCompanyNameForMatch,
} from "../src/companies.ts";
import { closePool, getPool } from "../src/db.ts";
import {
  insertDocumentVersion,
  listDocumentsForPosting,
} from "../src/documents.ts";
import type { GeminiClient } from "../src/gemini-client.ts";
import { createFictionalAccount } from "./fictional-account.ts";

describe("company name normalization and close-match detection", () => {
  it("normalizes corporate suffixes and finds duplicate candidates", () => {
    assert.equal(normalizeCompanyNameForMatch("Nordic Pine Oy"), "nordic pine");
    assert.equal(normalizeCompanyNameForMatch("Nordic Pine Technologies Ltd."), "nordic pine");

    const matches = findCloseCompanyMatches("Nordic Pine Oy", [
      { id: 1, name: "Nordic Pine" },
      { id: 2, name: "Nordik Pine" },
      { id: 3, name: "Harbor Cloud Ltd" },
      { id: 4, name: "nordic pine oy" }, // exact casefold excluded
    ]);
    const ids = matches.map((m) => m.id);
    assert.ok(ids.includes(1));
    assert.ok(ids.includes(2));
    assert.ok(!ids.includes(3));
    assert.ok(!ids.includes(4));
  });
});

const hasAppCheckEnv = Boolean(process.env.PGHOST && process.env.DOCUMENT_SANDBOX_URL);
const baseUrl = "https://127.0.0.1:3000";

async function signIn(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/sign-in`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 204);
  const raw = res.headers.get("set-cookie");
  assert.ok(raw);
  return raw.split(";", 1)[0] ?? "";
}

describe("applications, companies, and replies integration", { skip: !hasAppCheckEnv }, () => {
  const masterKey = process.env.AI_KEY_ENCRYPTION_KEY
    ? Buffer.from(process.env.AI_KEY_ENCRYPTION_KEY, "hex")
    : randomBytes(32);
  let accountA = 0;
  let accountB = 0;
  let cookieA = "";
  let cookieB = "";
  let savedAiKeyRow: {
    gemini_api_key_ciphertext: Buffer | null;
    gemini_api_key_iv: Buffer | null;
    gemini_api_key_tag: Buffer | null;
    gemini_api_key_updated_at: Date | null;
  } | null = null;

  before(async () => {
    const pool = getPool();
    const a = await createFictionalAccount("fictional-apps-a", "apps.a@example.test", { role: "member" });
    const b = await createFictionalAccount("fictional-apps-b", "apps.b@example.test", { role: "member" });
    const idsRes = await pool.query<{ id: number; username: string }>(
      `SELECT id, username FROM accounts WHERE username = ANY($1::text[])`,
      [[a.username, b.username]],
    );
    accountA = idsRes.rows.find((r) => r.username === a.username)!.id;
    accountB = idsRes.rows.find((r) => r.username === b.username)!.id;
    cookieA = await signIn(a.username, a.password);
    cookieB = await signIn(b.username, b.password);

    const prevKeyRes = await pool.query<{
      gemini_api_key_ciphertext: Buffer | null;
      gemini_api_key_iv: Buffer | null;
      gemini_api_key_tag: Buffer | null;
      gemini_api_key_updated_at: Date | null;
    }>(
      `SELECT gemini_api_key_ciphertext, gemini_api_key_iv, gemini_api_key_tag, gemini_api_key_updated_at
       FROM app_ai_settings WHERE id = 1`,
    );
    savedAiKeyRow = prevKeyRes.rows[0] ?? null;

    const key = encryptSecret("AIzaSyFictionalAppsKey00000000000000", masterKey, "gemini-api-key", GEMINI_KEY_AAD);
    await pool.query(
      `UPDATE app_ai_settings
       SET gemini_api_key_ciphertext = $1,
           gemini_api_key_iv = $2,
           gemini_api_key_tag = $3,
           gemini_api_key_updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [key.ciphertext, key.iv, key.tag],
    );
    await pool.query(
      `INSERT INTO model_prices (model_id, display_name, input_usd_per_million, cached_input_usd_per_million, output_usd_per_million, supports_assessment, supports_drafting)
       VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', 0.15, 0.0375, 0.60, true, true)
       ON CONFLICT (model_id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, assessment_model, drafting_model, preview_before_send)
       VALUES ($1, 'gemini-2.5-flash', 'gemini-2.5-flash', false)
       ON CONFLICT (account_id) DO UPDATE SET assessment_model = 'gemini-2.5-flash', preview_before_send = false`,
      [accountA],
    );
  });

  after(async () => {
    const pool = getPool();
    if (savedAiKeyRow) {
      await pool.query(
        `UPDATE app_ai_settings
         SET gemini_api_key_ciphertext = $1,
             gemini_api_key_iv = $2,
             gemini_api_key_tag = $3,
             gemini_api_key_updated_at = $4
         WHERE id = 1`,
        [
          savedAiKeyRow.gemini_api_key_ciphertext,
          savedAiKeyRow.gemini_api_key_iv,
          savedAiKeyRow.gemini_api_key_tag,
          savedAiKeyRow.gemini_api_key_updated_at,
        ],
      );
    }
    await closePool();
  });

  it("auto-links companies, surfaces close matches, and merges transactionally", async () => {
    const createRes = await fetch(`${baseUrl}/api/postings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({
        originalText: "Fictional role building TypeScript APIs at Kestrel Labs Oy.",
        companyName: "Kestrel Labs Oy",
        positionTitle: "Backend Engineer",
      }),
    });
    assert.equal(createRes.status, 201);
    const posting1 = (await createRes.json()) as { id: number; companyId: number };
    assert.ok(posting1.companyId > 0);

    // Create a second posting with a slightly different company name (close match).
    const createRes2 = await fetch(`${baseUrl}/api/postings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({
        originalText: "Fictional platform role at Kestrel Labs.",
        companyName: "Kestrel Labs",
        positionTitle: "Platform Engineer",
      }),
    });
    assert.equal(createRes2.status, 201);
    const posting2 = (await createRes2.json()) as {
      id: number;
      companyId: number;
      companyCloseMatches?: Array<{ id: number; name: string }>;
    };
    assert.notEqual(posting2.companyId, posting1.companyId);
    assert.ok(posting2.companyCloseMatches?.some((m) => m.id === posting1.companyId));

    // Merge posting2's company into posting1's company.
    const mergeRes = await fetch(`${baseUrl}/api/companies/${posting2.companyId}/merge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ targetCompanyId: posting1.companyId }),
    });
    assert.equal(mergeRes.status, 200);
    const merged = (await mergeRes.json()) as { company: { id: number; postingsCount: number }; postings: Array<{ id: number }> };
    assert.equal(merged.company.id, posting1.companyId);
    assert.equal(merged.postings.length, 2);

    // Cross-account access to Account A's company is denied (404).
    const crossRes = await fetch(`${baseUrl}/api/companies/${posting1.companyId}`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(crossRes.status, 404);
  });

  it("snapshots submitted CV version, preserves PDF on working-draft delete, logs replies, and requires confirm to delete submitted version", async () => {
    const pool = getPool();
    const postingRes = await fetch(`${baseUrl}/api/postings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({
        originalText: "Fictional fullstack engineer role at Spruce Data Oy.",
        companyName: "Spruce Data Oy",
        positionTitle: "Fullstack Engineer",
      }),
    });
    assert.equal(postingRes.status, 201);
    const posting = (await postingRes.json()) as { id: number };

    const docRes = await pool.query<{ id: number }>(
      `INSERT INTO documents (owner_id, posting_id, doc_type, language, writing_style)
       VALUES ($1, $2, 'cv', 'en', 'direct_and_concise')
       RETURNING id`,
      [accountA, posting.id],
    );
    const docId = docRes.rows[0]!.id;

    const v1 = await insertDocumentVersion(pool, {
      documentId: docId,
      ownerId: accountA,
      docType: "cv",
      source: "ai_draft",
      language: "en",
      writingStyle: "direct_and_concise",
      content: { headline: "V1 Engineer", summary: "First version", experience: [], skills: ["SQL"], education: [], languages: [] },
      layout: { fontFamily: "sans", fontSizePt: 10, accentColorHex: "#1f4e79" },
      contactSnapshot: { fullName: "Fictional Person", location: "Helsinki", email: "old@example.invalid", phone: null, links: [] },
    });
    const v2 = await insertDocumentVersion(pool, {
      documentId: docId,
      ownerId: accountA,
      docType: "cv",
      source: "user_edit",
      language: "en",
      writingStyle: "direct_and_concise",
      content: { headline: "V2 Engineer", summary: "Edited after applying", experience: [], skills: ["SQL", "TypeScript"], education: [], languages: [] },
      layout: { fontFamily: "serif", fontSizePt: 11, accentColorHex: "#2b6cb0" },
      contactSnapshot: { fullName: "Fictional Person", location: "Espoo", email: "new@example.invalid", phone: null, links: [] },
    });
    await pool.query(
      `UPDATE documents SET current_version_id = $2, baseline_version_id = $3 WHERE id = $1`,
      [docId, v2.id, v1.id],
    );

    // Account B cannot attach Account A's CV version.
    const crossCheck = await validateSubmittedVersion(pool, accountB, posting.id, v1.id, "cv");
    assert.equal(crossCheck.ok, false);

    // Mark as applied with v1.
    const applyRes = await fetch(`${baseUrl}/api/postings/${posting.id}/mark-applied`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({
        cvVersionId: v1.id,
        companyName: "Spruce Data Oy",
        positionTitle: "Fullstack Engineer",
        summary: "Saved snapshot summary.",
      }),
    });
    assert.equal(applyRes.status, 200);
    const appliedBody = (await applyRes.json()) as { applicationId: number };
    const appId = appliedBody.applicationId;
    assert.ok(appId > 0);

    // Delete working draft: v2 is removed, v1 is preserved and working draft list is empty.
    const delDraftRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Origin: baseUrl, Cookie: cookieA },
    });
    assert.equal(delDraftRes.status, 200);
    const delDraftBody = (await delDraftRes.json()) as { preservedSubmittedVersions: number };
    assert.equal(delDraftBody.preservedSubmittedVersions, 1);
    const activeDocs = await listDocumentsForPosting(pool, accountA, posting.id);
    assert.equal(activeDocs.length, 0);

    // Preserved submitted v1 still renders as a valid PDF via the sandbox.
    const pdfRes = await fetch(`${baseUrl}/api/documents/${docId}/versions/${v1.id}/pdf`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");

    // Application still references v1 with its original contact email snapshot.
    const appDetail = await loadApplicationById(pool, accountA, appId);
    assert.ok(appDetail);
    assert.equal(appDetail.submittedCvVersionId, v1.id);
    assert.equal(appDetail.submittedCv?.contactSnapshot.email, "old@example.invalid");

    // Log replies and verify chronological ordering.
    const r1 = await fetch(`${baseUrl}/api/applications/${appId}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ receivedAt: "2026-12-20T09:00:00.000Z", content: "Phone screen invite." }),
    });
    assert.equal(r1.status, 201);
    const r2 = await fetch(`${baseUrl}/api/applications/${appId}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ receivedAt: "2026-12-22T14:00:00.000Z", content: "Technical interview scheduled." }),
    });
    assert.equal(r2.status, 201);

    const listA = await listApplicationsForOwner(pool, accountA);
    assert.ok(listA.some((item) => item.id === appId && item.repliesCount === 2));

    // Explicit delete of submitted CV requires confirm: true.
    const unconfirmed = await fetch(`${baseUrl}/api/applications/${appId}/submitted-documents/cv`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({}),
    });
    assert.equal(unconfirmed.status, 409);

    const confirmed = await fetch(`${baseUrl}/api/applications/${appId}/submitted-documents/cv`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(confirmed.status, 200);
    const afterDel = (await confirmed.json()) as { application: { submittedCvVersionId: number | null; cvDeletedAt: string | null } };
    assert.equal(afterDel.application.submittedCvVersionId, null);
    assert.ok(afterDel.application.cvDeletedAt !== null);

    // Cross-account read denied.
    const crossApp = await fetch(`${baseUrl}/api/applications/${appId}`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(crossApp.status, 404);
  });

  it("processes company_summary background job via worker for both ready and needs_more_info", async () => {
    const pool = getPool();
    const { company } = await findOrCreateCompanyByName(pool, accountA, "Birch Telemetry Oy");
    await pool.query(
      `UPDATE companies SET extra_notes = 'Builds marine sensor analytics software in Turku.' WHERE id = $1`,
      [company.id],
    );
    await enqueueCompanySummaryJob(pool, accountA, company.id);

    const stubReady: GeminiClient = {
      async listSupportedModels() {
        return { ok: true, models: [] };
      },
      async generateContent() {
        return {
          outcome: "ok",
          text: JSON.stringify({
            status: "ready",
            summary: "Birch Telemetry Oy develops marine sensor analytics software in Turku.",
            reason: null,
          }),
          finishReason: "STOP",
          usage: { promptTokens: 100, cachedInputTokens: 0, outputTokens: 30, thinkingTokens: 0, totalTokens: 130 },
        };
      },
    };
    const workerReady = new BackgroundWorker({ pool, gatewayDeps: { pool, masterKey, geminiClient: stubReady } });
    await workerReady.processNextJob();

    const readyRow = await pool.query<{ summary_status: string; summary: string | null; summary_sources: unknown[] }>(
      `SELECT summary_status, summary, summary_sources FROM companies WHERE id = $1`,
      [company.id],
    );
    assert.equal(readyRow.rows[0]?.summary_status, "ready");
    assert.match(readyRow.rows[0]?.summary ?? "", /marine sensor analytics/i);
    assert.equal(readyRow.rows[0]?.summary_sources.length, 1);

    // Now test needs_more_info.
    const { company: emptyComp } = await findOrCreateCompanyByName(pool, accountA, "Mystery Stealth Co");
    await enqueueCompanySummaryJob(pool, accountA, emptyComp.id);
    const stubMissing: GeminiClient = {
      async listSupportedModels() {
        return { ok: true, models: [] };
      },
      async generateContent() {
        return {
          outcome: "ok",
          text: JSON.stringify({
            status: "needs_more_info",
            summary: null,
            reason: "No posting text or notes describe what the company does.",
          }),
          finishReason: "STOP",
          usage: { promptTokens: 50, cachedInputTokens: 0, outputTokens: 20, thinkingTokens: 0, totalTokens: 70 },
        };
      },
    };
    const workerMissing = new BackgroundWorker({ pool, gatewayDeps: { pool, masterKey, geminiClient: stubMissing } });
    await workerMissing.processNextJob();

    const missingRow = await pool.query<{ summary_status: string; summary: string | null }>(
      `SELECT summary_status, summary FROM companies WHERE id = $1`,
      [emptyComp.id],
    );
    assert.equal(missingRow.rows[0]?.summary_status, "needs_more_info");
    assert.equal(missingRow.rows[0]?.summary, null);
  });
});
