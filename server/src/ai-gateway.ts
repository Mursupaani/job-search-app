import { randomBytes, randomUUID } from "node:crypto";
import {
  decryptSecret,
  encryptSecret,
  GEMINI_KEY_AAD,
  readMasterEncryptionKey,
  sha256Buffer,
  stagedPayloadAad,
  timingSafeEqualBuffer,
} from "./ai-crypto.ts";
import {
  calculateCostMicro,
  checkAndReserveUsage,
  formatMicroAmount,
  getHelsinkiBillingMonth,
  parseUsdPerEurMicro,
  reconcileDeletedAccountReservation,
  type ModelPricingSnapshot,
} from "./ai-limits.ts";
import {
  applySpanResolutions,
  buildCanonicalRedactedPayload,
  buildKnownRedactionEntities,
  estimateInputTokens,
  redactFreeText,
  serializeConfirmedProfileForAi,
  type RedactionProfileInput,
  type SpanResolution,
  type UncertainSpan,
} from "./ai-redaction.ts";
import { getPool, withTransaction, type QueryExecutor } from "./db.ts";
import { createGeminiClient, MODEL_ID_PATTERN, type GeminiClient } from "./gemini-client.ts";
import type { Pool } from "pg";

export type AiTaskType =
  | "gateway_test"
  | "posting_assessment"
  | "cv_extract"
  | "cv_draft"
  | "cover_letter_draft"
  | "consistency_check"
  | "company_summary";

export type AiRequestStatus =
  | "needs_clean_excerpt"
  | "awaiting_preview"
  | "awaiting_confirm"
  | "confirmed"
  | "queued_budget"
  | "queued_pricing"
  | "queued_fx"
  | "dispatching"
  | "succeeded"
  | "failed_retryable"
  | "failed_terminal"
  | "unconfirmed"
  | "cancelled";

export interface GatewayDeps {
  pool?: Pool;
  geminiClient?: GeminiClient;
  masterKey?: Buffer | null;
  now?: () => Date;
  confirmNonceTtlMs?: number;
  leaseDurationMs?: number;
}

const MAX_RESPONSE_JSON_SCHEMA_BYTES = 32_768;

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateStructuredOutputConfig(
  responseMimeType: unknown,
  responseJsonSchema: unknown,
):
  | { ok: true; responseMimeType?: "application/json"; responseJsonSchema?: Record<string, unknown> }
  | { ok: false; error: string } {
  if (responseMimeType !== undefined && responseMimeType !== "application/json") {
    return { ok: false, error: "Unsupported responseMimeType." };
  }
  if (responseJsonSchema === undefined) {
    return {
      ok: true,
      responseMimeType: responseMimeType === "application/json" ? "application/json" : undefined,
    };
  }
  if (responseMimeType !== "application/json") {
    return { ok: false, error: "responseJsonSchema requires responseMimeType 'application/json'." };
  }
  if (!isPlainJsonObject(responseJsonSchema)) {
    return { ok: false, error: "responseJsonSchema must be a plain JSON object." };
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(responseJsonSchema);
  } catch {
    return { ok: false, error: "responseJsonSchema must be JSON-serializable." };
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_RESPONSE_JSON_SCHEMA_BYTES) {
    return { ok: false, error: "responseJsonSchema exceeds the 32 KiB limit." };
  }
  return {
    ok: true,
    responseMimeType: "application/json",
    responseJsonSchema: JSON.parse(serialized) as Record<string, unknown>,
  };
}

interface StagedPayloadEnvelope {
  systemInstruction: string;
  promptText: string;
  keptSafeTexts: string[];
  includeConfirmedProfile: boolean;
  responseMimeType?: "application/json";
  responseJsonSchema?: Record<string, unknown>;
}

export interface AiRequestPublicState {
  attemptId: string;
  taskType: AiTaskType;
  modelId: string;
  billingMonth: string;
  status: AiRequestStatus;
  requiresPreview: boolean;
  payloadHashHex: string | null;
  confirmedHashHex: string | null;
  maxOutputTokens: number;
  estimatedInputTokens: number;
  reservedTokens: string;
  reservedUsd: string | null;
  reservedEur: string | null;
  promptTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  thinkingTokens: number | null;
  totalTokens: number | null;
  estimatedCostUsd: string | null;
  estimatedCostEur: string | null;
  pricingMissing: boolean;
  blockReason: string | null;
  errorCode: string | null;
  createdAt: string;
  dispatchedAt: string | null;
  completedAt: string | null;
  expiresAt: string;
  redactedPreview?: {
    systemInstruction: string;
    promptText: string;
    maxOutputTokens: number;
    modelId: string;
    responseMimeType?: "application/json";
    responseJsonSchema?: Record<string, unknown>;
  } | null;
  uncertainSpans?: UncertainSpan[];
  autoRedactions?: number;
  confirmNonce?: string;
  responseText?: string;
}

const DEFAULT_CONFIRM_NONCE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_LEASE_DURATION_MS = 60 * 1000;

/** Reads and decrypts the shared Gemini API key from app_ai_settings. Returns null if unconfigured. */
export async function getDecryptedGeminiApiKey(
  db: QueryExecutor,
  masterKey: Buffer | null = readMasterEncryptionKey(),
): Promise<string | null> {
  if (!masterKey) {
    return null;
  }
  const result = await db.query<{
    gemini_api_key_ciphertext: Buffer | null;
    gemini_api_key_iv: Buffer | null;
    gemini_api_key_tag: Buffer | null;
  }>(
    `SELECT gemini_api_key_ciphertext, gemini_api_key_iv, gemini_api_key_tag
     FROM app_ai_settings WHERE id = 1`,
  );
  const row = result.rows[0];
  if (!row?.gemini_api_key_ciphertext || !row.gemini_api_key_iv || !row.gemini_api_key_tag) {
    return null;
  }
  return decryptSecret(
    {
      ciphertext: row.gemini_api_key_ciphertext,
      iv: row.gemini_api_key_iv,
      tag: row.gemini_api_key_tag,
    },
    masterKey,
    "gemini-api-key",
    GEMINI_KEY_AAD,
  );
}

