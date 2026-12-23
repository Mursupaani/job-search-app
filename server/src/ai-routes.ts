import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AiCryptoConfigError,
  encryptSecret,
  GEMINI_KEY_AAD,
  readMasterEncryptionKey,
} from "./ai-crypto.ts";
import {
  cancelAiRequest,
  claimAndDispatchById,
  confirmAiRequest,
  createAiRequest,
  getAiRequestState,
  getDecryptedGeminiApiKey,
  initiateAiRequestSend,
  listAccountAiLogs,
  recheckQueuedRequests,
  resolveAiRequestSpans,
  updatePreviewPromptText,
} from "./ai-gateway.ts";
import {
  getAccountMonthlyUsage,
  getAdminMonthlyUsageBreakdown,
  getHelsinkiBillingMonth,
  type CurrencyCode,
} from "./ai-limits.ts";
import type { SpanResolution } from "./ai-redaction.ts";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import { getPool, type QueryExecutor } from "./db.ts";
import { getLatestExchangeRate, refreshEcbRateIfStale } from "./ecb-rates.ts";
import { createGeminiClient, MODEL_ID_PATTERN } from "./gemini-client.ts";
import { isJsonContentType, readJsonBody } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, runWithAuthenticatedAccount } from "./local-session.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BILLING_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CAP_DECIMAL_PATTERN = /^\d{1,7}(\.\d{1,4})?$/;
const PRICE_DECIMAL_PATTERN = /^\d{1,6}(\.\d{1,6})?$/;

function readCleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > maxLength) {
    return null;
  }
  return trimmed;
}

function readSingleLineLabel(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || /[\u0000-\u001F\u007F]/.test(value)) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > maxLength) {
    return null;
  }
  return trimmed;
}

function isCurrency(value: unknown): value is CurrencyCode {
  return value === "USD" || value === "EUR";
}

function readCapPair(
  amountRaw: unknown,
  currencyRaw: unknown,
): { ok: true; amount: string | null; currency: CurrencyCode | null } | { ok: false; error: string } {
  if ((amountRaw === null || amountRaw === undefined || amountRaw === "") && (currencyRaw === null || currencyRaw === undefined || currencyRaw === "")) {
    return { ok: true, amount: null, currency: null };
  }
  const amountStr = typeof amountRaw === "number" ? String(amountRaw) : typeof amountRaw === "string" ? amountRaw.trim() : "";
  if (!CAP_DECIMAL_PATTERN.test(amountStr)) {
    return { ok: false, error: "Spending cap must be a valid non-negative decimal with at most 4 decimal places." };
  }
  const num = Number(amountStr);
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000) {
    return { ok: false, error: "Spending cap must be between 0 and 1,000,000." };
  }
  if (!isCurrency(currencyRaw)) {
    return { ok: false, error: "Spending cap currency must be USD or EUR." };
  }
  return { ok: true, amount: amountStr, currency: currencyRaw };
}

async function listModelPrices(db: QueryExecutor) {
  const result = await db.query<{
    model_id: string;
    display_name: string;
    supports_assessment: boolean;
    supports_drafting: boolean;
    input_usd_per_million: string;
    cached_input_usd_per_million: string;
    output_usd_per_million: string;
    verified_at: Date;
    updated_at: Date;
  }>(
    `SELECT model_id, display_name, supports_assessment, supports_drafting,
            input_usd_per_million::text, cached_input_usd_per_million::text,
            output_usd_per_million::text, verified_at, updated_at
     FROM model_prices
     ORDER BY model_id ASC`,
  );
  return result.rows.map((row) => ({
    modelId: row.model_id,
    displayName: row.display_name,
    supportsAssessment: row.supports_assessment,
    supportsDrafting: row.supports_drafting,
    inputUsdPerMillion: row.input_usd_per_million,
    cachedInputUsdPerMillion: row.cached_input_usd_per_million,
    outputUsdPerMillion: row.output_usd_per_million,
    verifiedAt: row.verified_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }));
}

