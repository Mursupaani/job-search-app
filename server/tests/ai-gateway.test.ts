import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import {
  bootstrapGeminiApiKeyFromEnv,
  encryptSecret,
  GEMINI_KEY_AAD,
} from "../src/ai-crypto.ts";
import {
  cancelAiRequest,
  claimAndDispatchById,
  confirmAiRequest,
  createAiRequest,
  getAiRequestState,
  getDecryptedGeminiApiKey,
  initiateAiRequestSend,
  recheckQueuedRequests,
  recoverStaleDispatchingRequests,
  resolveAiRequestSpans,
  updatePreviewPromptText,
} from "../src/ai-gateway.ts";
import {
  deleteAccountAiCarryover,
  getAccountMonthlyUsage,
  getHelsinkiBillingMonth,
  pruneExpiredAiRequests,
  reconcileDeletedAccountReservation,
} from "../src/ai-limits.ts";
import type { GeminiClient } from "../src/gemini-client.ts";

function makePool() {
  return new Pool({ max: 6, connectionTimeoutMillis: 5000 });
}

async function createAccount(pool: Pool, role: "admin" | "member" = "member"): Promise<number> {
  const res = await pool.query<{ id: number }>(
    "INSERT INTO accounts (role) VALUES ($1) RETURNING id",
    [role],
  );
  return res.rows[0].id;
}

