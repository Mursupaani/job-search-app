import { readErrorMessage } from "./api.ts";

export type CurrencyCode = "USD" | "EUR";

export interface ModelPriceEntry {
  modelId: string;
  displayName: string;
  supportsAssessment: boolean;
  supportsDrafting: boolean;
  inputUsdPerMillion: string;
  cachedInputUsdPerMillion: string;
  outputUsdPerMillion: string;
  verifiedAt: string;
  updatedAt: string;
}

export interface ExchangeRateInfo {
  rateDate: string;
  usdPerEur: string;
  fetchedAt: string;
}

export interface AccountAiSettingsData {
  assessmentModel: string | null;
  draftingModel: string | null;
  previewBeforeSend: boolean;
  autoReassessOnProfileChange?: boolean;
  monthlyTokenLimit: string | null;
  monthlySpendingCapAmount: string | null;
  monthlySpendingCapCurrency: CurrencyCode | null;
}

export interface AppAiStatusData {
  encryptionKeyConfigured: boolean;
  encryptionKeyError?: string | null;
  geminiKeyConfigured: boolean;
  geminiKeyUpdatedAt?: string | null;
  appMonthlySpendingCapAmount: string | null;
  appMonthlySpendingCapCurrency: CurrencyCode | null;
  updatedAt?: string | null;
}

export interface AccountMonthlyUsageData {
  billingMonth: string;
  nextResetIso: string;
  confirmedTokens: string;
  reservedAndUnconfirmedTokens: string;
  confirmedUsd: string;
  confirmedEur: string;
  reservedAndUnconfirmedUsd: string;
  reservedAndUnconfirmedEur: string;
  unconfirmedCount: number;
  hasUnpricedRequests: boolean;
  monthlyTokenLimit: string | null;
  tokensRemaining: string | null;
  tokenUsageWarning90: boolean;
  monthlySpendingCapAmount: string | null;
  monthlySpendingCapCurrency: CurrencyCode | null;
}

export interface AiSettingsResponse {
  settings: AccountAiSettingsData;
  appStatus: Pick<
    AppAiStatusData,
    | "geminiKeyConfigured"
    | "encryptionKeyConfigured"
    | "appMonthlySpendingCapAmount"
    | "appMonthlySpendingCapCurrency"
  >;
  models: ModelPriceEntry[];
  exchangeRate: ExchangeRateInfo | null;
  usage: AccountMonthlyUsageData;
}

export interface UncertainSpan {
  id: string;
  kind: "partial_name" | "partial_org" | "email" | "url" | "handle" | "address" | "digits";
  start: number;
  end: number;
  text: string;
  snippet: string;
  reason: string;
  suggestedReplacement: string;
}

export interface SpanResolutionInput {
  spanId: string;
  action: "edit" | "remove" | "keep_safe";
  replacement?: string;
}

export interface AiRequestState {
  attemptId: string;
  taskType: string;
  modelId: string;
  billingMonth: string;
  status: string;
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
  } | null;
  uncertainSpans?: UncertainSpan[];
  autoRedactions?: number;
  confirmNonce?: string;
  responseText?: string;
}

export interface AdminOverviewResponse {
  appStatus: AppAiStatusData;
  models: ModelPriceEntry[];
  exchangeRate: ExchangeRateInfo | null;
  breakdown: {
    billingMonth: string;
    nextResetIso: string;
    accounts: Array<{
      accountId: number;
      username: string | null;
      role: string;
      confirmedTokens: string;
      reservedAndUnconfirmedTokens: string;
      confirmedUsd: string;
      confirmedEur: string;
      reservedAndUnconfirmedUsd: string;
      reservedAndUnconfirmedEur: string;
      unconfirmedCount: number;
      hasUnpricedRequests: boolean;
    }>;
    deletedAccountCarryover: {
      confirmedUsd: string;
      confirmedEur: string;
      reservedUsd: string;
      reservedEur: string;
      hasUnpricedRequests: boolean;
    };
    totals: {
      confirmedUsd: string;
      confirmedEur: string;
      reservedAndUnconfirmedUsd: string;
      reservedAndUnconfirmedEur: string;
      hasUnpricedRequests: boolean;
    };
  };
}

export type ApiOutcome<T> =
  | { status: "ok"; data: T }
  | { status: "error"; httpStatus: number; message: string }
  | { status: "unauthenticated" }
  | { status: "forbidden" };

