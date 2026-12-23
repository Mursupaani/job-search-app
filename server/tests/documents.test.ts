import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { encryptSecret, GEMINI_KEY_AAD } from "../src/ai-crypto.ts";
import { BackgroundWorker } from "../src/background-worker.ts";
import { closePool, getPool } from "../src/db.ts";
import {
  computeCvDiff,
  coverLetterToPlainText,
  hasWordingChanged,
  normalizeCoverLetterContent,
  normalizeCvContent,
} from "../src/document-diff.ts";
import { enqueueDraftingJob, listDocumentsForPosting, loadDocumentById } from "../src/documents.ts";
import { detectPostingLanguage } from "../src/drafting-schemas.ts";
import type { GeminiClient, GeminiGenerateRequest } from "../src/gemini-client.ts";
import { buildCoverLetterTypstSource } from "../src/typst-templates.ts";
import { createFictionalAccount } from "./fictional-account.ts";

describe("drafting language detection", () => {
  it("detects explicit Finnish and English cues", () => {
    assert.equal(detectPostingLanguage("Send your application in Finnish."), "fi");
    assert.equal(detectPostingLanguage("Please submit your CV in English."), "en");
    assert.equal(detectPostingLanguage("Lähetä hakemus suomeksi."), "fi");
    assert.equal(detectPostingLanguage("Lähetä hakemus englanniksi."), "en");
  });

  it("detects Finnish, English, and ambiguous mixed postings", () => {
    assert.equal(
      detectPostingLanguage(
        "Haemme kokenutta kehittäjää. Tehtävässä sinulla on vahva osaaminen ja kokemus. Tarjoamme hyvät edut ja tiimi.",
      ),
      "fi",
    );
    assert.equal(
      detectPostingLanguage(
        "We are looking for a strong software developer to join our team. You will build APIs and have experience with design.",
      ),
      "en",
    );
    assert.equal(
      detectPostingLanguage("the and ja on team tiimi"),
      "ambiguous",
    );
  });
});

describe("CV semantic diff and wording change detection", () => {
  it("computes added/removed skills, summary changes, and bullet diffs", () => {
    const base = normalizeCvContent({
      headline: "Software Engineer",
      summary: "Generalist engineer.",
      skills: ["TypeScript", "PostgreSQL", "Docker"],
      experience: [
        {
          title: "Backend Engineer",
          organization: "Northwind Example Oy",
          period: "2023-01 – Present",
          bullets: ["Maintained REST APIs", "Wrote SQL migrations"],
        },
      ],
      education: [{ degree: "M.Sc. CS", institution: "Example University" }],
      languages: [{ language: "English", proficiency: "fluent" }],
    });
    const tailored = normalizeCvContent({
      headline: "Senior Backend Engineer",
      summary: "Backend engineer focused on PostgreSQL and distributed APIs.",
      skills: ["TypeScript", "PostgreSQL", "Typst"],
      experience: [
        {
          title: "Backend Engineer",
          organization: "Northwind Example Oy",
          period: "2023-01 – Present",
          bullets: ["Maintained REST APIs", "Designed isolated PDF sandbox"],
        },
      ],
      education: [{ degree: "M.Sc. CS", institution: "Example University" }],
      languages: [{ language: "English", proficiency: "fluent" }],
    });

    const diff = computeCvDiff(base, tailored);
    assert.equal(diff.hasChanges, true);
    assert.equal(diff.headline.status, "modified");
    assert.equal(diff.summary.status, "modified");
    assert.deepEqual(diff.skills.added, ["Typst"]);
    assert.deepEqual(diff.skills.removed, ["Docker"]);
    assert.equal(diff.experience[0]?.status, "modified");
    assert.deepEqual(diff.experience[0]?.addedBullets, ["Designed isolated PDF sandbox"]);
    assert.deepEqual(diff.experience[0]?.removedBullets, ["Wrote SQL migrations"]);
  });

  it("ignores layout/formatting changes when checking if wording changed", () => {
    const v1 = normalizeCoverLetterContent({
      subject: "Application",
      blocks: [
        {
          type: "paragraph",
          align: "left",
          indentLevel: 0,
          spaceAfterPt: 8,
          runs: [{ text: "Hello world.", bold: false }],
        },
      ],
    });
    const v2 = normalizeCoverLetterContent({
      subject: "Application",
      blocks: [
        {
          type: "paragraph",
          align: "justify",
          indentLevel: 2,
          spaceAfterPt: 16,
          runs: [{ text: "Hello world.", bold: true, colorHex: "#1f4e79", fontFamily: "serif" }],
        },
      ],
    });
    assert.equal(hasWordingChanged("cover_letter", v1, v2), false);

    const v3 = normalizeCoverLetterContent({
      subject: "Application",
      blocks: [
        {
          type: "paragraph",
          runs: [{ text: "Hello Helsinki!" }],
        },
      ],
    });
    assert.equal(hasWordingChanged("cover_letter", v1, v3), true);
  });

  it("handles fictional cover letter with #, $, list, and link across plain text and Typst", () => {
    const content = normalizeCoverLetterContent({
      dateText: "2026-12-23",
      recipientLines: ["Hiring Team"],
      subject: "Role #7 — $100k impact",
      blocks: [
        {
          type: "paragraph",
          runs: [
            { text: "Delivered project #7 saving $12,000/yr. See " },
            { text: "docs", linkUrl: "https://example.com/docs" },
            { text: " and ignore " },
            { text: "bad", linkUrl: "javascript:alert(1)" },
          ],
        },
        {
          type: "bullet_list",
          items: [[{ text: "Safe Typst escaping for # and $" }]],
        },
      ],
    });

    const plain = coverLetterToPlainText(content);
    assert.match(plain, /Delivered project #7 saving \$12,000\/yr\./);
    assert.match(plain, /• Safe Typst escaping for # and \$/);

    const typst = buildCoverLetterTypstSource({
      language: "en",
      senderName: "Aino Example",
      dateText: content.dateText,
      recipientLines: content.recipientLines,
      subject: content.subject,
      blocks: content.blocks,
    });
    assert.ok(typst.includes('#"Delivered project #7 saving $12,000/yr. See "'));
    assert.ok(typst.includes('#link("https://example.com/docs")'));
    assert.ok(!typst.includes("javascript:"));
  });
});

const hasAppCheckEnv = Boolean(process.env.PGHOST && process.env.DOCUMENT_SANDBOX_URL);
const origin = "https://127.0.0.1:3000";

async function signIn(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 204);
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";", 1)[0];
}