async function getAppAiStatus(db: QueryExecutor) {
  const appRes = await db.query<{
    has_key: boolean;
    gemini_api_key_updated_at: Date | null;
    monthly_spending_cap_amount: string | null;
    monthly_spending_cap_currency: CurrencyCode | null;
    updated_at: Date;
  }>(
    `SELECT (gemini_api_key_ciphertext IS NOT NULL) AS has_key,
            gemini_api_key_updated_at,
            monthly_spending_cap_amount::text,
            monthly_spending_cap_currency,
            updated_at
     FROM app_ai_settings WHERE id = 1`,
  );
  const row = appRes.rows[0];
  let encryptionKeyConfigured = false;
  let encryptionKeyError: string | null = null;
  try {
    encryptionKeyConfigured = readMasterEncryptionKey() !== null;
  } catch (error) {
    encryptionKeyError = error instanceof AiCryptoConfigError ? error.message : "Invalid encryption key.";
  }

  return {
    encryptionKeyConfigured,
    encryptionKeyError,
    geminiKeyConfigured: Boolean(row?.has_key),
    geminiKeyUpdatedAt: row?.gemini_api_key_updated_at ? row.gemini_api_key_updated_at.toISOString() : null,
    appMonthlySpendingCapAmount: row?.monthly_spending_cap_amount ?? null,
    appMonthlySpendingCapCurrency: row?.monthly_spending_cap_currency ?? null,
    updatedAt: row?.updated_at ? row.updated_at.toISOString() : null,
  };
}

async function readJsonOrReject(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Record<string, unknown> | null> {
  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Content-Type must be application/json." });
    return null;
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    const extraHeaders = parsed.status === 413 ? { Connection: "close" } : undefined;
    sendJson(response, parsed.status, { error: parsed.error }, extraHeaders);
    return null;
  }
  if (typeof parsed.body !== "object" || parsed.body === null || Array.isArray(parsed.body)) {
    sendJson(response, 400, { error: "Request body must be a JSON object." });
    return null;
  }
  return parsed.body as Record<string, unknown>;
}

