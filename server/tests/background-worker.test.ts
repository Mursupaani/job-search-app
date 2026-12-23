import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { encryptSecret, GEMINI_KEY_AAD } from "../src/ai-crypto.ts";
import {
  confirmAiRequest,
  getAiRequestState,
  initiateAiRequestSend,
  recoverStaleDispatchingRequests,
  resolveAiRequestSpans,
} from "../src/ai-gateway.ts";
import { BackgroundWorker, recoverInterruptedBackgroundJobs } from "../src/background-worker.ts";
import { closePool, getPool } from "../src/db.ts";
import type { GeminiClient, GeminiGenerateRequest } from "../src/gemini-client.ts";

describe("BackgroundWorker and startup recovery", () => {
  const pool = getPool();
  const masterKey = randomBytes(32);
  let ownerId: number;
  let capturedPrompts: string[] = [];
  let mockResponseText = "";

  const mockGeminiClient: GeminiClient = {
    async listSupportedModels() {
      return { ok: true, models: [] };
    },
    async generateContent(_apiKey: string, input: GeminiGenerateRequest) {
      capturedPrompts.push(
        input.contents.map((c) => c.parts.map((p) => p.text).join("")).join("\n"),
      );
      return {
        outcome: "ok",
        text: mockResponseText,
        finishReason: "STOP",
        usage: {
          promptTokens: 120,
          cachedInputTokens: 0,
          outputTokens: 80,
          thinkingTokens: 0,
          totalTokens: 200,
        },
      };
    },
  };

  before(async () => {
    const encryptedKey = encryptSecret("AIzaSyFictionalTestKey00000000000000", masterKey, "gemini-api-key", GEMINI_KEY_AAD);
    await pool.query(
      `UPDATE app_ai_settings
       SET gemini_api_key_ciphertext = $1,
           gemini_api_key_iv = $2,
           gemini_api_key_tag = $3,
           gemini_api_key_updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [encryptedKey.ciphertext, encryptedKey.iv, encryptedKey.tag],
    );
    await pool.query(
      `INSERT INTO model_prices (
         model_id, display_name, supports_assessment, supports_drafting,
         input_usd_per_million, cached_input_usd_per_million, output_usd_per_million
       )
       VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', true, true, 0.15, 0.0375, 0.60)
       ON CONFLICT (model_id) DO NOTHING`,
    );

    const accRes = await pool.query<{ id: number }>(
      "INSERT INTO accounts DEFAULT VALUES RETURNING id",
    );
    ownerId = accRes.rows[0].id;
    await pool.query(
      `INSERT INTO profiles (account_id, display_name, contact_email, phone)
       VALUES ($1, 'Aino Esimerkki', 'aino.secret@example.test', '+358 40 123 4567')`,
      [ownerId],
    );
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, assessment_model, preview_before_send)
       VALUES ($1, 'gemini-2.5-flash', false)`,
      [ownerId],
    );
    await pool.query(
      `INSERT INTO skills (account_id, name, category, source, confirmed, confirmed_at)
       VALUES ($1, 'TypeScript', 'technical', 'manual', true, CURRENT_TIMESTAMP)`,
      [ownerId],
    );
  });

  after(async () => {
    await closePool();
  });

  it("processes a queued posting_assessment job end-to-end with preview OFF", async () => {
    capturedPrompts = [];
    mockResponseText = JSON.stringify({
      postingIsComplete: true,
      summary: "TypeScript API role.",
      companyName: "Northwind Oy",
      positionTitle: "Developer",
      location: "Helsinki",
      workArrangement: "remote",
      salaryRange: "4500 EUR/month",
      contractType: "permanent",
      publicationDate: "2026-12-01",
      applicationDeadlineDate: "2027-01-10",
      hintsAtUnstatedBenefits: false,
      benefits: [{ name: "Sports benefit", condition: null }],
      unseenPostedBenefits: [],
      skills: [{ name: "TypeScript", importance: "essential", match: "full" }],
      preferenceRatings: [],
    });

    const pRes = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text) VALUES ($1, 'Seeking TypeScript dev.') RETURNING id`,
      [ownerId],
    );
    const postingId = pRes.rows[0].id;

    const jRes = await pool.query<{ id: number }>(
      `INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
       VALUES ($1, 'posting_assessment', $2, 'queued') RETURNING id`,
      [ownerId, postingId],
    );
    const jobId = jRes.rows[0].id;

    const worker = new BackgroundWorker({
      pool,
      gatewayDeps: { pool, geminiClient: mockGeminiClient, masterKey },
    });
    const processed = await worker.processNextJob();
    assert.equal(processed, true);

    const jobRow = await pool.query<{ status: string }>(
      "SELECT status FROM background_jobs WHERE id = $1",
      [jobId],
    );
    assert.equal(jobRow.rows[0].status, "succeeded");

    const assessment = await pool.query<{ outcome: string; skills_value: string }>(
      "SELECT outcome, skills_value::text FROM posting_assessments WHERE posting_id = $1",
      [postingId],
    );
    assert.equal(assessment.rows[0].outcome, "match");
    assert.equal(Number(assessment.rows[0].skills_value), 1);
  });

  it("pauses on awaiting_user when preview is ON and dispatches only after Send + Confirm", async () => {
    await pool.query(
      "UPDATE account_ai_settings SET preview_before_send = true WHERE account_id = $1",
      [ownerId],
    );
    capturedPrompts = [];

    const pRes = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text) VALUES ($1, 'Preview test posting.') RETURNING id`,
      [ownerId],
    );
    const postingId = pRes.rows[0].id;
    const jRes = await pool.query<{ id: number }>(
      `INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
       VALUES ($1, 'posting_assessment', $2, 'queued') RETURNING id`,
      [ownerId, postingId],
    );
    const jobId = jRes.rows[0].id;

    const deps = { pool, geminiClient: mockGeminiClient, masterKey };
    const worker = new BackgroundWorker({ pool, gatewayDeps: deps });
    await worker.processNextJob();

    const paused = await pool.query<{ status: string; ai_request_attempt_id: string }>(
      "SELECT status, ai_request_attempt_id FROM background_jobs WHERE id = $1",
      [jobId],
    );
    assert.equal(paused.rows[0].status, "awaiting_user");
    assert.equal(capturedPrompts.length, 0);

    const sendRes = await initiateAiRequestSend(ownerId, paused.rows[0].ai_request_attempt_id, deps);
    assert.equal(sendRes.ok, true);
    if (!sendRes.ok) return;

    const confirmRes = await confirmAiRequest(
      ownerId,
      paused.rows[0].ai_request_attempt_id,
      sendRes.state.payloadHashHex!,
      sendRes.state.confirmNonce!,
      deps,
    );
    assert.equal(confirmRes.ok, true);

    await pool.query(
      "UPDATE background_jobs SET status = 'ready_to_dispatch', run_after = CURRENT_TIMESTAMP WHERE id = $1",
      [jobId],
    );
    await worker.processNextJob();

    const done = await pool.query<{ status: string }>(
      "SELECT status FROM background_jobs WHERE id = $1",
      [jobId],
    );
    assert.equal(done.rows[0].status, "succeeded");
    assert.equal(capturedPrompts.length, 1);

    await pool.query(
      "UPDATE account_ai_settings SET preview_before_send = false WHERE account_id = $1",
      [ownerId],
    );
  });

  it("recovers stale dispatching jobs to unconfirmed without auto-retrying", async () => {
    const attemptId = randomUUID();
    await pool.query(
      `INSERT INTO ai_requests (
         attempt_id, account_id, task_type, model_id, billing_month, status,
         max_output_tokens, estimated_input_tokens, dispatched_at, lease_expires_at
       )
       VALUES ($1, $2, 'posting_assessment', 'gemini-2.5-flash', '2026-12', 'dispatching', 1024, 100, CURRENT_TIMESTAMP - INTERVAL '5 minutes', CURRENT_TIMESTAMP - INTERVAL '1 minute')`,
      [attemptId, ownerId],
    );
    const pRes = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text) VALUES ($1, 'Crash recovery posting.') RETURNING id`,
      [ownerId],
    );
    const jRes = await pool.query<{ id: number }>(
      `INSERT INTO background_jobs (owner_id, job_type, posting_id, status, ai_request_attempt_id)
       VALUES ($1, 'posting_assessment', $2, 'dispatching', $3) RETURNING id`,
      [ownerId, pRes.rows[0].id, attemptId],
    );

    await recoverStaleDispatchingRequests(pool, true);
    await recoverInterruptedBackgroundJobs(pool);

    const jobRow = await pool.query<{ status: string }>(
      "SELECT status FROM background_jobs WHERE id = $1",
      [jRes.rows[0].id],
    );
    assert.equal(jobRow.rows[0].status, "unconfirmed");
  });

  it("runs cv_extract with PII redaction and saves unconfirmed rows with extraction_note", async () => {
    capturedPrompts = [];
    mockResponseText = JSON.stringify({
      skills: [
        { name: "React", category: "technical", proficiency: "Strong", extractionNote: "Inferred from bullet points." },
      ],
      facts: [
        {
          category: "experience",
          title: "Frontend Developer",
          organization: "Fictional Studio",
          summary: "Built accessible React dashboards.",
          startMonth: "2023-01",
          endMonth: "2024-06",
          skillNames: ["React", "TypeScript"],
          extractionNote: "Check exact end month in original PDF.",
        },
      ],
    });

    const jRes = await pool.query<{ id: number }>(
      `INSERT INTO background_jobs (owner_id, job_type, status, input_payload)
       VALUES ($1, 'cv_extract', 'queued', $2::jsonb) RETURNING id`,
      [
        ownerId,
        JSON.stringify({
          text: "Aino Esimerkki\naino.secret@example.test\n+358 40 123 4567\nFrontend Developer 2023-01 - 2024-06\nReact, TypeScript",
        }),
      ],
    );

    const deps = { pool, geminiClient: mockGeminiClient, masterKey };
    const worker = new BackgroundWorker({ pool, gatewayDeps: deps });
    await worker.processNextJob();

    const paused = await pool.query<{ status: string; ai_request_attempt_id: string }>(
      "SELECT status, ai_request_attempt_id FROM background_jobs WHERE id = $1",
      [jRes.rows[0].id],
    );
    if (paused.rows[0].status === "awaiting_user") {
      const state = await getAiRequestState(ownerId, paused.rows[0].ai_request_attempt_id, deps);
      assert.equal(state?.status, "needs_clean_excerpt");
      const resolutions = (state?.uncertainSpans ?? []).map((span) => ({
        spanId: span.id,
        action: "remove" as const,
      }));
      const resolved = await resolveAiRequestSpans(
        ownerId,
        paused.rows[0].ai_request_attempt_id,
        resolutions,
        deps,
      );
      assert.equal(resolved.ok, true);
      await pool.query(
        "UPDATE background_jobs SET status = 'ready_to_dispatch', run_after = CURRENT_TIMESTAMP WHERE id = $1",
        [jRes.rows[0].id],
      );
      await worker.processNextJob();
    }

    const jobRow = await pool.query<{ status: string }>(
      "SELECT status FROM background_jobs WHERE id = $1",
      [jRes.rows[0].id],
    );
    assert.equal(jobRow.rows[0].status, "succeeded");
    assert.equal(capturedPrompts.length, 1);
    assert.doesNotMatch(capturedPrompts[0], /aino\.secret@example\.test/);
    assert.doesNotMatch(capturedPrompts[0], /Aino Esimerkki/);

    const factRow = await pool.query<{ confirmed: boolean; source: string; extraction_note: string | null }>(
      "SELECT confirmed, source, extraction_note FROM career_facts WHERE account_id = $1 AND title = 'Frontend Developer'",
      [ownerId],
    );
    assert.equal(factRow.rows[0].confirmed, false);
    assert.equal(factRow.rows[0].source, "cv_extract");
    assert.match(factRow.rows[0].extraction_note ?? "", /end month/i);
  });

  it("ensures two concurrent workers execute one due job only once", async () => {
    capturedPrompts = [];
    mockResponseText = JSON.stringify({
      postingIsComplete: true,
      benefits: [],
      skills: [{ name: "TypeScript", importance: "essential", match: "full" }],
      preferenceRatings: [],
    });

    const pRes = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text) VALUES ($1, 'Concurrent claim test.') RETURNING id`,
      [ownerId],
    );
    await pool.query(
      `INSERT INTO background_jobs (owner_id, job_type, posting_id, status)
       VALUES ($1, 'posting_assessment', $2, 'queued')`,
      [ownerId, pRes.rows[0].id],
    );

    const deps = { pool, geminiClient: mockGeminiClient, masterKey };
    const w1 = new BackgroundWorker({ pool, gatewayDeps: deps });
    const w2 = new BackgroundWorker({ pool, gatewayDeps: deps });
    const results = await Promise.all([w1.processNextJob(), w2.processNextJob()]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(capturedPrompts.length, 1);
  });
});