async function requestJson<T>(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch = fetch,
): Promise<ApiOutcome<T>> {
  const response = await fetchFn(url, {
    ...init,
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) {
    return { status: "unauthenticated" };
  }
  if (response.status === 403) {
    return { status: "forbidden" };
  }
  if (!response.ok) {
    const message = await readErrorMessage(response, `Request failed (${response.status}).`);
    return { status: "error", httpStatus: response.status, message };
  }
  const data = (await response.json()) as T;
  return { status: "ok", data };
}

export function fetchAiSettings(fetchFn: typeof fetch = fetch) {
  return requestJson<AiSettingsResponse>("/api/ai/settings", { method: "GET" }, fetchFn);
}

export function saveAiSettings(
  settings: AccountAiSettingsData,
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ settings: AccountAiSettingsData; usage: AccountMonthlyUsageData }>(
    "/api/ai/settings",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    },
    fetchFn,
  );
}

export function fetchAiLogs(fetchFn: typeof fetch = fetch) {
  return requestJson<{ logs: AiRequestState[] }>("/api/ai/logs", { method: "GET" }, fetchFn);
}

export function createGatewayTestRequest(
  input: {
    modelId: string;
    promptText: string;
    maxOutputTokens: number;
    includeConfirmedProfile: boolean;
  },
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ request: AiRequestState }>(
    "/api/ai/requests",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    fetchFn,
  );
}

export function fetchAiRequest(attemptId: string, fetchFn: typeof fetch = fetch) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}`,
    { method: "GET" },
    fetchFn,
  );
}

export function resolveAiRequestSpansApi(
  attemptId: string,
  resolutions: SpanResolutionInput[],
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}/resolve-spans`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolutions }),
    },
    fetchFn,
  );
}

export function updateAiPreviewPrompt(
  attemptId: string,
  promptText: string,
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}/preview`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptText }),
    },
    fetchFn,
  );
}

export function sendAiRequestPreview(attemptId: string, fetchFn: typeof fetch = fetch) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}/send`,
    { method: "POST" },
    fetchFn,
  );
}

export function confirmAiRequestDispatch(
  attemptId: string,
  payloadHashHex: string,
  confirmNonce: string,
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payloadHashHex, confirmNonce }),
    },
    fetchFn,
  );
}

export function cancelAiRequestApi(attemptId: string, fetchFn: typeof fetch = fetch) {
  return requestJson<{ request: AiRequestState }>(
    `/api/ai/requests/${encodeURIComponent(attemptId)}/cancel`,
    { method: "POST" },
    fetchFn,
  );
}

export function fetchAdminAiOverview(month?: string, fetchFn: typeof fetch = fetch) {
  const query = month ? `?month=${encodeURIComponent(month)}` : "";
  return requestJson<AdminOverviewResponse>(
    `/api/admin/ai/overview${query}`,
    { method: "GET" },
    fetchFn,
  );
}

export function saveAdminGeminiKey(apiKey: string, fetchFn: typeof fetch = fetch) {
  return requestJson<{ appStatus: AppAiStatusData }>(
    "/api/admin/ai/key",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    },
    fetchFn,
  );
}

export function clearAdminGeminiKey(fetchFn: typeof fetch = fetch) {
  return requestJson<{ appStatus: AppAiStatusData }>(
    "/api/admin/ai/key",
    { method: "DELETE" },
    fetchFn,
  );
}

export function saveAdminAppCap(
  amount: string | null,
  currency: CurrencyCode | null,
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ appStatus: AppAiStatusData }>(
    "/api/admin/ai/cap",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount, currency }),
    },
    fetchFn,
  );
}

export function fetchAdminAvailableModels(fetchFn: typeof fetch = fetch) {
  return requestJson<{ models: Array<{ modelId: string; displayName: string }> }>(
    "/api/admin/ai/models/available",
    { method: "GET" },
    fetchFn,
  );
}

export function saveAdminModelPrice(
  modelId: string,
  entry: {
    displayName: string;
    inputUsdPerMillion: string;
    cachedInputUsdPerMillion: string;
    outputUsdPerMillion: string;
    supportsAssessment: boolean;
    supportsDrafting: boolean;
  },
  fetchFn: typeof fetch = fetch,
) {
  return requestJson<{ models: ModelPriceEntry[] }>(
    `/api/admin/ai/models/${encodeURIComponent(modelId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    },
    fetchFn,
  );
}

export function deleteAdminModelPrice(modelId: string, fetchFn: typeof fetch = fetch) {
  return requestJson<{ models: ModelPriceEntry[] }>(
    `/api/admin/ai/models/${encodeURIComponent(modelId)}`,
    { method: "DELETE" },
    fetchFn,
  );
}

export function refreshAdminExchangeRate(fetchFn: typeof fetch = fetch) {
  return requestJson<{ status: "updated" | "fresh" | "unavailable"; rate: ExchangeRateInfo | null }>(
    "/api/admin/ai/exchange-rate/refresh",
    { method: "POST" },
    fetchFn,
  );
}