/** Loads the account's full profile + confirmed/unconfirmed facts for redaction allow/deny lists. */
export async function loadRedactionProfile(
  db: QueryExecutor,
  accountId: number,
): Promise<RedactionProfileInput> {
  const accountRes = await db.query<{ sign_in_email: string | null }>(
    "SELECT sign_in_email FROM accounts WHERE id = $1",
    [accountId],
  );
  const profileRes = await db.query<{
    display_name: string;
    contact_email: string | null;
    phone: string | null;
    street_address: string | null;
  }>(
    `SELECT display_name, contact_email, phone, street_address
     FROM profiles WHERE account_id = $1`,
    [accountId],
  );
  const linksRes = await db.query<{ url: string }>(
    "SELECT url FROM profile_links WHERE account_id = $1",
    [accountId],
  );
  const skillsRes = await db.query<{
    name: string;
    category: string;
    proficiency: string | null;
    confirmed: boolean;
  }>(
    "SELECT name, category, proficiency, confirmed FROM skills WHERE account_id = $1 ORDER BY id ASC",
    [accountId],
  );
  const factsRes = await db.query<{
    category: string;
    title: string;
    organization: string | null;
    organization_description: string | null;
    summary: string;
    outcomes: string | null;
    context: string | null;
    duration: string | null;
    recency: string | null;
    proficiency: string | null;
    confirmed: boolean;
  }>(
    `SELECT category, title, organization, organization_description, summary,
            outcomes, context, duration, recency, proficiency, confirmed
     FROM career_facts
     WHERE account_id = $1
     ORDER BY id ASC`,
    [accountId],
  );

  const profile = profileRes.rows[0];
  return {
    displayName: profile?.display_name ?? "",
    contactEmail: profile?.contact_email ?? null,
    signInEmail: accountRes.rows[0]?.sign_in_email ?? null,
    phone: profile?.phone ?? null,
    streetAddress: profile?.street_address ?? null,
    links: linksRes.rows,
    skills: skillsRes.rows,
    facts: factsRes.rows.map((fact) => ({
      category: fact.category,
      title: fact.title,
      organization: fact.organization,
      organizationDescription: fact.organization_description,
      summary: fact.summary,
      outcomes: fact.outcomes,
      context: fact.context,
      duration: fact.duration,
      recency: fact.recency,
      proficiency: fact.proficiency,
      confirmed: fact.confirmed,
    })),
  };
}

interface RawAiRequestRow {
  attempt_id: string;
  account_id: number;
  task_type: AiTaskType;
  model_id: string;
  billing_month: string;
  status: AiRequestStatus;
  requires_preview: boolean;
  payload_hash: Buffer | null;
  confirmed_hash: Buffer | null;
  confirm_nonce_hash: Buffer | null;
  confirm_nonce_expires_at: Date | null;
  staged_payload_ciphertext: Buffer | null;
  staged_payload_iv: Buffer | null;
  staged_payload_tag: Buffer | null;
  max_output_tokens: number;
  estimated_input_tokens: number;
  reserved_tokens: string;
  reserved_usd: string | null;
  reserved_eur: string | null;
  prompt_tokens: number | null;
  cached_input_tokens: number | null;
  output_tokens: number | null;
  thinking_tokens: number | null;
  total_tokens: number | null;
  pricing_snapshot: ModelPricingSnapshot | null;
  fx_rate_date: string | null;
  fx_usd_per_eur: string | null;
  estimated_cost_usd: string | null;
  estimated_cost_eur: string | null;
  pricing_missing: boolean;
  block_reason: string | null;
  error_code: string | null;
  created_at: Date;
  dispatched_at: Date | null;
  completed_at: Date | null;
  expires_at: Date;
}

const REQUEST_SELECT_COLUMNS = `
  attempt_id, account_id, task_type, model_id, billing_month, status,
  requires_preview, payload_hash, confirmed_hash, confirm_nonce_hash,
  confirm_nonce_expires_at, staged_payload_ciphertext, staged_payload_iv,
  staged_payload_tag, max_output_tokens, estimated_input_tokens,
  reserved_tokens::text, reserved_usd::text, reserved_eur::text,
  prompt_tokens, cached_input_tokens, output_tokens, thinking_tokens,
  total_tokens, pricing_snapshot, fx_rate_date::text, fx_usd_per_eur::text,
  estimated_cost_usd::text, estimated_cost_eur::text, pricing_missing,
  block_reason, error_code, created_at, dispatched_at, completed_at, expires_at
`;

function toPublicMetadata(row: RawAiRequestRow): AiRequestPublicState {
  return {
    attemptId: row.attempt_id,
    taskType: row.task_type,
    modelId: row.model_id,
    billingMonth: row.billing_month,
    status: row.status,
    requiresPreview: row.requires_preview,
    payloadHashHex: row.payload_hash ? row.payload_hash.toString("hex") : null,
    confirmedHashHex: row.confirmed_hash ? row.confirmed_hash.toString("hex") : null,
    maxOutputTokens: row.max_output_tokens,
    estimatedInputTokens: row.estimated_input_tokens,
    reservedTokens: row.reserved_tokens,
    reservedUsd: row.reserved_usd,
    reservedEur: row.reserved_eur,
    promptTokens: row.prompt_tokens,
    cachedInputTokens: row.cached_input_tokens,
    outputTokens: row.output_tokens,
    thinkingTokens: row.thinking_tokens,
    totalTokens: row.total_tokens,
    estimatedCostUsd: row.estimated_cost_usd,
    estimatedCostEur: row.estimated_cost_eur,
    pricingMissing: row.pricing_missing,
    blockReason: row.block_reason,
    errorCode: row.error_code,
    createdAt: row.created_at.toISOString(),
    dispatchedAt: row.dispatched_at ? row.dispatched_at.toISOString() : null,
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    expiresAt: row.expires_at.toISOString(),
  };
}

