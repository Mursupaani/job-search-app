export const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";
const DEFAULT_MODELS_TIMEOUT_MS = 10_000;
const DEFAULT_GENERATE_TIMEOUT_MS = 30_000;

export interface GeminiClientDeps {
  fetchFn?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface GeminiModelInfo {
  modelId: string;
  displayName: string;
}

export type ListModelsResult =
  | { ok: true; models: GeminiModelInfo[] }
  | { ok: false; errorCode: string };

export interface GeminiContentPart {
  text: string;
}

export interface GeminiContentMessage {
  role: "user" | "model";
  parts: GeminiContentPart[];
}

export interface GeminiGenerateRequest {
  modelId: string;
  contents: GeminiContentMessage[];
  maxOutputTokens: number;
  systemInstruction?: string;
  responseMimeType?: "application/json";
  responseJsonSchema?: Record<string, unknown>;
}

export interface GeminiUsageMetadata {
  promptTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
}

export type GeminiGenerateResult =
  | {
      outcome: "ok";
      text: string;
      finishReason: string | null;
      usage: GeminiUsageMetadata;
    }
  | {
      outcome: "retryable_not_processed";
      errorCode: string;
    }
  | {
      outcome: "terminal_client_error";
      errorCode: string;
    }
  | {
      outcome: "ambiguous_unconfirmed";
      errorCode: string;
    };

export interface GeminiClient {
  listSupportedModels: (apiKey: string) => Promise<ListModelsResult>;
  generateContent: (
    apiKey: string,
    request: GeminiGenerateRequest,
  ) => Promise<GeminiGenerateResult>;
}

const PRE_CONNECT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);

function readNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.trunc(value);
}

function getCauseCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    const cause = error.cause as Record<string, unknown>;
    if (typeof cause.code === "string") {
      return cause.code;
    }
  }
  return null;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  return name === "TimeoutError" || name === "AbortError";
}

/**
 * Lists Gemini models supporting `generateContent`.
 * Sends `x-goog-api-key` in request headers (never in URLs) with 0 automatic retries.
 */
export async function listSupportedModels(
  apiKey: string,
  deps: GeminiClientDeps = {},
): Promise<ListModelsResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const baseUrl = (deps.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = deps.timeoutMs ?? DEFAULT_MODELS_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/v1beta/models?pageSize=100`, {
      method: "GET",
      headers: {
        "x-goog-api-key": apiKey,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      return { ok: false, errorCode: "REQUEST_TIMEOUT" };
    }
    return { ok: false, errorCode: "NETWORK_ERROR" };
  }

  if (!response.ok) {
    return { ok: false, errorCode: `HTTP_${response.status}` };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, errorCode: "INVALID_RESPONSE" };
  }

  if (typeof data !== "object" || data === null || !Array.isArray((data as { models?: unknown }).models)) {
    return { ok: false, errorCode: "INVALID_RESPONSE" };
  }

  const models: GeminiModelInfo[] = [];
  for (const item of (data as { models: unknown[] }).models) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const rawName = (item as { name?: unknown }).name;
    const rawDisplayName = (item as { displayName?: unknown }).displayName;
    const methods = (item as { supportedGenerationMethods?: unknown }).supportedGenerationMethods;
    if (
      typeof rawName !== "string" ||
      !Array.isArray(methods) ||
      !methods.includes("generateContent")
    ) {
      continue;
    }
    const modelId = rawName.startsWith("models/") ? rawName.slice("models/".length) : rawName;
    if (!MODEL_ID_PATTERN.test(modelId)) {
      continue;
    }
    const displayName =
      typeof rawDisplayName === "string" && rawDisplayName.trim() !== ""
        ? rawDisplayName.trim().slice(0, 120)
        : modelId;
    models.push({ modelId, displayName });
  }

  return { ok: true, models };
}

/** Returns true when value is a non-null plain object (Object or null prototype), not an array. */
export function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Validates and round-trips a JSON schema object, rejecting non-object or undefined serialization. */
export function normalizeResponseJsonSchema(
  schema: unknown,
  maxBytes?: number,
):
  | { ok: true; schema: Record<string, unknown> }
  | { ok: false; error: string } {
  if (!isPlainJsonObject(schema)) {
    return { ok: false, error: "responseJsonSchema must be a plain JSON object." };
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(schema);
  } catch {
    return { ok: false, error: "responseJsonSchema must be JSON-serializable." };
  }
  if (typeof serialized !== "string") {
    return { ok: false, error: "responseJsonSchema must serialize to a plain JSON object." };
  }
  if (maxBytes !== undefined && Buffer.byteLength(serialized, "utf8") > maxBytes) {
    return { ok: false, error: `responseJsonSchema exceeds the ${Math.floor(maxBytes / 1024)} KiB limit.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return { ok: false, error: "responseJsonSchema must serialize to a plain JSON object." };
  }
  if (!isPlainJsonObject(parsed)) {
    return { ok: false, error: "responseJsonSchema must serialize to a plain JSON object." };
  }
  return { ok: true, schema: parsed };
}

/**
 * Calls POST /v1beta/models/{model}:generateContent with top-level `store: false`,
 * `x-goog-api-key` header, explicit timeout, and strictly 0 automatic retries.
 */