/** Handles authenticated /api/ai/* routes for the signed-in account. */
export async function handleAiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);
  const method = request.method ?? "GET";

  if (method !== "GET" && !isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Cross-origin request rejected." });
    return;
  }

  try {
    const auth = await runWithAuthenticatedAccount(request, async (db, account) => {
      // GET /api/ai/settings
      if (path === "/api/ai/settings") {
        if (method === "GET") {
          const settingsRes = await db.query<{
            assessment_model: string | null;
            drafting_model: string | null;
            preview_before_send: boolean;
            auto_reassess_on_profile_change: boolean;
            monthly_token_limit: string | null;
            monthly_spending_cap_amount: string | null;
            monthly_spending_cap_currency: CurrencyCode | null;
          }>(
            `SELECT assessment_model, drafting_model, preview_before_send,
                    auto_reassess_on_profile_change,
                    monthly_token_limit::text, monthly_spending_cap_amount::text,
                    monthly_spending_cap_currency
             FROM account_ai_settings WHERE account_id = $1`,
            [account.accountId],
          );
          const row = settingsRes.rows[0];
          const [models, exchangeRate, usage, appStatus] = await Promise.all([
            listModelPrices(db),
            getLatestExchangeRate(db),
            getAccountMonthlyUsage(db, account.accountId),
            getAppAiStatus(db),
          ]);
          return {
            status: 200,
            body: {
              settings: {
                assessmentModel: row?.assessment_model ?? null,
                draftingModel: row?.drafting_model ?? null,
                previewBeforeSend: Boolean(row?.preview_before_send),
                autoReassessOnProfileChange: Boolean(row?.auto_reassess_on_profile_change),
                monthlyTokenLimit: row?.monthly_token_limit ?? null,
                monthlySpendingCapAmount: row?.monthly_spending_cap_amount ?? null,
                monthlySpendingCapCurrency: row?.monthly_spending_cap_currency ?? null,
              },
              appStatus: {
                geminiKeyConfigured: appStatus.geminiKeyConfigured,
                encryptionKeyConfigured: appStatus.encryptionKeyConfigured,
                appMonthlySpendingCapAmount: appStatus.appMonthlySpendingCapAmount,
                appMonthlySpendingCapCurrency: appStatus.appMonthlySpendingCapCurrency,
              },
              models,
              exchangeRate,
              usage,
            },
          };
        }

        if (method === "PUT") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;

          const assessmentModel =
            body.assessmentModel === null || body.assessmentModel === undefined || body.assessmentModel === ""
              ? null
              : typeof body.assessmentModel === "string" && MODEL_ID_PATTERN.test(body.assessmentModel.trim())
                ? body.assessmentModel.trim()
                : undefined;
          const draftingModel =
            body.draftingModel === null || body.draftingModel === undefined || body.draftingModel === ""
              ? null
              : typeof body.draftingModel === "string" && MODEL_ID_PATTERN.test(body.draftingModel.trim())
                ? body.draftingModel.trim()
                : undefined;
          if (assessmentModel === undefined || draftingModel === undefined) {
            return { status: 400, body: { error: "Invalid model ID." } };
          }
          if (typeof body.previewBeforeSend !== "boolean") {
            return { status: 400, body: { error: "previewBeforeSend must be a boolean." } };
          }
          if (
            body.autoReassessOnProfileChange !== undefined &&
            typeof body.autoReassessOnProfileChange !== "boolean"
          ) {
            return { status: 400, body: { error: "autoReassessOnProfileChange must be a boolean." } };
          }
          const autoReassessOnProfileChange = body.autoReassessOnProfileChange === true;

          let tokenLimit: string | null = null;
          if (body.monthlyTokenLimit !== null && body.monthlyTokenLimit !== undefined && body.monthlyTokenLimit !== "") {
            const rawLimit = String(body.monthlyTokenLimit).trim();
            if (!/^[1-9]\d{0,11}$/.test(rawLimit)) {
              return { status: 400, body: { error: "Monthly token limit must be a positive integer." } };
            }
            tokenLimit = rawLimit;
          }

          const cap = readCapPair(body.monthlySpendingCapAmount, body.monthlySpendingCapCurrency);
          if (!cap.ok) {
            return { status: 400, body: { error: cap.error } };
          }

          // Block enabling a personal spending cap if any selected model lacks pricing.
          if (cap.amount !== null) {
            const selected = [assessmentModel, draftingModel].filter((m): m is string => m !== null);
            if (selected.length > 0) {
              const pricedRes = await db.query<{ model_id: string }>(
                "SELECT model_id FROM model_prices WHERE model_id = ANY($1::text[])",
                [selected],
              );
              const pricedSet = new Set(pricedRes.rows.map((r) => r.model_id));
              const unpriced = [...new Set(selected.filter((m) => !pricedSet.has(m)))];
              if (unpriced.length > 0) {
                return {
                  status: 400,
                  body: {
                    error: `Cannot enable a spending cap while pricing is missing for: ${unpriced.join(", ")}.`,
                    missingPricingModels: unpriced,
                  },
                };
              }
            }
          }

          await db.query(
            `INSERT INTO account_ai_settings (
               account_id, assessment_model, drafting_model, preview_before_send,
               auto_reassess_on_profile_change,
               monthly_token_limit, monthly_spending_cap_amount, monthly_spending_cap_currency,
               updated_at
             )
             VALUES ($1, $2, $3, $4, $5, $6::bigint, $7::numeric, $8, CURRENT_TIMESTAMP)
             ON CONFLICT (account_id) DO UPDATE
             SET assessment_model = EXCLUDED.assessment_model,
                 drafting_model = EXCLUDED.drafting_model,
                 preview_before_send = EXCLUDED.preview_before_send,
                 auto_reassess_on_profile_change = EXCLUDED.auto_reassess_on_profile_change,
                 monthly_token_limit = EXCLUDED.monthly_token_limit,
                 monthly_spending_cap_amount = EXCLUDED.monthly_spending_cap_amount,
                 monthly_spending_cap_currency = EXCLUDED.monthly_spending_cap_currency,
                 updated_at = CURRENT_TIMESTAMP`,
            [
              account.accountId,
              assessmentModel,
              draftingModel,
              body.previewBeforeSend,
              autoReassessOnProfileChange,
              tokenLimit,
              cap.amount,
              cap.currency,
            ],
          );

          await recheckQueuedRequests(db, {
            accountId: account.accountId,
            queueStatuses: ["queued_budget", "queued_pricing", "queued_fx"],
          });
          wakeSharedBackgroundWorker();
          const usage = await getAccountMonthlyUsage(db, account.accountId);
          return {
            status: 200,
            body: {
              settings: {
                assessmentModel,
                draftingModel,
                previewBeforeSend: body.previewBeforeSend,
                autoReassessOnProfileChange,
                monthlyTokenLimit: tokenLimit,
                monthlySpendingCapAmount: cap.amount,
                monthlySpendingCapCurrency: cap.currency,
              },
              usage,
            },
          };
        }

        return { status: 405, allow: "GET, PUT", body: { error: "Method not allowed." } };
      }

      // GET /api/ai/logs
      if (path === "/api/ai/logs") {
        if (method !== "GET") {
          return { status: 405, allow: "GET", body: { error: "Method not allowed." } };
        }
        const logs = await listAccountAiLogs(db, account.accountId, 50);
        return { status: 200, body: { logs } };
      }

      // POST /api/ai/requests (Slice 1 exposes bounded gateway_test only)
      if (path === "/api/ai/requests") {
        if (method !== "POST") {
          return { status: 405, allow: "POST", body: { error: "Method not allowed." } };
        }
        const body = await readJsonOrReject(request, response);
        if (!body) return null;

        const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
        if (!MODEL_ID_PATTERN.test(modelId)) {
          return { status: 400, body: { error: "Select a valid model ID." } };
        }
        const promptText = readCleanString(body.promptText, 4000);
        if (!promptText) {
          return { status: 400, body: { error: "Enter a test prompt (1–4000 characters)." } };
        }
        const rawMaxTokens = typeof body.maxOutputTokens === "number" ? body.maxOutputTokens : 32;
        if (!Number.isInteger(rawMaxTokens) || rawMaxTokens < 1 || rawMaxTokens > 64) {
          return { status: 400, body: { error: "Gateway test maxOutputTokens must be an integer between 1 and 64." } };
        }
        const includeConfirmedProfile = body.includeConfirmedProfile === true;

        const created = await createAiRequest({
          accountId: account.accountId,
          taskType: "gateway_test",
          modelId,
          systemInstruction: "You are a connectivity check. Reply in one short sentence without guessing personal facts.",
          promptText,
          maxOutputTokens: rawMaxTokens,
          includeConfirmedProfile,
        });
        if (!created.ok) {
          return { status: created.status, body: { error: created.error } };
        }

        // If preview is off and no uncertain spans remain, dispatch immediately once.
        if (created.state.status === "confirmed") {
          const dispatched = await claimAndDispatchById(created.state.attemptId);
          return { status: 201, body: { request: dispatched ?? created.state } };
        }
        return { status: 201, body: { request: created.state } };
      }

      const reqMatch = /^\/api\/ai\/requests\/([^/]+)(?:\/(resolve-spans|preview|send|confirm|cancel|dispatch))?$/.exec(path);
      if (reqMatch) {
        const [, attemptId, action] = reqMatch;
        if (!UUID_PATTERN.test(attemptId)) {
          return { status: 404, body: { error: "AI request not found." } };
        }

        if (!action) {
          if (method !== "GET") {
            return { status: 405, allow: "GET", body: { error: "Method not allowed." } };
          }
          const state = await getAiRequestState(account.accountId, attemptId);
          if (!state) {
            return { status: 404, body: { error: "AI request not found." } };
          }
          return { status: 200, body: { request: state } };
        }

        if (method !== "POST") {
          return { status: 405, allow: "POST", body: { error: "Method not allowed." } };
        }

        if (action === "resolve-spans") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;
          if (!Array.isArray(body.resolutions) || body.resolutions.length > 200) {
            return { status: 400, body: { error: "resolutions must be an array." } };
          }
          const resolutions: SpanResolution[] = [];
          for (const item of body.resolutions) {
            if (typeof item !== "object" || item === null) {
              return { status: 400, body: { error: "Invalid resolution entry." } };
            }
            const spanId = typeof (item as { spanId?: unknown }).spanId === "string"
              ? (item as { spanId: string }).spanId
              : "";
            const resAction = (item as { action?: unknown }).action;
            if (!spanId || (resAction !== "edit" && resAction !== "remove" && resAction !== "keep_safe")) {
              return { status: 400, body: { error: "Invalid span resolution action." } };
            }
            const replacement =
              resAction === "edit" && typeof (item as { replacement?: unknown }).replacement === "string"
                ? (item as { replacement: string }).replacement.slice(0, 500)
                : undefined;
            resolutions.push({ spanId, action: resAction, replacement });
          }
          const resolved = await resolveAiRequestSpans(account.accountId, attemptId, resolutions);
          if (!resolved.ok) {
            return { status: resolved.status, body: { error: resolved.error } };
          }
          if (
            resolved.state.status === "confirmed" &&
            resolved.state.taskType === "gateway_test"
          ) {
            const dispatched = await claimAndDispatchById(attemptId);
            return { status: 200, body: { request: dispatched ?? resolved.state } };
          }
          return { status: 200, body: { request: resolved.state } };
        }

        if (action === "preview") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;
          const promptText = readCleanString(body.promptText, 4000);
          if (!promptText) {
            return { status: 400, body: { error: "Updated prompt text is required." } };
          }
          const updated = await updatePreviewPromptText(account.accountId, attemptId, promptText);
          if (!updated.ok) {
            return { status: updated.status, body: { error: updated.error } };
          }
          return { status: 200, body: { request: updated.state } };
        }

        if (action === "send") {
          const sent = await initiateAiRequestSend(account.accountId, attemptId);
          if (!sent.ok) {
            return { status: sent.status, body: { error: sent.error } };
          }
          return { status: 200, body: { request: sent.state } };
        }

        if (action === "confirm") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;
          const payloadHashHex = typeof body.payloadHashHex === "string" ? body.payloadHashHex : "";
          const confirmNonce = typeof body.confirmNonce === "string" ? body.confirmNonce : "";
          if (!payloadHashHex || !confirmNonce) {
            return { status: 400, body: { error: "payloadHashHex and confirmNonce are required." } };
          }
          const confirmed = await confirmAiRequest(account.accountId, attemptId, payloadHashHex, confirmNonce);
          if (!confirmed.ok) {
            return { status: confirmed.status, body: { error: confirmed.error } };
          }
          if (confirmed.state.taskType === "gateway_test") {
            const dispatched = await claimAndDispatchById(attemptId);
            return { status: 200, body: { request: dispatched ?? confirmed.state } };
          }
          return { status: 200, body: { request: confirmed.state } };
        }

        if (action === "cancel") {
          const cancelled = await cancelAiRequest(account.accountId, attemptId);
          if (!cancelled.ok) {
            return { status: cancelled.status, body: { error: cancelled.error } };
          }
          return { status: 200, body: { request: cancelled.state } };
        }

        if (action === "dispatch") {
          const owned = await getAiRequestState(account.accountId, attemptId);
          if (!owned) {
            return { status: 404, body: { error: "AI request not found." } };
          }
          if (owned.taskType !== "gateway_test") {
            return {
              status: 409,
              body: { error: "Only gateway_test requests can be dispatched directly." },
            };
          }
          const dispatched = await claimAndDispatchById(attemptId);
          return { status: 200, body: { request: dispatched ?? owned } };
        }
      }

      return { status: 404, body: { error: "Not found." } };
    });

    if (!auth.authenticated) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (auth.result === null) {
      return;
    }
    const headers = "allow" in auth.result && auth.result.allow ? { Allow: auth.result.allow } : undefined;
    sendJson(response, auth.result.status, auth.result.body, headers);
  } catch (error) {
    logServerError(`${method} ${path}`, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not process the AI request." });
    }
  }
}