function decryptStagedEnvelope(
  row: RawAiRequestRow,
  masterKey: Buffer,
): StagedPayloadEnvelope | null {
  if (!row.staged_payload_ciphertext || !row.staged_payload_iv || !row.staged_payload_tag) {
    return null;
  }
  const plaintext = decryptSecret(
    {
      ciphertext: row.staged_payload_ciphertext,
      iv: row.staged_payload_iv,
      tag: row.staged_payload_tag,
    },
    masterKey,
    "ai-staged-payload",
    stagedPayloadAad(row.attempt_id, row.account_id),
  );
  return JSON.parse(plaintext) as StagedPayloadEnvelope;
}

function encryptStagedEnvelope(
  envelope: StagedPayloadEnvelope,
  attemptId: string,
  accountId: number,
  masterKey: Buffer,
) {
  return encryptSecret(
    JSON.stringify(envelope),
    masterKey,
    "ai-staged-payload",
    stagedPayloadAad(attemptId, accountId),
  );
}

function buildRedactedPreview(
  envelope: Pick<StagedPayloadEnvelope, "systemInstruction" | "promptText" | "responseMimeType" | "responseJsonSchema">,
  maxOutputTokens: number,
  modelId: string,
): NonNullable<AiRequestPublicState["redactedPreview"]> {
  const preview: NonNullable<AiRequestPublicState["redactedPreview"]> = {
    systemInstruction: envelope.systemInstruction,
    promptText: envelope.promptText,
    maxOutputTokens,
    modelId,
  };
  if (envelope.responseMimeType !== undefined) {
    preview.responseMimeType = envelope.responseMimeType;
  }
  if (envelope.responseJsonSchema !== undefined) {
    preview.responseJsonSchema = envelope.responseJsonSchema;
  }
  return preview;
}

export interface CreateAiRequestInput {
  accountId: number;
  taskType: AiTaskType;
  modelId: string;
  systemInstruction: string;
  promptText: string;
  maxOutputTokens: number;
  includeConfirmedProfile?: boolean;
  requiresPreviewOverride?: boolean;
  responseMimeType?: "application/json";
  responseJsonSchema?: Record<string, unknown>;
}

export type CreateAiRequestResult =
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 400 | 503; error: string };

/**
 * Redacts input text against the account's profile, encrypts the staged payload,
 * and persists the request in needs_clean_excerpt, awaiting_preview, or confirmed state.
 */
export async function createAiRequest(
  input: CreateAiRequestInput,
  deps: GatewayDeps = {},
): Promise<CreateAiRequestResult> {
  const pool = deps.pool ?? getPool();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  if (!masterKey) {
    return {
      ok: false,
      status: 503,
      error: "AI_KEY_ENCRYPTION_KEY is not configured on the server.",
    };
  }
  if (!MODEL_ID_PATTERN.test(input.modelId)) {
    return { ok: false, status: 400, error: "Invalid model ID." };
  }
  const structured = validateStructuredOutputConfig(
    input.responseMimeType,
    input.responseJsonSchema,
  );
  if (!structured.ok) {
    return { ok: false, status: 400, error: structured.error };
  }

  const now = deps.now ? deps.now() : new Date();
  const billingMonth = getHelsinkiBillingMonth(now);
  const maxOutputTokens = Math.max(1, Math.min(65_536, Math.trunc(input.maxOutputTokens)));

  const settingsRes = await pool.query<{ preview_before_send: boolean }>(
    "SELECT preview_before_send FROM account_ai_settings WHERE account_id = $1",
    [input.accountId],
  );
  const requiresPreview =
    input.requiresPreviewOverride !== undefined
      ? input.requiresPreviewOverride
      : Boolean(settingsRes.rows[0]?.preview_before_send);

  const profile = await loadRedactionProfile(pool, input.accountId);
  const known = buildKnownRedactionEntities(profile);

  let combinedPrompt = input.promptText;
  if (input.includeConfirmedProfile) {
    const serialized = serializeConfirmedProfileForAi(profile, known);
    combinedPrompt = `${input.promptText}\n\nConfirmed profile (redacted):\n${JSON.stringify(serialized, null, 2)}`;
  }

  const redaction = redactFreeText(combinedPrompt, known, []);
  const canonical = buildCanonicalRedactedPayload({
    taskType: input.taskType,
    modelId: input.modelId,
    systemInstruction: input.systemInstruction,
    promptText: redaction.redactedText,
    maxOutputTokens,
    responseMimeType: structured.responseMimeType,
    responseJsonSchema: structured.responseJsonSchema,
  });
  const estimatedInputTokens = estimateInputTokens(
    input.systemInstruction,
    redaction.redactedText,
    structured.responseJsonSchema,
  );

  const attemptId = randomUUID();
  const status: AiRequestStatus = redaction.needsCleanExcerpt
    ? "needs_clean_excerpt"
    : requiresPreview
      ? "awaiting_preview"
      : "confirmed";

  const stagedEnvelope: StagedPayloadEnvelope = {
    systemInstruction: input.systemInstruction,
    promptText: redaction.redactedText,
    keptSafeTexts: redaction.keptSafeTexts,
    includeConfirmedProfile: Boolean(input.includeConfirmedProfile),
  };
  if (structured.responseMimeType !== undefined) {
    stagedEnvelope.responseMimeType = structured.responseMimeType;
  }
  if (structured.responseJsonSchema !== undefined) {
    stagedEnvelope.responseJsonSchema = structured.responseJsonSchema;
  }

  const staged = encryptStagedEnvelope(
    stagedEnvelope,
    attemptId,
    input.accountId,
    masterKey,
  );

  const inserted = await pool.query<RawAiRequestRow>(
    `INSERT INTO ai_requests (
       attempt_id, account_id, task_type, model_id, billing_month, status,
       requires_preview, payload_hash, confirmed_hash,
       staged_payload_ciphertext, staged_payload_iv, staged_payload_tag,
       max_output_tokens, estimated_input_tokens
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING ${REQUEST_SELECT_COLUMNS}`,
    [
      attemptId,
      input.accountId,
      input.taskType,
      input.modelId,
      billingMonth,
      status,
      requiresPreview,
      canonical.payloadHash,
      status === "confirmed" ? canonical.payloadHash : null,
      staged.ciphertext,
      staged.iv,
      staged.tag,
      maxOutputTokens,
      estimatedInputTokens,
    ],
  );

  const row = inserted.rows[0];
  return {
    ok: true,
    state: {
      ...toPublicMetadata(row),
      redactedPreview: buildRedactedPreview(stagedEnvelope, maxOutputTokens, input.modelId),
      uncertainSpans: redaction.uncertainSpans,
      autoRedactions: redaction.autoRedactions,
    },
  };
}