async function storeTestGeminiKey(pool: Pool, masterKey: Buffer, key = "fictional-gemini-key"): Promise<void> {
  const env = encryptSecret(key, masterKey, "gemini-api-key", GEMINI_KEY_AAD);
  await pool.query(
    `UPDATE app_ai_settings
     SET gemini_api_key_ciphertext = $1,
         gemini_api_key_iv = $2,
         gemini_api_key_tag = $3,
         gemini_api_key_updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [env.ciphertext, env.iv, env.tag],
  );
}

test("bootstrapGeminiApiKeyFromEnv writes once and never overwrites an existing DB key", async () => {
  const pool = makePool();
  const masterKey = randomBytes(32);
  const envKeyHex = masterKey.toString("hex");
  try {
    // Clear key first.
    await pool.query(
      `UPDATE app_ai_settings
       SET gemini_api_key_ciphertext = NULL, gemini_api_key_iv = NULL,
           gemini_api_key_tag = NULL, gemini_api_key_updated_at = NULL
       WHERE id = 1`,
    );

    const first = await bootstrapGeminiApiKeyFromEnv(pool, {
      AI_KEY_ENCRYPTION_KEY: envKeyHex,
      GEMINI_API_KEY: "fictional-initial-key",
    });
    assert.equal(first, "bootstrapped");
    assert.equal(await getDecryptedGeminiApiKey(pool, masterKey), "fictional-initial-key");

    const second = await bootstrapGeminiApiKeyFromEnv(pool, {
      AI_KEY_ENCRYPTION_KEY: envKeyHex,
      GEMINI_API_KEY: "fictional-other-key",
    });
    assert.equal(second, "already_configured");
    assert.equal(await getDecryptedGeminiApiKey(pool, masterKey), "fictional-initial-key");
  } finally {
    await pool.end();
  }
});

test("Send -> Confirm binding survives reload, invalidates on edit, and dispatches at most once across 2 workers", async () => {
  const pool = makePool();
  const masterKey = randomBytes(32);
  let providerCalls = 0;

  const mockGemini: GeminiClient = {
    listSupportedModels: async () => ({ ok: true, models: [] }),
    generateContent: async () => {
      providerCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        outcome: "ok",
        text: "OK",
        finishReason: "STOP",
        usage: {
          promptTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 2,
          thinkingTokens: 3,
          totalTokens: 25,
        },
      };
    },
  };

  try {
    await storeTestGeminiKey(pool, masterKey);
    await pool.query(
      `INSERT INTO model_prices (model_id, display_name, input_usd_per_million, cached_input_usd_per_million, output_usd_per_million)
       VALUES ('gemini-2.5-flash', 'Gemini 2.5 Flash', 0.30, 0.03, 2.50)
       ON CONFLICT (model_id) DO UPDATE SET
         input_usd_per_million = EXCLUDED.input_usd_per_million,
         cached_input_usd_per_million = EXCLUDED.cached_input_usd_per_million,
         output_usd_per_million = EXCLUDED.output_usd_per_million`,
    );
    await pool.query(
      `INSERT INTO exchange_rates (rate_date, usd_per_eur)
       VALUES (CURRENT_DATE, 1.150000)
       ON CONFLICT (rate_date) DO UPDATE SET usd_per_eur = EXCLUDED.usd_per_eur`,
    );

    const accountId = await createAccount(pool);
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, assessment_model, preview_before_send)
       VALUES ($1, 'gemini-2.5-flash', true)`,
      [accountId],
    );

    const created = await createAiRequest(
      {
        accountId,
        taskType: "gateway_test",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Reply ok.",
        promptText: "Ping connectivity check.",
        maxOutputTokens: 16,
      },
      { pool, masterKey },
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const attemptId = created.state.attemptId;
    assert.equal(created.state.status, "awaiting_preview");

    // Simulate restart before confirmation: must make ZERO provider calls and reload preview.
    const reloaded = await getAiRequestState(accountId, attemptId, { pool, masterKey });
    assert.equal(reloaded?.status, "awaiting_preview");
    assert.equal(reloaded?.redactedPreview?.promptText, "Ping connectivity check.");
    const skippedBeforeConfirm = await claimAndDispatchById(attemptId, {
      pool,
      masterKey,
      geminiClient: mockGemini,
    });
    assert.equal(skippedBeforeConfirm, null);
    assert.equal(providerCalls, 0);

    // Step 1: Send mints confirmNonce.
    const sent = await initiateAiRequestSend(accountId, attemptId, { pool, masterKey });
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    assert.equal(sent.state.status, "awaiting_confirm");
    assert.ok(sent.state.confirmNonce);
    assert.ok(sent.state.payloadHashHex);

    // Content change invalidates Send/Confirm binding!
    const edited = await updatePreviewPromptText(
      accountId,
      attemptId,
      "Ping connectivity check updated.",
      { pool, masterKey },
    );
    assert.equal(edited.ok, true);
    if (!edited.ok) return;
    assert.equal(edited.state.status, "awaiting_preview");

    const staleConfirm = await confirmAiRequest(
      accountId,
      attemptId,
      sent.state.payloadHashHex,
      sent.state.confirmNonce,
      { pool },
    );
    assert.equal(staleConfirm.ok, false);

    // Re-run Send -> Confirm on updated content.
    const sentAgain = await initiateAiRequestSend(accountId, attemptId, { pool, masterKey });
    assert.equal(sentAgain.ok, true);
    if (!sentAgain.ok || !sentAgain.state.payloadHashHex || !sentAgain.state.confirmNonce) return;

    const confirmed = await confirmAiRequest(
      accountId,
      attemptId,
      sentAgain.state.payloadHashHex,
      sentAgain.state.confirmNonce,
      { pool },
    );
    assert.equal(confirmed.ok, true);

    // Two concurrent workers race to dispatch the single confirmed request.
    const [w1, w2] = await Promise.all([
      claimAndDispatchById(attemptId, { pool, masterKey, geminiClient: mockGemini }),
      claimAndDispatchById(attemptId, { pool, masterKey, geminiClient: mockGemini }),
    ]);
    assert.equal(providerCalls, 1);
    const winner = w1 ?? w2;
    assert.equal(winner?.status, "succeeded");
    assert.equal(winner?.totalTokens, 25);

    // Staged ciphertext MUST be wiped after completion.
    const rawRow = await pool.query<{ staged_payload_ciphertext: Buffer | null }>(
      "SELECT staged_payload_ciphertext FROM ai_requests WHERE attempt_id = $1",
      [attemptId],
    );
    assert.equal(rawRow.rows[0]?.staged_payload_ciphertext, null);
  } finally {
    await pool.end();
  }
});