describe("documents DB, worker chaining, HTTP routes, and sandbox PDF integration", { skip: !hasAppCheckEnv }, () => {
  const masterKey = randomBytes(32);
  let accountACookie = "";
  let accountBCookie = "";
  let accountAId = 0;
  let postingEnId = 0;
  let postingReviewId = 0;
  let postingAmbiguousId = 0;
  let savedAiKeyRow: {
    gemini_api_key_ciphertext: Buffer | null;
    gemini_api_key_iv: Buffer | null;
    gemini_api_key_tag: Buffer | null;
    gemini_api_key_updated_at: Date | null;
  } | null = null;
  const capturedPrompts: string[] = [];

  const mockGeminiClient: GeminiClient = {
    async listSupportedModels() {
      return { ok: true, models: [] };
    },
    async generateContent(_apiKey: string, input: GeminiGenerateRequest) {
      const promptText = input.contents.map((c) => c.parts.map((p) => p.text).join("")).join("\n");
      capturedPrompts.push(promptText);

      let text = "{}";
      if (promptText.includes("Produce a tailored CV JSON")) {
        text = JSON.stringify({
          headline: "Senior Backend Engineer",
          summary: "Tailored summary highlighting TypeScript and PostgreSQL.",
          experience: [
            {
              title: "Backend Engineer",
              organization: "Mid-size software company",
              period: "Jan 2022 to Present",
              location: "Remote",
              bullets: ["Built reliable APIs with TypeScript and PostgreSQL"],
            },
          ],
          skills: ["TypeScript", "PostgreSQL"],
          education: [{ degree: "M.Sc. Computer Science", institution: "Technical University", period: "2018 to 2020" }],
          languages: [{ language: "English", proficiency: "fluent" }],
          changeSummary: "Emphasized backend API and database work.",
        });
      } else if (promptText.includes("Write a tailored cover letter")) {
        text = JSON.stringify({
          subject: "Application: Role #7 ($100k impact)",
          recipientLines: ["Hiring Team", "Hiring Company"],
          paragraphs: [
            {
              type: "paragraph",
              text: "I reduced infrastructure spend by $12,000/yr on project #7 using TypeScript and PostgreSQL.",
            },
            {
              type: "bullet_list",
              items: ["Safe literal # and $ characters", "Consistent with approved profile"],
            },
          ],
          changeSummary: "Initial tailored cover letter draft.",
        });
      } else if (promptText.includes("Cross-check the provided draft(s)")) {
        text = JSON.stringify({
          findings: [
            {
              severity: "warning",
              category: "dates",
              summary: "Check start month alignment between profile and CV.",
              cvExcerpt: "2022-01 – Present",
              coverLetterExcerpt: "",
              profileEvidence: "2022-02 – Present",
            },
          ],
        });
      }

      return {
        outcome: "ok",
        text,
        finishReason: "STOP",
        usage: { promptTokens: 100, cachedInputTokens: 0, outputTokens: 80, thinkingTokens: 0, totalTokens: 180 },
      };
    },
  };

  before(async () => {
    const pool = getPool();
    const accountA = await createFictionalAccount("fictional-doc-owner-a", "doc.a@example.test", { role: "member" });
    const accountB = await createFictionalAccount("fictional-doc-owner-b", "doc.b@example.test", { role: "member" });
    const accRes = await pool.query<{ id: number }>(
      `SELECT id FROM accounts WHERE username = $1`,
      [accountA.username],
    );
    accountAId = accRes.rows[0]!.id;
    accountACookie = await signIn(accountA.username, accountA.password);
    accountBCookie = await signIn(accountB.username, accountB.password);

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

    const encKey = encryptSecret("AIzaSyFictionalDocsKey00000000000000", masterKey, "gemini-api-key", GEMINI_KEY_AAD);
    await pool.query(
      `UPDATE app_ai_settings
       SET gemini_api_key_ciphertext = $1,
           gemini_api_key_iv = $2,
           gemini_api_key_tag = $3,
           gemini_api_key_updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [encKey.ciphertext, encKey.iv, encKey.tag],
    );
    await pool.query(
      `INSERT INTO model_prices (
         model_id, display_name, supports_assessment, supports_drafting,
         input_usd_per_million, cached_input_usd_per_million, output_usd_per_million
       )
       VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', true, true, 0.15, 0.0375, 0.60)
       ON CONFLICT (model_id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO profiles (account_id, display_name, contact_email, phone, street_address, city, country)
       VALUES ($1, 'Aino Secretname', 'secret.contact@example.test', '+358 40 999 8888', 'Secret Street 42', 'Helsinki', 'Finland')
       ON CONFLICT (account_id) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         contact_email = EXCLUDED.contact_email,
         phone = EXCLUDED.phone,
         street_address = EXCLUDED.street_address`,
      [accountAId],
    );
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, assessment_model, drafting_model, preview_before_send)
       VALUES ($1, 'gemini-2.5-flash', 'gemini-2.5-flash', false)
       ON CONFLICT (account_id) DO UPDATE SET drafting_model = 'gemini-2.5-flash', preview_before_send = false`,
      [accountAId],
    );
    await pool.query(
      `INSERT INTO career_facts (
         account_id, category, title, organization, summary, start_month, confirmed, confirmed_at
       )
       VALUES ($1, 'experience', 'Backend Engineer', 'Example Oy', 'Built APIs with TypeScript and PostgreSQL.', '2022-02', true, CURRENT_TIMESTAMP)`,
      [accountAId],
    );

    const pEn = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text, company_name, position_title)
       VALUES ($1, 'We are looking for a strong software developer to join our team. You will build APIs with TypeScript and PostgreSQL.', 'Example Corp', 'Backend Developer')
       RETURNING id`,
      [accountAId],
    );
    postingEnId = pEn.rows[0]!.id;

    const pReview = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text)
       VALUES ($1, 'We are seeking an engineer for our backend team. Experience with databases required.')
       RETURNING id`,
      [accountAId],
    );
    postingReviewId = pReview.rows[0]!.id;
    await pool.query(
      `INSERT INTO posting_assessments (posting_id, owner_id, outcome, skills_status, interests_status, practical_status, evidence_fingerprint)
       VALUES ($1, $2, 'needs_review', 'uncertain', 'pass', 'pass', $3)`,
      [postingReviewId, accountAId, randomBytes(32)],
    );

    const pAmb = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text)
       VALUES ($1, 'the and ja on team tiimi')
       RETURNING id`,
      [accountAId],
    );
    postingAmbiguousId = pAmb.rows[0]!.id;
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

  it("enforces needs_review acknowledgement and ambiguous language 409 guards", async () => {
    const reviewRes = await fetch(`${origin}/api/postings/${postingReviewId}/documents/generate`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({ target: "cv" }),
    });
    assert.equal(reviewRes.status, 409);
    const reviewBody = (await reviewRes.json()) as { code?: string };
    assert.equal(reviewBody.code, "REVIEW_ACKNOWLEDGEMENT_REQUIRED");

    const ambRes = await fetch(`${origin}/api/postings/${postingAmbiguousId}/documents/generate`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({ target: "cv" }),
    });
    assert.equal(ambRes.status, 409);
    const ambBody = (await ambRes.json()) as { code?: string };
    assert.equal(ambBody.code, "LANGUAGE_REQUIRED");
  });

  it("runs generate-both chaining, redacts contact PII, checks consistency, edits, approves, templates, renders PDF, and isolates accounts", async () => {
    const pool = getPool();
    // Pause live app worker dispatch via preview_before_send when verifying HTTP 202 enqueue.
    await pool.query(
      `UPDATE account_ai_settings SET preview_before_send = true WHERE account_id = $1`,
      [accountAId],
    );
    const genRes = await fetch(`${origin}/api/postings/${postingEnId}/documents/generate`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({ target: "both" }),
    });
    assert.equal(genRes.status, 202);
    const genBody = (await genRes.json()) as { queuedJobIds: number[] };
    assert.equal(genBody.queuedJobIds.length, 1);

    // Cancel HTTP-queued job so the live server worker never races with our mock-Gemini worker.
    await pool.query(
      `UPDATE background_jobs SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [genBody.queuedJobIds[0]],
    );
    await pool.query(
      `UPDATE account_ai_settings SET preview_before_send = false WHERE account_id = $1`,
      [accountAId],
    );

    await enqueueDraftingJob(pool, {
      ownerId: accountAId,
      postingId: postingEnId,
      jobType: "cv_draft",
      inputPayload: { language: "en", writingStyle: "direct_and_concise", chainCoverLetter: true },
    });

    const worker = new BackgroundWorker({
      pool,
      gatewayDeps: { pool, geminiClient: mockGeminiClient, masterKey },
    });

    // Drain cv_draft -> chained cover_letter_draft -> chained consistency_check
    for (let i = 0; i < 6; i += 1) {
      const processed = await worker.processNextJob();
      if (!processed) break;
    }

    // Verify contact PII never left the server in any prompt
    if (capturedPrompts.length < 3) {
      const jobsRes = await pool.query<{ job_type: string; status: string; error_message: string | null }>(
        `SELECT job_type, status, error_message FROM background_jobs WHERE owner_id = $1 ORDER BY id`,
        [accountAId],
      );
      assert.fail(`Expected >= 3 AI prompts, got ${capturedPrompts.length}. Jobs: ${JSON.stringify(jobsRes.rows)}`);
    }
    for (const prompt of capturedPrompts) {
      assert.ok(!prompt.includes("secret.contact@example.test"), "contact email leaked to AI prompt");
      assert.ok(!prompt.includes("+358 40 999 8888"), "phone leaked to AI prompt");
      assert.ok(!prompt.includes("Secret Street 42"), "street address leaked to AI prompt");
    }

    const docs = await listDocumentsForPosting(pool, accountAId, postingEnId);
    const cvDoc = docs.find((d) => d.docType === "cv");
    const letterDoc = docs.find((d) => d.docType === "cover_letter");
    assert.ok(cvDoc && cvDoc.currentVersion && cvDoc.baselineVersion);
    assert.ok(letterDoc && letterDoc.currentVersion);
    assert.equal(cvDoc.baselineVersion.source, "base_profile");
    assert.equal(cvDoc.currentVersion.source, "ai_draft");
    assert.ok(cvDoc.cvDiff?.hasChanges);
    assert.equal(cvDoc.consistencyStatus, "conflicts");
    assert.equal(cvDoc.consistencyFindings.length, 1);

    // Layout-only edit must NOT trigger a consistency_check
    const layoutEditRes = await fetch(`${origin}/api/documents/${letterDoc.id}/versions`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: letterDoc.currentVersion.content,
        layout: { fontFamily: "serif", fontSizePt: 11, accentColorHex: "#102a43" },
      }),
    });
    assert.equal(layoutEditRes.status, 201);
    const layoutEditBody = (await layoutEditRes.json()) as { wordingChanged: boolean; consistencyJobId: number | null };
    assert.equal(layoutEditBody.wordingChanged, false);
    assert.equal(layoutEditBody.consistencyJobId, null);

    // Wording edit MUST trigger a consistency_check
    const letterBefore = await loadDocumentById(pool, accountAId, letterDoc.id);
    assert.ok(letterBefore?.currentVersion);
    const nextContent = {
      ...(letterBefore.currentVersion.content as { dateText: string | null; recipientLines: string[]; subject: string | null; blocks: unknown[] }),
      subject: "Updated subject #7 ($12k saved)",
    };
    const wordingEditRes = await fetch(`${origin}/api/documents/${letterDoc.id}/versions`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: nextContent,
        layout: letterBefore.currentVersion.layout,
      }),
    });
    assert.equal(wordingEditRes.status, 201);
    const wordingEditBody = (await wordingEditRes.json()) as { wordingChanged: boolean; consistencyJobId: number | null; document: { currentVersionId: number } };
    assert.equal(wordingEditBody.wordingChanged, true);
    assert.ok(typeof wordingEditBody.consistencyJobId === "number");

    // Approve CV draft updates last_reviewed_version_id
    const approveRes = await fetch(`${origin}/api/documents/${cvDoc.id}/approve`, {
      method: "POST",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(approveRes.status, 200);
    const approveBody = (await approveRes.json()) as { document: { lastReviewedVersionId: number; currentVersionId: number } };
    assert.equal(approveBody.document.lastReviewedVersionId, approveBody.document.currentVersionId);

    // Default template update + read
    const tplPut = await fetch(`${origin}/api/document-templates/cv`, {
      method: "PUT",
      headers: { Origin: origin, Cookie: accountACookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        fontFamily: "serif",
        fontSizePt: 10.5,
        accentColorHex: "#102a43",
        writingStyle: "formal",
      }),
    });
    assert.equal(tplPut.status, 200);
    const tplGet = await fetch(`${origin}/api/document-templates`, {
      headers: { Cookie: accountACookie },
    });
    assert.equal(tplGet.status, 200);
    const tplBody = (await tplGet.json()) as { templates: { cv: { fontFamily: string; writingStyle: string } } };
    assert.equal(tplBody.templates.cv.fontFamily, "serif");
    assert.equal(tplBody.templates.cv.writingStyle, "formal");

    // PDF preview (inline) and download (attachment) via real document-sandbox
    const inlinePdf = await fetch(
      `${origin}/api/documents/${letterDoc.id}/versions/${wordingEditBody.document.currentVersionId}/pdf`,
      { headers: { Cookie: accountACookie } },
    );
    assert.equal(inlinePdf.status, 200);
    assert.equal(inlinePdf.headers.get("content-type"), "application/pdf");
    assert.match(inlinePdf.headers.get("content-disposition") ?? "", /^inline;/);
    assert.equal(inlinePdf.headers.get("cache-control"), "no-store");
    assert.equal(inlinePdf.headers.get("x-content-type-options"), "nosniff");
    const pdfBuf = Buffer.from(await inlinePdf.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");

    const dlPdf = await fetch(
      `${origin}/api/documents/${letterDoc.id}/versions/${wordingEditBody.document.currentVersionId}/pdf?download=1`,
      { headers: { Cookie: accountACookie } },
    );
    assert.equal(dlPdf.status, 200);
    assert.match(dlPdf.headers.get("content-disposition") ?? "", /^attachment;/);

    // Cross-account isolation: Account B gets 404 on Account A's posting docs and PDF
    const crossDocs = await fetch(`${origin}/api/postings/${postingEnId}/documents`, {
      headers: { Cookie: accountBCookie },
    });
    assert.equal(crossDocs.status, 404);
    const crossPdf = await fetch(
      `${origin}/api/documents/${letterDoc.id}/versions/${wordingEditBody.document.currentVersionId}/pdf`,
      { headers: { Cookie: accountBCookie } },
    );
    assert.equal(crossPdf.status, 404);
  });
});