/** Loads one request owned by accountId, decrypting staged preview when still pending. */
export async function getAiRequestState(
  accountId: number,
  attemptId: string,
  deps: GatewayDeps = {},
): Promise<AiRequestPublicState | null> {
  const pool = deps.pool ?? getPool();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  const result = await pool.query<RawAiRequestRow>(
    `SELECT ${REQUEST_SELECT_COLUMNS}
     FROM ai_requests
     WHERE attempt_id = $1 AND account_id = $2`,
    [attemptId, accountId],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const base = toPublicMetadata(row);
  if (
    masterKey &&
    row.staged_payload_ciphertext &&
    (row.status === "needs_clean_excerpt" ||
      row.status === "awaiting_preview" ||
      row.status === "awaiting_confirm" ||
      row.status === "confirmed" ||
      row.status === "queued_budget" ||
      row.status === "queued_pricing" ||
      row.status === "queued_fx")
  ) {
    const envelope = decryptStagedEnvelope(row, masterKey);
    if (envelope) {
      const profile = await loadRedactionProfile(pool, accountId);
      const known = buildKnownRedactionEntities(profile);
      const recheck = redactFreeText(envelope.promptText, known, envelope.keptSafeTexts);
      base.redactedPreview = buildRedactedPreview(envelope, row.max_output_tokens, row.model_id);
      base.uncertainSpans = row.status === "needs_clean_excerpt" ? recheck.uncertainSpans : [];
    }
  }
  return base;
}

/** Resolves flagged uncertain spans one-at-a-time (or batch), then re-verifies with the redactor. */
export async function resolveAiRequestSpans(
  accountId: number,
  attemptId: string,
  resolutions: SpanResolution[],
  deps: GatewayDeps = {},
): Promise<
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 404 | 409 | 503; error: string }
> {
  const pool = deps.pool ?? getPool();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  if (!masterKey) {
    return { ok: false, status: 503, error: "AI_KEY_ENCRYPTION_KEY is not configured." };
  }

  return withTransaction(async (client) => {
    const loaded = await client.query<RawAiRequestRow>(
      `SELECT ${REQUEST_SELECT_COLUMNS}
       FROM ai_requests
       WHERE attempt_id = $1 AND account_id = $2
       FOR UPDATE`,
      [attemptId, accountId],
    );
    const row = loaded.rows[0];
    if (!row) {
      return { ok: false as const, status: 404 as const, error: "AI request not found." };
    }
    if (
      row.status !== "needs_clean_excerpt" &&
      row.status !== "awaiting_preview" &&
      row.status !== "awaiting_confirm"
    ) {
      return { ok: false as const, status: 409 as const, error: "This request can no longer be edited." };
    }

    const envelope = decryptStagedEnvelope(row, masterKey);
    if (!envelope) {
      return { ok: false as const, status: 409 as const, error: "Staged preview is no longer available." };
    }

    const profile = await loadRedactionProfile(client, accountId);
    const known = buildKnownRedactionEntities(profile);
    const rechecked = applySpanResolutions(
      envelope.promptText,
      known,
      resolutions,
      envelope.keptSafeTexts,
    );

    const canonical = buildCanonicalRedactedPayload({
      taskType: row.task_type,
      modelId: row.model_id,
      systemInstruction: envelope.systemInstruction,
      promptText: rechecked.redactedText,
      maxOutputTokens: row.max_output_tokens,
      responseMimeType: envelope.responseMimeType,
      responseJsonSchema: envelope.responseJsonSchema,
    });
    const estimatedInputTokens = estimateInputTokens(
      envelope.systemInstruction,
      rechecked.redactedText,
      envelope.responseJsonSchema,
    );

    const nextStatus: AiRequestStatus = rechecked.needsCleanExcerpt
      ? "needs_clean_excerpt"
      : row.requires_preview
        ? "awaiting_preview"
        : "confirmed";

    const nextEnvelope: StagedPayloadEnvelope = {
      systemInstruction: envelope.systemInstruction,
      promptText: rechecked.redactedText,
      keptSafeTexts: rechecked.keptSafeTexts,
      includeConfirmedProfile: envelope.includeConfirmedProfile,
    };
    if (envelope.responseMimeType !== undefined) {
      nextEnvelope.responseMimeType = envelope.responseMimeType;
    }
    if (envelope.responseJsonSchema !== undefined) {
      nextEnvelope.responseJsonSchema = envelope.responseJsonSchema;
    }
    const nextStage = encryptStagedEnvelope(
      nextEnvelope,
      attemptId,
      accountId,
      masterKey,
    );

    const updated = await client.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = $3,
           payload_hash = $4,
           confirmed_hash = $5,
           confirm_nonce_hash = NULL,
           confirm_nonce_expires_at = NULL,
           staged_payload_ciphertext = $6,
           staged_payload_iv = $7,
           staged_payload_tag = $8,
           estimated_input_tokens = $9
       WHERE attempt_id = $1 AND account_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [
        attemptId,
        accountId,
        nextStatus,
        canonical.payloadHash,
        nextStatus === "confirmed" ? canonical.payloadHash : null,
        nextStage.ciphertext,
        nextStage.iv,
        nextStage.tag,
        estimatedInputTokens,
      ],
    );

    return {
      ok: true as const,
      state: {
        ...toPublicMetadata(updated.rows[0]),
        redactedPreview: buildRedactedPreview(nextEnvelope, row.max_output_tokens, row.model_id),
        uncertainSpans: rechecked.uncertainSpans,
        autoRedactions: rechecked.autoRedactions,
      },
    };
  }, pool);
}