test("atomic caps block concurrent overspend, keep unconfirmed reservations, carry over deleted accounts, and prune 30d logs", async () => {
  const pool = makePool();
  const masterKey = randomBytes(32);
  const mockSlowOk: GeminiClient = {
    listSupportedModels: async () => ({ ok: true, models: [] }),
    generateContent: async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        outcome: "ambiguous_unconfirmed",
        errorCode: "REQUEST_TIMEOUT",
      };
    },
  };

  try {
    await storeTestGeminiKey(pool, masterKey);
    const accountId = await createAccount(pool);
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, preview_before_send, monthly_token_limit)
       VALUES ($1, false, 60)`,
      [accountId],
    );

    // Two requests each reserving ~40-50 tokens cannot both fit under a 60-token limit.
    const r1 = await createAiRequest(
      {
        accountId,
        taskType: "gateway_test",
        modelId: "gemini-2.5-flash",
        systemInstruction: "ok",
        promptText: "First",
        maxOutputTokens: 20,
      },
      { pool, masterKey },
    );
    const r2 = await createAiRequest(
      {
        accountId,
        taskType: "gateway_test",
        modelId: "gemini-2.5-flash",
        systemInstruction: "ok",
        promptText: "Second",
        maxOutputTokens: 20,
      },
      { pool, masterKey },
    );
    assert.equal(r1.ok && r2.ok, true);
    if (!r1.ok || !r2.ok) return;

    const [d1, d2] = await Promise.all([
      claimAndDispatchById(r1.state.attemptId, { pool, masterKey, geminiClient: mockSlowOk }),
      claimAndDispatchById(r2.state.attemptId, { pool, masterKey, geminiClient: mockSlowOk }),
    ]);

    const statuses = [d1?.status, d2?.status].sort();
    assert.deepEqual(statuses, ["queued_budget", "unconfirmed"]);

    const usage = await getAccountMonthlyUsage(pool, accountId);
    assert.equal(usage.unconfirmedCount, 1);
    assert.ok(BigInt(usage.reservedAndUnconfirmedTokens) > 0n);

    // Cancel the queued request -> staged payload wiped.
    const queuedId = d1?.status === "queued_budget" ? r1.state.attemptId : r2.state.attemptId;
    const cancelled = await cancelAiRequest(accountId, queuedId, { pool });
    assert.equal(cancelled.ok, true);

    // Stale dispatching recovery moves to unconfirmed.
    await recoverStaleDispatchingRequests(pool, true);

    // Deleting account carries unconfirmed reservation to deleted_account_reservations without account_id.
    const unconfirmedId = d1?.status === "unconfirmed" ? r1.state.attemptId : r2.state.attemptId;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await deleteAccountAiCarryover(client, accountId);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const delRes = await pool.query<{ attempt_id: string; billing_month: string }>(
      "SELECT attempt_id, billing_month FROM deleted_account_reservations WHERE attempt_id = $1",
      [unconfirmedId],
    );
    assert.equal(delRes.rows.length, 1);
    assert.equal(delRes.rows[0].billing_month, getHelsinkiBillingMonth());

    // Reconcile the deleted-account reservation exactly once.
    const recClient = await pool.connect();
    try {
      await recClient.query("BEGIN");
      const firstRec = await reconcileDeletedAccountReservation(recClient, unconfirmedId, {
        promptTokens: 10,
        cachedInputTokens: 0,
        outputTokens: 5,
        thinkingTokens: 0,
      });
      const secondRec = await reconcileDeletedAccountReservation(recClient, unconfirmedId, {
        promptTokens: 10,
        cachedInputTokens: 0,
        outputTokens: 5,
        thinkingTokens: 0,
      });
      await recClient.query("COMMIT");
      assert.equal(firstRec, true);
      assert.equal(secondRec, false);
    } finally {
      recClient.release();
    }

    // recheckQueuedRequests resets a queued_budget request back to confirmed while keeping confirmed_hash.
    const requeueAccount = await createAccount(pool);
    const requeueReq = await createAiRequest(
      {
        accountId: requeueAccount,
        taskType: "gateway_test",
        modelId: "gemini-2.5-flash",
        systemInstruction: "ok",
        promptText: "Queued test",
        maxOutputTokens: 16,
        requiresPreviewOverride: true,
      },
      { pool, masterKey },
    );
    assert.equal(requeueReq.ok, true);
    if (!requeueReq.ok) return;
    const rqSent = await initiateAiRequestSend(requeueAccount, requeueReq.state.attemptId, { pool, masterKey });
    assert.equal(rqSent.ok, true);
    if (!rqSent.ok || !rqSent.state.payloadHashHex || !rqSent.state.confirmNonce) return;
    await confirmAiRequest(
      requeueAccount,
      requeueReq.state.attemptId,
      rqSent.state.payloadHashHex,
      rqSent.state.confirmNonce,
      { pool },
    );
    await pool.query(
      "UPDATE ai_requests SET status = 'queued_budget', block_reason = 'account_token_limit' WHERE attempt_id = $1",
      [requeueReq.state.attemptId],
    );
    const requeued = await recheckQueuedRequests(pool, {
      accountId: requeueAccount,
      queueStatuses: ["queued_budget"],
    });
    assert.equal(requeued, 1);
    const rqState = await getAiRequestState(requeueAccount, requeueReq.state.attemptId, { pool, masterKey });
    assert.equal(rqState?.status, "confirmed");
    assert.equal(rqState?.confirmedHashHex, rqSent.state.payloadHashHex);

    // 30-day metadata pruning removes expired rows.
    const expiredAccount = await createAccount(pool);
    await pool.query(
      `INSERT INTO ai_requests (
         attempt_id, account_id, task_type, model_id, billing_month, status,
         max_output_tokens, estimated_input_tokens, expires_at
       ) VALUES (
         '00000000-0000-4000-8000-999999999999', $1, 'gateway_test', 'gemini-2.5-flash',
         '2026-11', 'succeeded', 16, 10, CURRENT_TIMESTAMP - INTERVAL '1 day'
       )`,
      [expiredAccount],
    );
    const pruned = await pruneExpiredAiRequests(pool);
    assert.ok(pruned >= 1);
  } finally {
    await pool.end();
  }
});

test("structured JSON schema is encrypted in staged payload, preserved across reload/edits/send, bound to payload_hash, and forwarded on dispatch", async () => {
  const pool = makePool();
  const masterKey = randomBytes(32);
  let capturedRequest: Record<string, unknown> | null = null;

  const mockGemini: GeminiClient = {
    listSupportedModels: async () => ({ ok: true, models: [] }),
    generateContent: async (_apiKey, req) => {
      capturedRequest = req as unknown as Record<string, unknown>;
      return {
        outcome: "ok",
        text: JSON.stringify({ outcome: "match" }),
        finishReason: "STOP",
        usage: {
          promptTokens: 30,
          cachedInputTokens: 0,
          outputTokens: 6,
          thinkingTokens: 0,
          totalTokens: 36,
        },
      };
    },
  };

  const schema = {
    type: "object",
    properties: {
      outcome: { type: "string" },
    },
    required: ["outcome"],
  };

  try {
    await storeTestGeminiKey(pool, masterKey);
    const accountId = await createAccount(pool);
    await pool.query(
      `INSERT INTO account_ai_settings (account_id, assessment_model, preview_before_send)
       VALUES ($1, 'gemini-2.5-flash', true)`,
      [accountId],
    );

    // Reject invalid schema combos with 400.
    const schemaWithoutMime = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseJsonSchema: schema,
      } as Parameters<typeof createAiRequest>[0],
      { pool, masterKey },
    );
    assert.equal(schemaWithoutMime.ok, false);
    if (!schemaWithoutMime.ok) assert.equal(schemaWithoutMime.status, 400);

    const oversizedSchema = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object", description: "x".repeat(33_000) },
      } as Parameters<typeof createAiRequest>[0],
      { pool, masterKey },
    );
    assert.equal(oversizedSchema.ok, false);
    if (!oversizedSchema.ok) assert.equal(oversizedSchema.status, 400);

    const arraySchema = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: [] as unknown as Record<string, unknown>,
      } as Parameters<typeof createAiRequest>[0],
      { pool, masterKey },
    );
    assert.equal(arraySchema.ok, false);
    if (!arraySchema.ok) assert.equal(arraySchema.status, 400);

    const toJsonScalarSchema = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: { toJSON: () => "scalar" },
      },
      { pool, masterKey },
    );
    assert.equal(toJsonScalarSchema.ok, false);
    if (!toJsonScalarSchema.ok) assert.equal(toJsonScalarSchema.status, 400);

    const toJsonArraySchema = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: { toJSON: () => [] },
      },
      { pool, masterKey },
    );
    assert.equal(toJsonArraySchema.ok, false);
    if (!toJsonArraySchema.ok) assert.equal(toJsonArraySchema.status, 400);

    const toJsonUndefinedSchema = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess role.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: { toJSON: () => undefined },
      },
      { pool, masterKey },
    );
    assert.equal(toJsonUndefinedSchema.ok, false);
    if (!toJsonUndefinedSchema.ok) assert.equal(toJsonUndefinedSchema.status, 400);

    const created = await createAiRequest(
      {
        accountId,
        taskType: "posting_assessment",
        modelId: "gemini-2.5-flash",
        systemInstruction: "Return JSON.",
        promptText: "Assess posting @fictional_ref.",
        maxOutputTokens: 128,
        responseMimeType: "application/json",
        responseJsonSchema: schema,
      },
      { pool, masterKey },
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const attemptId = created.state.attemptId;
    assert.equal(created.state.status, "needs_clean_excerpt");
    assert.equal(created.state.redactedPreview?.responseMimeType, "application/json");
    assert.deepEqual(created.state.redactedPreview?.responseJsonSchema, schema);

    const reloaded = await getAiRequestState(accountId, attemptId, { pool, masterKey });
    assert.equal(reloaded?.redactedPreview?.responseMimeType, "application/json");
    assert.deepEqual(reloaded?.redactedPreview?.responseJsonSchema, schema);

    const spanId = created.state.uncertainSpans?.[0]?.id;
    assert.ok(spanId);
    const resolved = await resolveAiRequestSpans(
      accountId,
      attemptId,
      [{ spanId, action: "remove" }],
      { pool, masterKey },
    );
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    assert.equal(resolved.state.status, "awaiting_preview");
    assert.equal(resolved.state.redactedPreview?.responseMimeType, "application/json");
    assert.deepEqual(resolved.state.redactedPreview?.responseJsonSchema, schema);

    const edited = await updatePreviewPromptText(
      accountId,
      attemptId,
      "Assess posting cleaned.",
      { pool, masterKey },
    );
    assert.equal(edited.ok, true);
    if (!edited.ok) return;
    assert.equal(edited.state.redactedPreview?.responseMimeType, "application/json");
    assert.deepEqual(edited.state.redactedPreview?.responseJsonSchema, schema);

    const sent = await initiateAiRequestSend(accountId, attemptId, { pool, masterKey });
    assert.equal(sent.ok, true);
    if (!sent.ok || !sent.state.payloadHashHex || !sent.state.confirmNonce) return;
    assert.equal(sent.state.redactedPreview?.responseMimeType, "application/json");
    assert.deepEqual(sent.state.redactedPreview?.responseJsonSchema, schema);

    const confirmed = await confirmAiRequest(
      accountId,
      attemptId,
      sent.state.payloadHashHex,
      sent.state.confirmNonce,
      { pool },
    );
    assert.equal(confirmed.ok, true);

    const dispatched = await claimAndDispatchById(attemptId, {
      pool,
      masterKey,
      geminiClient: mockGemini,
    });
    assert.equal(dispatched?.status, "succeeded");
    assert.equal(dispatched?.responseText, JSON.stringify({ outcome: "match" }));
    assert.equal(capturedRequest?.["responseMimeType"], "application/json");
    assert.deepEqual(capturedRequest?.["responseJsonSchema"], schema);

    const rawRow = await pool.query<{ staged_payload_ciphertext: Buffer | null }>(
      "SELECT staged_payload_ciphertext FROM ai_requests WHERE attempt_id = $1",
      [attemptId],
    );
    assert.equal(rawRow.rows[0]?.staged_payload_ciphertext, null);
  } finally {
    await pool.end();
  }
});