export async function generateContent(
  apiKey: string,
  request: GeminiGenerateRequest,
  deps: GeminiClientDeps = {},
): Promise<GeminiGenerateResult> {
  if (!MODEL_ID_PATTERN.test(request.modelId)) {
    return { outcome: "terminal_client_error", errorCode: "INVALID_MODEL_ID" };
  }

  if (request.responseMimeType !== undefined && request.responseMimeType !== "application/json") {
    return { outcome: "terminal_client_error", errorCode: "INVALID_RESPONSE_MIME_TYPE" };
  }
  let normalizedSchema: Record<string, unknown> | undefined;
  if (request.responseJsonSchema !== undefined) {
    if (request.responseMimeType !== "application/json") {
      return { outcome: "terminal_client_error", errorCode: "INVALID_RESPONSE_SCHEMA" };
    }
    const normalized = normalizeResponseJsonSchema(request.responseJsonSchema);
    if (!normalized.ok) {
      return { outcome: "terminal_client_error", errorCode: "INVALID_RESPONSE_SCHEMA" };
    }
    normalizedSchema = normalized.schema;
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const baseUrl = (deps.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GENERATE_TIMEOUT_MS;

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: Math.max(1, Math.min(65_536, Math.trunc(request.maxOutputTokens))),
  };
  if (request.responseMimeType !== undefined) {
    generationConfig.responseMimeType = request.responseMimeType;
  }
  if (normalizedSchema !== undefined) {
    generationConfig.responseJsonSchema = normalizedSchema;
  }

  const body: Record<string, unknown> = {
    contents: request.contents,
    generationConfig,
    store: false,
  };
  if (request.systemInstruction && request.systemInstruction.trim() !== "") {
    body.systemInstruction = {
      parts: [{ text: request.systemInstruction }],
    };
  }

  let response: Response;
  try {
    response = await fetchFn(
      `${baseUrl}/v1beta/models/${encodeURIComponent(request.modelId)}:generateContent`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      return { outcome: "ambiguous_unconfirmed", errorCode: "REQUEST_TIMEOUT" };
    }
    const causeCode = getCauseCode(error);
    if (causeCode && PRE_CONNECT_ERROR_CODES.has(causeCode)) {
      return { outcome: "retryable_not_processed", errorCode: "CONNECT_ERROR" };
    }
    return { outcome: "ambiguous_unconfirmed", errorCode: "TRANSPORT_ERROR" };
  }

  if (response.status === 429 || response.status === 503) {
    return { outcome: "retryable_not_processed", errorCode: `HTTP_${response.status}` };
  }
  if (response.status >= 400 && response.status < 500) {
    return { outcome: "terminal_client_error", errorCode: `HTTP_${response.status}` };
  }
  if (!response.ok) {
    return { outcome: "ambiguous_unconfirmed", errorCode: `HTTP_${response.status}` };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { outcome: "ambiguous_unconfirmed", errorCode: "INVALID_RESPONSE" };
  }

  if (typeof payload !== "object" || payload === null) {
    return { outcome: "ambiguous_unconfirmed", errorCode: "INVALID_RESPONSE" };
  }

  const record = payload as {
    candidates?: unknown;
    usageMetadata?: unknown;
  };
  const candidates = Array.isArray(record.candidates) ? record.candidates : [];
  const firstCandidate =
    candidates.length > 0 && typeof candidates[0] === "object" && candidates[0] !== null
      ? (candidates[0] as { content?: { parts?: unknown }; finishReason?: unknown })
      : null;
  const parts = Array.isArray(firstCandidate?.content?.parts)
    ? (firstCandidate.content.parts as unknown[])
    : [];
  const text = parts
    .map((part) => {
      if (typeof part !== "object" || part === null) {
        return "";
      }
      const p = part as { text?: unknown; thought?: unknown };
      if (p.thought === true) {
        return "";
      }
      return typeof p.text === "string" ? p.text : "";
    })
    .join("");
  const finishReason =
    typeof firstCandidate?.finishReason === "string" ? firstCandidate.finishReason : null;

  const meta =
    typeof record.usageMetadata === "object" && record.usageMetadata !== null
      ? (record.usageMetadata as Record<string, unknown>)
      : null;

  const promptTokens = readNonNegativeInt(meta?.promptTokenCount);
  const cachedInputTokens = readNonNegativeInt(meta?.cachedContentTokenCount);
  const outputTokens = readNonNegativeInt(meta?.candidatesTokenCount);
  const thinkingTokens = readNonNegativeInt(meta?.thoughtsTokenCount);
  const reportedTotal = readNonNegativeInt(meta?.totalTokenCount);
  const totalTokens =
    reportedTotal > 0 ? reportedTotal : promptTokens + outputTokens + thinkingTokens;

  return {
    outcome: "ok",
    text,
    finishReason,
    usage: {
      promptTokens,
      cachedInputTokens,
      outputTokens,
      thinkingTokens,
      totalTokens,
    },
  };
}

/** Creates an injectable GeminiClient backed by native Node.js fetch. */
export function createGeminiClient(deps: GeminiClientDeps = {}): GeminiClient {
  return {
    listSupportedModels: (apiKey) => listSupportedModels(apiKey, deps),
    generateContent: (apiKey, request) => generateContent(apiKey, request, deps),
  };
}