/** Updates redacted preview text directly (invalidating any prior Send/Confirm binding). */
export async function updatePreviewPromptText(
  accountId: number,
  attemptId: string,
  newPromptText: string,
  deps: GatewayDeps = {},
): Promise<
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 404 | 409 | 503; error: string }
> {
  const pool = deps.pool ?? getPool();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  if (!masterKey) {
    return { ok: false, status: 503, error: "AI_KEY_ENCRYPTION_KEY is not configured." };
  }

  return withTransaction(async (client) => {
    const loaded = await client.query<RawAiRequestRow>(
      `SELECT ${REQUEST_SELECT_COLUMNS}
       FROM ai_requests
       WHERE attempt_id = $1 AND account_id = $2
       FOR UPDATE`,
      [attemptId, accountId],
    );
    const row = loaded.rows[0];
    if (!row) {
      return { ok: false as const, status: 404 as const, error: "AI request not found." };
    }
    if (
      row.status !== "needs_clean_excerpt" &&
      row.status !== "awaiting_preview" &&
      row.status !== "awaiting_confirm"
    ) {
      return { ok: false as const, status: 409 as const, error: "This request can no longer be edited." };
    }

    const envelope = decryptStagedEnvelope(row, masterKey);
    if (!envelope) {
      return { ok: false as const, status: 409 as const, error: "Staged preview is no longer available." };
    }

    const profile = await loadRedactionProfile(client, accountId);
    const known = buildKnownRedactionEntities(profile);
    const rechecked = redactFreeText(newPromptText, known, []);
    const canonical = buildCanonicalRedactedPayload({
      taskType: row.task_type,
      modelId: row.model_id,
      systemInstruction: envelope.systemInstruction,
      promptText: rechecked.redactedText,
      maxOutputTokens: row.max_output_tokens,
      responseMimeType: envelope.responseMimeType,
      responseJsonSchema: envelope.responseJsonSchema,
    });
    const estimatedInputTokens = estimateInputTokens(
      envelope.systemInstruction,
      rechecked.redactedText,
      envelope.responseJsonSchema,
    );
    const nextStatus: AiRequestStatus = rechecked.needsCleanExcerpt
      ? "needs_clean_excerpt"
      : "awaiting_preview";
    const nextEnvelope: StagedPayloadEnvelope = {
      systemInstruction: envelope.systemInstruction,
      promptText: rechecked.redactedText,
      keptSafeTexts: [],
      includeConfirmedProfile: envelope.includeConfirmedProfile,
    };
    if (envelope.responseMimeType !== undefined) {
      nextEnvelope.responseMimeType = envelope.responseMimeType;
    }
    if (envelope.responseJsonSchema !== undefined) {
      nextEnvelope.responseJsonSchema = envelope.responseJsonSchema;
    }
    const nextStage = encryptStagedEnvelope(
      nextEnvelope,
      attemptId,
      accountId,
      masterKey,
    );

    const updated = await client.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = $3,
           payload_hash = $4,
           confirmed_hash = NULL,
           confirm_nonce_hash = NULL,
           confirm_nonce_expires_at = NULL,
           staged_payload_ciphertext = $5,
           staged_payload_iv = $6,
           staged_payload_tag = $7,
           estimated_input_tokens = $8
       WHERE attempt_id = $1 AND account_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [
        attemptId,
        accountId,
        nextStatus,
        canonical.payloadHash,
        nextStage.ciphertext,
        nextStage.iv,
        nextStage.tag,
        estimatedInputTokens,
      ],
    );

    return {
      ok: true as const,
      state: {
        ...toPublicMetadata(updated.rows[0]),
        redactedPreview: buildRedactedPreview(nextEnvelope, row.max_output_tokens, row.model_id),
        uncertainSpans: rechecked.uncertainSpans,
        autoRedactions: rechecked.autoRedactions,
      },
    };
  }, pool);
}

/** Step 1 of preview confirmation: transitions awaiting_preview -> awaiting_confirm and mints a short-lived nonce. */
export async function initiateAiRequestSend(
  accountId: number,
  attemptId: string,
  deps: GatewayDeps = {},
): Promise<
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 404 | 409 | 503; error: string }
> {
  const pool = deps.pool ?? getPool();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  if (!masterKey) {
    return { ok: false, status: 503, error: "AI_KEY_ENCRYPTION_KEY is not configured." };
  }
  const now = deps.now ? deps.now() : new Date();
  const ttlMs = deps.confirmNonceTtlMs ?? DEFAULT_CONFIRM_NONCE_TTL_MS;
  const nonce = randomBytes(32).toString("base64url");
  const nonceHash = sha256Buffer(nonce);
  const expiresAt = new Date(now.getTime() + ttlMs);

  return withTransaction(async (client) => {
    const loaded = await client.query<RawAiRequestRow>(
      `SELECT ${REQUEST_SELECT_COLUMNS}
       FROM ai_requests
       WHERE attempt_id = $1 AND account_id = $2
       FOR UPDATE`,
      [attemptId, accountId],
    );
    const row = loaded.rows[0];
    if (!row) {
      return { ok: false as const, status: 404 as const, error: "AI request not found." };
    }
    if (row.status !== "awaiting_preview" && row.status !== "awaiting_confirm") {
      return {
        ok: false as const,
        status: 409 as const,
        error: "Request must be in preview state before pressing Send.",
      };
    }

    const updated = await client.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'awaiting_confirm',
           confirm_nonce_hash = $3,
           confirm_nonce_expires_at = $4
       WHERE attempt_id = $1 AND account_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [attemptId, accountId, nonceHash, expiresAt],
    );
    const envelope = decryptStagedEnvelope(updated.rows[0], masterKey);
    return {
      ok: true as const,
      state: {
        ...toPublicMetadata(updated.rows[0]),
        confirmNonce: nonce,
        redactedPreview: envelope
          ? buildRedactedPreview(envelope, updated.rows[0].max_output_tokens, updated.rows[0].model_id)
          : null,
      },
    };
  }, pool);
}