/** Handles admin-only /api/admin/ai/* routes (server-enforced 403 for non-admins). */
export async function handleAdminAiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);
  const method = request.method ?? "GET";

  if (method !== "GET" && !isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Cross-origin request rejected." });
    return;
  }

  try {
    const auth = await runWithAuthenticatedAccount(request, async (db, account) => {
      if (account.role !== "admin") {
        return { status: 403, body: { error: "Administrator access required." } };
      }

      // GET /api/admin/ai/overview
      if (path === "/api/admin/ai/overview") {
        if (method !== "GET") {
          return { status: 405, allow: "GET", body: { error: "Method not allowed." } };
        }
        const url = new URL(request.url ?? path, "https://127.0.0.1:3000");
        const rawMonth = url.searchParams.get("month");
        const billingMonth =
          rawMonth && BILLING_MONTH_PATTERN.test(rawMonth) ? rawMonth : getHelsinkiBillingMonth();

        const [appStatus, models, exchangeRate, breakdown] = await Promise.all([
          getAppAiStatus(db),
          listModelPrices(db),
          getLatestExchangeRate(db),
          getAdminMonthlyUsageBreakdown(db, billingMonth),
        ]);
        return {
          status: 200,
          body: { appStatus, models, exchangeRate, breakdown },
        };
      }

      // PUT / DELETE /api/admin/ai/key
      if (path === "/api/admin/ai/key") {
        if (method === "PUT") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;
          const apiKey = readSingleLineLabel(body.apiKey, 512);
          if (!apiKey) {
            return { status: 400, body: { error: "Provide a valid Gemini API key." } };
          }
          let masterKey: Buffer | null;
          try {
            masterKey = readMasterEncryptionKey();
          } catch (error) {
            return {
              status: 503,
              body: { error: error instanceof AiCryptoConfigError ? error.message : "Invalid encryption key." },
            };
          }
          if (!masterKey) {
            return { status: 503, body: { error: "AI_KEY_ENCRYPTION_KEY is not configured on the server." } };
          }
          const envelope = encryptSecret(apiKey, masterKey, "gemini-api-key", GEMINI_KEY_AAD);
          await db.query(
            `UPDATE app_ai_settings
             SET gemini_api_key_ciphertext = $1,
                 gemini_api_key_iv = $2,
                 gemini_api_key_tag = $3,
                 gemini_api_key_updated_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = 1`,
            [envelope.ciphertext, envelope.iv, envelope.tag],
          );
          await recheckQueuedRequests(db, { queueStatuses: ["queued_pricing"] });
          wakeSharedBackgroundWorker();
          return { status: 200, body: { appStatus: await getAppAiStatus(db) } };
        }

        if (method === "DELETE") {
          await db.query(
            `UPDATE app_ai_settings
             SET gemini_api_key_ciphertext = NULL,
                 gemini_api_key_iv = NULL,
                 gemini_api_key_tag = NULL,
                 gemini_api_key_updated_at = NULL,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = 1`,
          );
          return { status: 200, body: { appStatus: await getAppAiStatus(db) } };
        }

        return { status: 405, allow: "PUT, DELETE", body: { error: "Method not allowed." } };
      }

      // PUT /api/admin/ai/cap
      if (path === "/api/admin/ai/cap") {
        if (method !== "PUT") {
          return { status: 405, allow: "PUT", body: { error: "Method not allowed." } };
        }
        const body = await readJsonOrReject(request, response);
        if (!body) return null;
        const cap = readCapPair(body.amount, body.currency);
        if (!cap.ok) {
          return { status: 400, body: { error: cap.error } };
        }
        await db.query(
          `UPDATE app_ai_settings
           SET monthly_spending_cap_amount = $1::numeric,
               monthly_spending_cap_currency = $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = 1`,
          [cap.amount, cap.currency],
        );
        await recheckQueuedRequests(db, {
          queueStatuses: ["queued_budget", "queued_pricing", "queued_fx"],
        });
        wakeSharedBackgroundWorker();
        return { status: 200, body: { appStatus: await getAppAiStatus(db) } };
      }

      // GET /api/admin/ai/models/available
      if (path === "/api/admin/ai/models/available") {
        if (method !== "GET") {
          return { status: 405, allow: "GET", body: { error: "Method not allowed." } };
        }
        const apiKey = await getDecryptedGeminiApiKey(db);
        if (!apiKey) {
          return { status: 409, body: { error: "Configure a Gemini API key first." } };
        }
        const result = await createGeminiClient().listSupportedModels(apiKey);
        if (!result.ok) {
          return { status: 502, body: { error: `Could not list Gemini models (${result.errorCode}).` } };
        }
        return { status: 200, body: { models: result.models } };
      }

      // PUT /api/admin/ai/models/:modelId and DELETE /api/admin/ai/models/:modelId
      const modelMatch = /^\/api\/admin\/ai\/models\/([^/]+)$/.exec(path);
      if (modelMatch) {
        let modelId: string;
        try {
          modelId = decodeURIComponent(modelMatch[1]);
        } catch {
          return { status: 400, body: { error: "Invalid model ID." } };
        }
        if (!MODEL_ID_PATTERN.test(modelId)) {
          return { status: 400, body: { error: "Invalid model ID." } };
        }

        if (method === "PUT") {
          const body = await readJsonOrReject(request, response);
          if (!body) return null;
          const displayName = readSingleLineLabel(body.displayName, 120);
          if (!displayName) {
            return { status: 400, body: { error: "displayName is required (1–120 chars)." } };
          }
          const parsePrice = (raw: unknown): string | null => {
            const str = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
            if (!PRICE_DECIMAL_PATTERN.test(str)) return null;
            const n = Number(str);
            return Number.isFinite(n) && n >= 0 && n <= 100_000 ? str : null;
          };
          const inputRate = parsePrice(body.inputUsdPerMillion);
          const cachedRate = parsePrice(body.cachedInputUsdPerMillion);
          const outputRate = parsePrice(body.outputUsdPerMillion);
          if (inputRate === null || cachedRate === null || outputRate === null) {
            return { status: 400, body: { error: "Prices must be non-negative decimals (0–100,000, up to 6 decimals)." } };
          }
          const supportsAssessment = body.supportsAssessment !== false;
          const supportsDrafting = body.supportsDrafting !== false;

          await db.query(
            `INSERT INTO model_prices (
               model_id, display_name, supports_assessment, supports_drafting,
               input_usd_per_million, cached_input_usd_per_million, output_usd_per_million,
               verified_at, updated_at
             )
             VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             ON CONFLICT (model_id) DO UPDATE
             SET display_name = EXCLUDED.display_name,
                 supports_assessment = EXCLUDED.supports_assessment,
                 supports_drafting = EXCLUDED.supports_drafting,
                 input_usd_per_million = EXCLUDED.input_usd_per_million,
                 cached_input_usd_per_million = EXCLUDED.cached_input_usd_per_million,
                 output_usd_per_million = EXCLUDED.output_usd_per_million,
                 verified_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP`,
            [modelId, displayName, supportsAssessment, supportsDrafting, inputRate, cachedRate, outputRate],
          );
          await recheckQueuedRequests(db, { queueStatuses: ["queued_pricing"] });
          wakeSharedBackgroundWorker();
          return { status: 200, body: { models: await listModelPrices(db) } };
        }

        if (method === "DELETE") {
          await db.query("DELETE FROM model_prices WHERE model_id = $1", [modelId]);
          return { status: 200, body: { models: await listModelPrices(db) } };
        }

        return { status: 405, allow: "PUT, DELETE", body: { error: "Method not allowed." } };
      }

      // POST /api/admin/ai/exchange-rate/refresh
      if (path === "/api/admin/ai/exchange-rate/refresh") {
        if (method !== "POST") {
          return { status: 405, allow: "POST", body: { error: "Method not allowed." } };
        }
        const refreshed = await refreshEcbRateIfStale(getPool(), { force: true });
        if (refreshed.rate) {
          await recheckQueuedRequests(getPool(), { queueStatuses: ["queued_fx"] });
          wakeSharedBackgroundWorker();
        }
        return { status: 200, body: refreshed };
      }

      return { status: 404, body: { error: "Not found." } };
    });

    if (!auth.authenticated) {
      sendJson(response, 401, { error: "Authentication required." });
      return;
    }
    if (auth.result === null) {
      return;
    }
    const headers = "allow" in auth.result && auth.result.allow ? { Allow: auth.result.allow } : undefined;
    sendJson(response, auth.result.status, auth.result.body, headers);
  } catch (error) {
    logServerError(`${method} ${path}`, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not process the admin AI request." });
    }
  }
}