/** Step 2 of preview confirmation: verifies (attempt_id, payload_hash, confirm_nonce) and locks confirmed_hash. */
export async function confirmAiRequest(
  accountId: number,
  attemptId: string,
  payloadHashHex: string,
  confirmNonce: string,
  deps: GatewayDeps = {},
): Promise<
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 400 | 404 | 409; error: string }
> {
  const pool = deps.pool ?? getPool();
  const now = deps.now ? deps.now() : new Date();
  if (!/^[0-9a-f]{64}$/i.test(payloadHashHex)) {
    return { ok: false, status: 400, error: "Invalid payloadHash." };
  }
  const providedHash = Buffer.from(payloadHashHex, "hex");
  const providedNonceHash = sha256Buffer(confirmNonce);

  return withTransaction(async (client) => {
    const loaded = await client.query<RawAiRequestRow>(
      `SELECT ${REQUEST_SELECT_COLUMNS}
       FROM ai_requests
       WHERE attempt_id = $1 AND account_id = $2
       FOR UPDATE`,
      [attemptId, accountId],
    );
    const row = loaded.rows[0];
    if (!row) {
      return { ok: false as const, status: 404 as const, error: "AI request not found." };
    }
    if (row.status !== "awaiting_confirm") {
      return {
        ok: false as const,
        status: 409 as const,
        error: "Press Send on the preview before confirming.",
      };
    }
    if (!row.payload_hash || !timingSafeEqualBuffer(row.payload_hash, providedHash)) {
      return {
        ok: false as const,
        status: 409 as const,
        error: "The request content changed. Review the updated preview and press Send again.",
      };
    }
    if (
      !row.confirm_nonce_hash ||
      !row.confirm_nonce_expires_at ||
      row.confirm_nonce_expires_at.getTime() <= now.getTime() ||
      !timingSafeEqualBuffer(row.confirm_nonce_hash, providedNonceHash)
    ) {
      return {
        ok: false as const,
        status: 409 as const,
        error: "Confirmation expired or invalid. Press Send again to confirm.",
      };
    }

    const updated = await client.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'confirmed',
           confirmed_hash = payload_hash,
           confirm_nonce_hash = NULL,
           confirm_nonce_expires_at = NULL
       WHERE attempt_id = $1 AND account_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [attemptId, accountId],
    );
    return { ok: true as const, state: toPublicMetadata(updated.rows[0]) };
  }, pool);
}

/** Cancels a pending or queued AI request and wipes any encrypted staged payload immediately. */
export async function cancelAiRequest(
  accountId: number,
  attemptId: string,
  deps: GatewayDeps = {},
): Promise<
  | { ok: true; state: AiRequestPublicState }
  | { ok: false; status: 404 | 409; error: string }
> {
  const pool = deps.pool ?? getPool();
  const updated = await pool.query<RawAiRequestRow>(
    `UPDATE ai_requests
     SET status = 'cancelled',
         staged_payload_ciphertext = NULL,
         staged_payload_iv = NULL,
         staged_payload_tag = NULL,
         confirm_nonce_hash = NULL,
         confirm_nonce_expires_at = NULL,
         completed_at = CURRENT_TIMESTAMP
     WHERE attempt_id = $1
       AND account_id = $2
       AND status IN (
         'needs_clean_excerpt', 'awaiting_preview', 'awaiting_confirm',
         'confirmed', 'queued_budget', 'queued_pricing', 'queued_fx'
       )
     RETURNING ${REQUEST_SELECT_COLUMNS}`,
    [attemptId, accountId],
  );
  if (updated.rows[0]) {
    return { ok: true, state: toPublicMetadata(updated.rows[0]) };
  }

  const exists = await pool.query("SELECT 1 FROM ai_requests WHERE attempt_id = $1 AND account_id = $2", [
    attemptId,
    accountId,
  ]);
  if (exists.rowCount === 0) {
    return { ok: false, status: 404, error: "AI request not found." };
  }
  return { ok: false, status: 409, error: "This request can no longer be cancelled." };
}

/**
 * Single-worker atomic claim + reservation + dispatch (0 automatic retries).
 * Guarantees that two concurrent workers calling this on the same attempt_id
 * send at most ONE provider request.
 */
export async function claimAndDispatchById(
  attemptId: string,
  deps: GatewayDeps = {},
): Promise<AiRequestPublicState | null> {
  const pool = deps.pool ?? getPool();
  const geminiClient = deps.geminiClient ?? createGeminiClient();
  const masterKey = deps.masterKey !== undefined ? deps.masterKey : readMasterEncryptionKey();
  const now = deps.now ? deps.now() : new Date();
  const leaseExpiresAt = new Date(now.getTime() + (deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS));
  const workerClaimId = randomUUID();

  // Phase 1: Atomically claim, verify confirmation hash, check/reserve caps, and decrypt payload.
  const claimOutcome = await withTransaction(async (client) => {
    const locked = await client.query<RawAiRequestRow>(
      `SELECT ${REQUEST_SELECT_COLUMNS}
       FROM ai_requests
       WHERE attempt_id = $1
         AND status IN ('confirmed', 'queued_budget', 'queued_pricing', 'queued_fx')
       FOR UPDATE SKIP LOCKED`,
      [attemptId],
    );
    const row = locked.rows[0];
    if (!row) {
      return { action: "skip" as const };
    }

    if (
      row.requires_preview &&
      (!row.confirmed_hash || !row.payload_hash || !timingSafeEqualBuffer(row.confirmed_hash, row.payload_hash))
    ) {
      const reset = await client.query<RawAiRequestRow>(
        `UPDATE ai_requests
         SET status = 'awaiting_preview', confirmed_hash = NULL, block_reason = NULL
         WHERE attempt_id = $1
         RETURNING ${REQUEST_SELECT_COLUMNS}`,
        [attemptId],
      );
      return { action: "done" as const, state: toPublicMetadata(reset.rows[0]) };
    }

    if (!masterKey) {
      const blocked = await client.query<RawAiRequestRow>(
        `UPDATE ai_requests
         SET status = 'queued_pricing', block_reason = 'missing_api_key'
         WHERE attempt_id = $1
         RETURNING ${REQUEST_SELECT_COLUMNS}`,
        [attemptId],
      );
      return { action: "done" as const, state: toPublicMetadata(blocked.rows[0]) };
    }

    const apiKey = await getDecryptedGeminiApiKey(client, masterKey);
    if (!apiKey) {
      const blocked = await client.query<RawAiRequestRow>(
        `UPDATE ai_requests
         SET status = 'queued_pricing', block_reason = 'missing_api_key'
         WHERE attempt_id = $1
         RETURNING ${REQUEST_SELECT_COLUMNS}`,
        [attemptId],
      );
      return { action: "done" as const, state: toPublicMetadata(blocked.rows[0]) };
    }

    const envelope = decryptStagedEnvelope(row, masterKey);
    if (!envelope) {
      const failed = await client.query<RawAiRequestRow>(
        `UPDATE ai_requests
         SET status = 'failed_terminal', error_code = 'MISSING_STAGED_PAYLOAD', completed_at = CURRENT_TIMESTAMP
         WHERE attempt_id = $1
         RETURNING ${REQUEST_SELECT_COLUMNS}`,
        [attemptId],
      );
      return { action: "done" as const, state: toPublicMetadata(failed.rows[0]) };
    }

    const reservation = await checkAndReserveUsage(client, {
      accountId: row.account_id,
      modelId: row.model_id,
      billingMonth: row.billing_month,
      estimatedInputTokens: row.estimated_input_tokens,
      maxOutputTokens: row.max_output_tokens,
    });

    if (!reservation.allowed) {
      const queued = await client.query<RawAiRequestRow>(
        `UPDATE ai_requests
         SET status = $2, block_reason = $3
         WHERE attempt_id = $1
         RETURNING ${REQUEST_SELECT_COLUMNS}`,
        [attemptId, reservation.queueStatus, reservation.blockReason],
      );
      return { action: "done" as const, state: toPublicMetadata(queued.rows[0]) };
    }

    // Wipe staged ciphertext immediately upon entering dispatching so completed/unconfirmed logs never retain prompt bytes.
    const dispatching = await client.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'dispatching',
           worker_claim_id = $2,
           claimed_at = CURRENT_TIMESTAMP,
           lease_expires_at = $3,
           dispatched_at = CURRENT_TIMESTAMP,
           block_reason = NULL,
           staged_payload_ciphertext = NULL,
           staged_payload_iv = NULL,
           staged_payload_tag = NULL,
           reserved_tokens = $4,
           reserved_usd = $5::numeric,
           reserved_eur = $6::numeric,
           pricing_snapshot = $7::jsonb,
           fx_rate_date = $8::date,
           fx_usd_per_eur = $9::numeric,
           pricing_missing = $10
       WHERE attempt_id = $1
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [
        attemptId,
        workerClaimId,
        leaseExpiresAt,
        reservation.reservedTokens.toString(),
        reservation.reservedUsd,
        reservation.reservedEur,
        reservation.pricingSnapshot ? JSON.stringify(reservation.pricingSnapshot) : null,
        reservation.fxRateDate,
        reservation.fxUsdPerEur,
        reservation.pricingMissing,
      ],
    );

    return {
      action: "dispatch" as const,
      apiKey,
      envelope,
      row: dispatching.rows[0],
      reservation,
    };
  }, pool);

  if (claimOutcome.action === "skip") {
    return null;
  }
  if (claimOutcome.action === "done") {
    return claimOutcome.state;
  }

  // Phase 2: Call Gemini outside any DB transaction (0 retries).
  const generateRequest: Parameters<GeminiClient["generateContent"]>[1] = {
    modelId: claimOutcome.row.model_id,
    contents: [{ role: "user", parts: [{ text: claimOutcome.envelope.promptText }] }],
    maxOutputTokens: claimOutcome.row.max_output_tokens,
    systemInstruction: claimOutcome.envelope.systemInstruction,
  };
  if (claimOutcome.envelope.responseMimeType !== undefined) {
    generateRequest.responseMimeType = claimOutcome.envelope.responseMimeType;
  }
  if (claimOutcome.envelope.responseJsonSchema !== undefined) {
    generateRequest.responseJsonSchema = claimOutcome.envelope.responseJsonSchema;
  }
  const result = await geminiClient.generateContent(claimOutcome.apiKey, generateRequest);

  // Phase 3: Reconcile usage / reservation once.
  if (result.outcome === "ok") {
    const fxMicro = claimOutcome.reservation.fxUsdPerEur
      ? parseUsdPerEurMicro(claimOutcome.reservation.fxUsdPerEur)
      : null;
    const cost = claimOutcome.reservation.pricingSnapshot
      ? calculateCostMicro(
          result.usage,
          claimOutcome.reservation.pricingSnapshot,
          fxMicro,
          "nearest",
        )
      : null;

    const updated = await pool.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'succeeded',
           prompt_tokens = $3,
           cached_input_tokens = $4,
           output_tokens = $5,
           thinking_tokens = $6,
           total_tokens = $7,
           estimated_cost_usd = $8::numeric,
           estimated_cost_eur = $9::numeric,
           error_code = NULL,
           lease_expires_at = NULL,
           completed_at = CURRENT_TIMESTAMP
       WHERE attempt_id = $1 AND worker_claim_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [
        attemptId,
        workerClaimId,
        result.usage.promptTokens,
        result.usage.cachedInputTokens,
        result.usage.outputTokens,
        result.usage.thinkingTokens,
        result.usage.totalTokens,
        cost ? formatMicroAmount(cost.usdMicro) : null,
        cost && cost.eurMicro !== null ? formatMicroAmount(cost.eurMicro) : null,
      ],
    );
    if (!updated.rows[0]) {
      await withTransaction((client) =>
        reconcileDeletedAccountReservation(client, attemptId, result.usage),
        pool,
      );
      return null;
    }
    await recheckQueuedRequests(pool, {
      queueStatuses: ["queued_budget"],
    });
    return {
      ...toPublicMetadata(updated.rows[0]),
      responseText: result.text,
    };
  }

  if (result.outcome === "retryable_not_processed") {
    const updated = await pool.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'failed_retryable',
           reserved_tokens = 0,
           reserved_usd = NULL,
           reserved_eur = NULL,
           error_code = $3,
           lease_expires_at = NULL,
           completed_at = CURRENT_TIMESTAMP
       WHERE attempt_id = $1 AND worker_claim_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [attemptId, workerClaimId, result.errorCode],
    );
    if (!updated.rows[0]) {
      await pool.query(
        `UPDATE deleted_account_reservations
         SET reconciled = true, reconciled_at = CURRENT_TIMESTAMP
         WHERE attempt_id = $1 AND reconciled = false`,
        [attemptId],
      );
      return null;
    }
    await recheckQueuedRequests(pool, {
      queueStatuses: ["queued_budget"],
    });
    return toPublicMetadata(updated.rows[0]);
  }

  if (result.outcome === "terminal_client_error") {
    const updated = await pool.query<RawAiRequestRow>(
      `UPDATE ai_requests
       SET status = 'failed_terminal',
           reserved_tokens = 0,
           reserved_usd = NULL,
           reserved_eur = NULL,
           error_code = $3,
           lease_expires_at = NULL,
           completed_at = CURRENT_TIMESTAMP
       WHERE attempt_id = $1 AND worker_claim_id = $2
       RETURNING ${REQUEST_SELECT_COLUMNS}`,
      [attemptId, workerClaimId, result.errorCode],
    );
    if (!updated.rows[0]) {
      await pool.query(
        `UPDATE deleted_account_reservations
         SET reconciled = true, reconciled_at = CURRENT_TIMESTAMP
         WHERE attempt_id = $1 AND reconciled = false`,
        [attemptId],
      );
      return null;
    }
    await recheckQueuedRequests(pool, {
      queueStatuses: ["queued_budget"],
    });
    return toPublicMetadata(updated.rows[0]);
  }

  // Ambiguous / timeout: keep reservation counted until confirmed or monthly reset.
  const updated = await pool.query<RawAiRequestRow>(
    `UPDATE ai_requests
     SET status = 'unconfirmed',
         error_code = $3,
         lease_expires_at = NULL,
         completed_at = CURRENT_TIMESTAMP
     WHERE attempt_id = $1 AND worker_claim_id = $2
     RETURNING ${REQUEST_SELECT_COLUMNS}`,
    [attemptId, workerClaimId, result.errorCode],
  );
  return updated.rows[0] ? toPublicMetadata(updated.rows[0]) : null;
}

/**
 * Resets matching queued_* requests (that still have encrypted staged content and valid
 * confirmation binding) back to 'confirmed' so they can be re-evaluated for dispatch.
 */
export async function recheckQueuedRequests(
  db: QueryExecutor,
  options: {
    accountId?: number;
    queueStatuses?: Array<"queued_budget" | "queued_pricing" | "queued_fx">;
  } = {},
): Promise<number> {
  const statuses =
    options.queueStatuses && options.queueStatuses.length > 0
      ? options.queueStatuses
      : (["queued_budget", "queued_pricing", "queued_fx"] as const);

  if (options.accountId !== undefined) {
    const result = await db.query(
      `UPDATE ai_requests
       SET status = 'confirmed',
           block_reason = NULL
       WHERE account_id = $1
         AND status = ANY($2::text[])
         AND staged_payload_ciphertext IS NOT NULL
         AND (
           requires_preview = false
           OR (confirmed_hash IS NOT NULL AND payload_hash IS NOT NULL AND confirmed_hash = payload_hash)
         )`,
      [options.accountId, [...statuses]],
    );
    return result.rowCount ?? 0;
  }

  const result = await db.query(
    `UPDATE ai_requests
     SET status = 'confirmed',
         block_reason = NULL
     WHERE status = ANY($1::text[])
       AND staged_payload_ciphertext IS NOT NULL
       AND (
         requires_preview = false
         OR (confirmed_hash IS NOT NULL AND payload_hash IS NOT NULL AND confirmed_hash = payload_hash)
       )`,
    [[...statuses]],
  );
  return result.rowCount ?? 0;
}

/**
 * Transitions stale in-flight 'dispatching' rows (e.g. process crash/restart mid-call)
 * to 'unconfirmed' while keeping their reservation active and staged payload wiped.
 */
export async function recoverStaleDispatchingRequests(
  db: QueryExecutor,
  includeAllActive = false,
): Promise<number> {
  const result = includeAllActive
    ? await db.query(
        `UPDATE ai_requests
         SET status = 'unconfirmed',
             error_code = 'RESTART_UNCONFIRMED',
             staged_payload_ciphertext = NULL,
             staged_payload_iv = NULL,
             staged_payload_tag = NULL,
             lease_expires_at = NULL,
             completed_at = CURRENT_TIMESTAMP
         WHERE status = 'dispatching'`,
      )
    : await db.query(
        `UPDATE ai_requests
         SET status = 'unconfirmed',
             error_code = 'LEASE_EXPIRED',
             staged_payload_ciphertext = NULL,
             staged_payload_iv = NULL,
             staged_payload_tag = NULL,
             lease_expires_at = NULL,
             completed_at = CURRENT_TIMESTAMP
         WHERE status = 'dispatching'
           AND (lease_expires_at IS NULL OR lease_expires_at <= CURRENT_TIMESTAMP)`,
      );
  return result.rowCount ?? 0;
}

/** Lists 30-day metadata-only AI request logs for an account (never includes prompt/response bodies). */
export async function listAccountAiLogs(
  db: QueryExecutor,
  accountId: number,
  limit = 50,
): Promise<AiRequestPublicState[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const result = await db.query<RawAiRequestRow>(
    `SELECT ${REQUEST_SELECT_COLUMNS}
     FROM ai_requests
     WHERE account_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [accountId, safeLimit],
  );
  return result.rows.map(toPublicMetadata);
}
