import type { QueryExecutor } from "./db.ts";
import { getLatestExchangeRate } from "./ecb-rates.ts";

const MICRO_SCALE = 1_000_000n;
const BILLING_MONTH_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Helsinki",
  year: "numeric",
  month: "2-digit",
});

const HELSINKI_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export interface ModelPricingSnapshot {
  modelId: string;
  inputUsdPerMillion: string;
  cachedInputUsdPerMillion: string;
  outputUsdPerMillion: string;
  verifiedAt?: string;
}

export interface TokenUsageCounts {
  promptTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}

export interface CalculatedCostMicro {
  usdMicro: bigint;
  eurMicro: bigint | null;
}

export type CurrencyCode = "USD" | "EUR";

export interface ReserveUsageParams {
  accountId: number;
  modelId: string;
  billingMonth: string;
  estimatedInputTokens: number;
  maxOutputTokens: number;
}

export type ReserveUsageResult =
  | {
      allowed: true;
      reservedTokens: bigint;
      reservedUsd: string | null;
      reservedEur: string | null;
      pricingSnapshot: ModelPricingSnapshot | null;
      fxRateDate: string | null;
      fxUsdPerEur: string | null;
      pricingMissing: boolean;
    }
  | {
      allowed: false;
      queueStatus: "queued_budget" | "queued_pricing" | "queued_fx";
      blockReason:
        | "account_token_limit"
        | "account_spending_cap"
        | "app_spending_cap"
        | "missing_pricing"
        | "missing_exchange_rate";
    };

export interface AccountMonthlyUsageSummary {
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

export interface AdminMonthlyUsageRow {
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
}

export interface AdminMonthlyUsageBreakdown {
  billingMonth: string;
  nextResetIso: string;
  accounts: AdminMonthlyUsageRow[];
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
}

/** Returns the YYYY-MM billing month in Europe/Helsinki for the given timestamp. */
export function getHelsinkiBillingMonth(now: Date = new Date()): string {
  const parts = BILLING_MONTH_FORMATTER.formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  if (!year || !month) {
    throw new Error("Could not format Europe/Helsinki billing month");
  }
  return `${year}-${month}`;
}

function getHelsinkiOffsetMs(utcMs: number): number {
  const parts = HELSINKI_PARTS_FORMATTER.formatToParts(new Date(utcMs));
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const year = pick("year");
  const month = pick("month");
  const day = pick("day");
  const hour = pick("hour") === 24 ? 0 : pick("hour");
  const minute = pick("minute");
  const second = pick("second");
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - utcMs;
}

/** Returns the UTC ISO timestamp of midnight on the 1st of next month in Europe/Helsinki. */
export function getNextHelsinkiResetIso(now: Date = new Date()): string {
  const [yearStr, monthStr] = getHelsinkiBillingMonth(now).split("-");
  let nextYear = Number(yearStr);
  let nextMonth = Number(monthStr) + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const naiveUtc = Date.UTC(nextYear, nextMonth - 1, 1, 0, 0, 0);
  const offsetFirst = getHelsinkiOffsetMs(naiveUtc);
  let candidate = naiveUtc - offsetFirst;
  const offsetSecond = getHelsinkiOffsetMs(candidate);
  if (offsetSecond !== offsetFirst) {
    candidate = naiveUtc - offsetSecond;
  }
  return new Date(candidate).toISOString();
}

/** Parses a non-negative decimal string with up to 6 fractional digits into scaled BigInt (10^6). */
export function parseDecimalToMicro(raw: string | null | undefined): bigint {
  if (!raw) {
    return 0n;
  }
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal amount: ${trimmed}`);
  }
  const whole = BigInt(match[1]);
  const frac = (match[2] ?? "").slice(0, 6).padEnd(6, "0");
  return whole * MICRO_SCALE + BigInt(frac);
}

/** Parses an ECB USD/EUR decimal string into scaled BigInt (10^6). */
export function parseUsdPerEurMicro(raw: string): bigint {
  const value = parseDecimalToMicro(raw);
  if (value <= 0n) {
    throw new Error("FX rate must be positive");
  }
  return value;
}

/** Formats a non-negative micro-scaled BigInt (10^6) as a fixed 6-decimal string. */
export function formatMicroAmount(micro: bigint): string {
  const safe = micro < 0n ? 0n : micro;
  const whole = safe / MICRO_SCALE;
  const frac = (safe % MICRO_SCALE).toString().padStart(6, "0");
  return `${whole}.${frac}`;
}

function divRound(numerator: bigint, denominator: bigint, mode: "ceil" | "nearest"): bigint {
  if (numerator <= 0n) {
    return 0n;
  }
  if (mode === "ceil") {
    return (numerator + denominator - 1n) / denominator;
  }
  return (numerator + denominator / 2n) / denominator;
}

/** Computes exact micro-USD and optional micro-EUR costs from token counts and snapshot rates. */
export function calculateCostMicro(
  usage: TokenUsageCounts,
  prices: Pick<
    ModelPricingSnapshot,
    "inputUsdPerMillion" | "cachedInputUsdPerMillion" | "outputUsdPerMillion"
  >,
  usdPerEurMicro: bigint | null,
  mode: "ceil" | "nearest" = "nearest",
): CalculatedCostMicro {
  const prompt = BigInt(Math.max(0, Math.trunc(usage.promptTokens)));
  const cached = BigInt(Math.max(0, Math.min(Math.trunc(usage.cachedInputTokens), Math.trunc(usage.promptTokens))));
  const uncachedPrompt = prompt - cached;
  const outputBillable = BigInt(
    Math.max(0, Math.trunc(usage.outputTokens)) + Math.max(0, Math.trunc(usage.thinkingTokens)),
  );

  const inputRateMicro = parseDecimalToMicro(prices.inputUsdPerMillion);
  const cachedRateMicro = parseDecimalToMicro(prices.cachedInputUsdPerMillion);
  const outputRateMicro = parseDecimalToMicro(prices.outputUsdPerMillion);

  // Rates are already USD per 1,000,000 tokens scaled by 10^6 => product / 10^6 gives micro-USD.
  const numeratorMicro =
    uncachedPrompt * inputRateMicro +
    cached * cachedRateMicro +
    outputBillable * outputRateMicro;
  const usdMicro = divRound(numeratorMicro, MICRO_SCALE, mode);

  const eurMicro =
    usdPerEurMicro && usdPerEurMicro > 0n
      ? divRound(usdMicro * MICRO_SCALE, usdPerEurMicro, mode)
      : null;

  return { usdMicro, eurMicro };
}

/** Fetches the stored pricing row for a model ID, or null if unpriced. */
export async function getModelPricing(
  db: QueryExecutor,
  modelId: string,
): Promise<ModelPricingSnapshot | null> {
  const result = await db.query<{
    model_id: string;
    input_usd_per_million: string;
    cached_input_usd_per_million: string;
    output_usd_per_million: string;
    verified_at: Date;
  }>(
    `SELECT model_id,
            input_usd_per_million::text,
            cached_input_usd_per_million::text,
            output_usd_per_million::text,
            verified_at
     FROM model_prices
     WHERE model_id = $1`,
    [modelId],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    modelId: row.model_id,
    inputUsdPerMillion: row.input_usd_per_million,
    cachedInputUsdPerMillion: row.cached_input_usd_per_million,
    outputUsdPerMillion: row.output_usd_per_million,
    verifiedAt: row.verified_at.toISOString(),
  };
}

/**
 * Atomically checks personal token limit, personal spending cap, and shared app spending cap
 * under a per-billing-month PostgreSQL advisory transaction lock.
 * Must be called inside an active BEGIN ... COMMIT transaction.
 */
export async function checkAndReserveUsage(
  client: QueryExecutor,
  params: ReserveUsageParams,
): Promise<ReserveUsageResult> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [`ai_budget:${params.billingMonth}`],
  );

  const appSettingsResult = await client.query<{
    monthly_spending_cap_amount: string | null;
    monthly_spending_cap_currency: CurrencyCode | null;
  }>(
    `SELECT monthly_spending_cap_amount::text, monthly_spending_cap_currency
     FROM app_ai_settings WHERE id = 1 FOR SHARE`,
  );
  const appCapAmount = appSettingsResult.rows[0]?.monthly_spending_cap_amount ?? null;
  const appCapCurrency = appSettingsResult.rows[0]?.monthly_spending_cap_currency ?? null;

  const accountSettingsResult = await client.query<{
    monthly_token_limit: string | null;
    monthly_spending_cap_amount: string | null;
    monthly_spending_cap_currency: CurrencyCode | null;
  }>(
    `SELECT monthly_token_limit::text,
            monthly_spending_cap_amount::text,
            monthly_spending_cap_currency
     FROM account_ai_settings
     WHERE account_id = $1
     FOR SHARE`,
    [params.accountId],
  );
  const accountTokenLimit =
    accountSettingsResult.rows[0]?.monthly_token_limit !== null &&
    accountSettingsResult.rows[0]?.monthly_token_limit !== undefined
      ? BigInt(accountSettingsResult.rows[0].monthly_token_limit)
      : null;
  const accountCapAmount = accountSettingsResult.rows[0]?.monthly_spending_cap_amount ?? null;
  const accountCapCurrency = accountSettingsResult.rows[0]?.monthly_spending_cap_currency ?? null;

  const needsMoneyCap = appCapAmount !== null || accountCapAmount !== null;
  const needsEur = appCapCurrency === "EUR" || accountCapCurrency === "EUR";

  const pricing = await getModelPricing(client, params.modelId);
  if (needsMoneyCap && !pricing) {
    return { allowed: false, queueStatus: "queued_pricing", blockReason: "missing_pricing" };
  }

  const latestFx = await getLatestExchangeRate(client);
  if (needsEur && !latestFx) {
    return { allowed: false, queueStatus: "queued_fx", blockReason: "missing_exchange_rate" };
  }

  const reservedTokens = BigInt(
    Math.max(1, Math.trunc(params.estimatedInputTokens) + Math.trunc(params.maxOutputTokens)),
  );
  const fxMicro = latestFx ? parseUsdPerEurMicro(latestFx.usdPerEur) : null;
  const cost = pricing
    ? calculateCostMicro(
        {
          promptTokens: params.estimatedInputTokens,
          cachedInputTokens: 0,
          outputTokens: params.maxOutputTokens,
          thinkingTokens: 0,
        },
        pricing,
        fxMicro,
        "ceil",
      )
    : null;

  // Check personal token limit (confirmed + active reservations/unconfirmed)
  if (accountTokenLimit !== null) {
    const tokenUsage = await client.query<{ total: string }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN status = 'succeeded' THEN COALESCE(total_tokens, 0)::bigint
           WHEN status IN ('dispatching', 'unconfirmed') THEN reserved_tokens
           ELSE 0
         END
       ), 0)::text AS total
       FROM ai_requests
       WHERE account_id = $1 AND billing_month = $2`,
      [params.accountId, params.billingMonth],
    );
    const usedTokens = BigInt(tokenUsage.rows[0]?.total ?? "0");
    if (usedTokens + reservedTokens > accountTokenLimit) {
      return { allowed: false, queueStatus: "queued_budget", blockReason: "account_token_limit" };
    }
  }

  // Check personal spending cap
  if (accountCapAmount !== null && accountCapCurrency !== null && cost !== null) {
    const column = accountCapCurrency === "EUR" ? "estimated_cost_eur" : "estimated_cost_usd";
    const reserveCol = accountCapCurrency === "EUR" ? "reserved_eur" : "reserved_usd";
    const spendResult = await client.query<{ total: string }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN status = 'succeeded' THEN COALESCE(${column}, 0)
           WHEN status IN ('dispatching', 'unconfirmed') THEN COALESCE(${reserveCol}, 0)
           ELSE 0
         END
       ), 0)::text AS total
       FROM ai_requests
       WHERE account_id = $1 AND billing_month = $2`,
      [params.accountId, params.billingMonth],
    );
    const usedMicro = parseDecimalToMicro(spendResult.rows[0]?.total ?? "0");
    const addMicro = accountCapCurrency === "EUR" ? (cost.eurMicro ?? 0n) : cost.usdMicro;
    if (usedMicro + addMicro > parseDecimalToMicro(accountCapAmount)) {
      return { allowed: false, queueStatus: "queued_budget", blockReason: "account_spending_cap" };
    }
  }

  // Check shared app-wide spending cap (includes deleted account carryover)
  if (appCapAmount !== null && appCapCurrency !== null && cost !== null) {
    const column = appCapCurrency === "EUR" ? "estimated_cost_eur" : "estimated_cost_usd";
    const reserveCol = appCapCurrency === "EUR" ? "reserved_eur" : "reserved_usd";
    const deletedSpendCol = appCapCurrency === "EUR" ? "confirmed_eur" : "confirmed_usd";
    const deletedReserveCol = appCapCurrency === "EUR" ? "reserved_eur" : "reserved_usd";

    const activeRes = await client.query<{ total: string }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN status = 'succeeded' THEN COALESCE(${column}, 0)
           WHEN status IN ('dispatching', 'unconfirmed') THEN COALESCE(${reserveCol}, 0)
           ELSE 0
         END
       ), 0)::text AS total
       FROM ai_requests
       WHERE billing_month = $1`,
      [params.billingMonth],
    );
    const delSpendRes = await client.query<{ total: string }>(
      `SELECT COALESCE(${deletedSpendCol}, 0)::text AS total
       FROM deleted_account_spending
       WHERE billing_month = $1`,
      [params.billingMonth],
    );
    const delReserveRes = await client.query<{ total: string }>(
      `SELECT COALESCE(SUM(COALESCE(${deletedReserveCol}, 0)), 0)::text AS total
       FROM deleted_account_reservations
       WHERE billing_month = $1 AND reconciled = false`,
      [params.billingMonth],
    );

    const totalUsedMicro =
      parseDecimalToMicro(activeRes.rows[0]?.total ?? "0") +
      parseDecimalToMicro(delSpendRes.rows[0]?.total ?? "0") +
      parseDecimalToMicro(delReserveRes.rows[0]?.total ?? "0");
    const addMicro = appCapCurrency === "EUR" ? (cost.eurMicro ?? 0n) : cost.usdMicro;
    if (totalUsedMicro + addMicro > parseDecimalToMicro(appCapAmount)) {
      return { allowed: false, queueStatus: "queued_budget", blockReason: "app_spending_cap" };
    }
  }

  return {
    allowed: true,
    reservedTokens,
    reservedUsd: cost ? formatMicroAmount(cost.usdMicro) : null,
    reservedEur: cost && cost.eurMicro !== null ? formatMicroAmount(cost.eurMicro) : null,
    pricingSnapshot: pricing,
    fxRateDate: latestFx?.rateDate ?? null,
    fxUsdPerEur: latestFx?.usdPerEur ?? null,
    pricingMissing: pricing === null,
  };
}

/** Reads per-account monthly AI usage summary for #ai settings UI. */
export async function getAccountMonthlyUsage(
  db: QueryExecutor,
  accountId: number,
  now: Date = new Date(),
): Promise<AccountMonthlyUsageSummary> {
  const billingMonth = getHelsinkiBillingMonth(now);
  const nextResetIso = getNextHelsinkiResetIso(now);

  const settingsRes = await db.query<{
    monthly_token_limit: string | null;
    monthly_spending_cap_amount: string | null;
    monthly_spending_cap_currency: CurrencyCode | null;
  }>(
    `SELECT monthly_token_limit::text,
            monthly_spending_cap_amount::text,
            monthly_spending_cap_currency
     FROM account_ai_settings
     WHERE account_id = $1`,
    [accountId],
  );
  const settings = settingsRes.rows[0];

  const usageRes = await db.query<{
    confirmed_tokens: string;
    reserved_tokens: string;
    confirmed_usd: string;
    confirmed_eur: string;
    reserved_usd: string;
    reserved_eur: string;
    unconfirmed_count: string;
    has_unpriced: boolean;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'succeeded' THEN COALESCE(total_tokens, 0)::bigint ELSE 0 END), 0)::text AS confirmed_tokens,
       COALESCE(SUM(CASE WHEN status IN ('dispatching', 'unconfirmed') THEN reserved_tokens ELSE 0 END), 0)::text AS reserved_tokens,
       COALESCE(SUM(CASE WHEN status = 'succeeded' THEN COALESCE(estimated_cost_usd, 0) ELSE 0 END), 0)::text AS confirmed_usd,
       COALESCE(SUM(CASE WHEN status = 'succeeded' THEN COALESCE(estimated_cost_eur, 0) ELSE 0 END), 0)::text AS confirmed_eur,
       COALESCE(SUM(CASE WHEN status IN ('dispatching', 'unconfirmed') THEN COALESCE(reserved_usd, 0) ELSE 0 END), 0)::text AS reserved_usd,
       COALESCE(SUM(CASE WHEN status IN ('dispatching', 'unconfirmed') THEN COALESCE(reserved_eur, 0) ELSE 0 END), 0)::text AS reserved_eur,
       COUNT(*) FILTER (WHERE status = 'unconfirmed')::text AS unconfirmed_count,
       COALESCE(BOOL_OR(status IN ('succeeded', 'dispatching', 'unconfirmed') AND pricing_missing = true), false) AS has_unpriced
     FROM ai_requests
     WHERE account_id = $1 AND billing_month = $2`,
    [accountId, billingMonth],
  );

  const row = usageRes.rows[0];
  const confirmedTokens = BigInt(row?.confirmed_tokens ?? "0");
  const reservedTokens = BigInt(row?.reserved_tokens ?? "0");
  const totalCommittedTokens = confirmedTokens + reservedTokens;
  const limit =
    settings?.monthly_token_limit !== null && settings?.monthly_token_limit !== undefined
      ? BigInt(settings.monthly_token_limit)
      : null;
  const remaining = limit !== null ? (limit > totalCommittedTokens ? limit - totalCommittedTokens : 0n) : null;
  const warning90 = limit !== null && totalCommittedTokens * 10n >= limit * 9n;

  return {
    billingMonth,
    nextResetIso,
    confirmedTokens: confirmedTokens.toString(),
    reservedAndUnconfirmedTokens: reservedTokens.toString(),
    confirmedUsd: formatMicroAmount(parseDecimalToMicro(row?.confirmed_usd ?? "0")),
    confirmedEur: formatMicroAmount(parseDecimalToMicro(row?.confirmed_eur ?? "0")),
    reservedAndUnconfirmedUsd: formatMicroAmount(parseDecimalToMicro(row?.reserved_usd ?? "0")),
    reservedAndUnconfirmedEur: formatMicroAmount(parseDecimalToMicro(row?.reserved_eur ?? "0")),
    unconfirmedCount: Number(row?.unconfirmed_count ?? "0"),
    hasUnpricedRequests: Boolean(row?.has_unpriced),
    monthlyTokenLimit: limit !== null ? limit.toString() : null,
    tokensRemaining: remaining !== null ? remaining.toString() : null,
    tokenUsageWarning90: warning90,
    monthlySpendingCapAmount: settings?.monthly_spending_cap_amount ?? null,
    monthlySpendingCapCurrency: settings?.monthly_spending_cap_currency ?? null,
  };
}

/** Reads per-account + deleted-account carryover monthly AI usage for #admin. */
export async function getAdminMonthlyUsageBreakdown(
  db: QueryExecutor,
  billingMonth: string = getHelsinkiBillingMonth(),
): Promise<AdminMonthlyUsageBreakdown> {
  const rowsRes = await db.query<{
    account_id: number;
    username: string | null;
    role: string;
    confirmed_tokens: string;
    reserved_tokens: string;
    confirmed_usd: string;
    confirmed_eur: string;
    reserved_usd: string;
    reserved_eur: string;
    unconfirmed_count: string;
    has_unpriced: boolean;
  }>(
    `SELECT
       a.id AS account_id,
       a.username,
       a.role,
       COALESCE(SUM(CASE WHEN r.status = 'succeeded' THEN COALESCE(r.total_tokens, 0)::bigint ELSE 0 END), 0)::text AS confirmed_tokens,
       COALESCE(SUM(CASE WHEN r.status IN ('dispatching', 'unconfirmed') THEN r.reserved_tokens ELSE 0 END), 0)::text AS reserved_tokens,
       COALESCE(SUM(CASE WHEN r.status = 'succeeded' THEN COALESCE(r.estimated_cost_usd, 0) ELSE 0 END), 0)::text AS confirmed_usd,
       COALESCE(SUM(CASE WHEN r.status = 'succeeded' THEN COALESCE(r.estimated_cost_eur, 0) ELSE 0 END), 0)::text AS confirmed_eur,
       COALESCE(SUM(CASE WHEN r.status IN ('dispatching', 'unconfirmed') THEN COALESCE(r.reserved_usd, 0) ELSE 0 END), 0)::text AS reserved_usd,
       COALESCE(SUM(CASE WHEN r.status IN ('dispatching', 'unconfirmed') THEN COALESCE(r.reserved_eur, 0) ELSE 0 END), 0)::text AS reserved_eur,
       COUNT(r.attempt_id) FILTER (WHERE r.status = 'unconfirmed')::text AS unconfirmed_count,
       COALESCE(BOOL_OR(r.status IN ('succeeded', 'dispatching', 'unconfirmed') AND r.pricing_missing = true), false) AS has_unpriced
     FROM accounts a
     LEFT JOIN ai_requests r
       ON r.account_id = a.id AND r.billing_month = $1
     GROUP BY a.id, a.username, a.role
     ORDER BY a.id ASC`,
    [billingMonth],
  );

  const delSpendRes = await db.query<{
    confirmed_usd: string;
    confirmed_eur: string;
    has_unpriced_requests: boolean;
  }>(
    `SELECT confirmed_usd::text, confirmed_eur::text, has_unpriced_requests
     FROM deleted_account_spending
     WHERE billing_month = $1`,
    [billingMonth],
  );
  const delResRes = await db.query<{
    reserved_usd: string;
    reserved_eur: string;
  }>(
    `SELECT COALESCE(SUM(COALESCE(reserved_usd, 0)), 0)::text AS reserved_usd,
            COALESCE(SUM(COALESCE(reserved_eur, 0)), 0)::text AS reserved_eur
     FROM deleted_account_reservations
     WHERE billing_month = $1 AND reconciled = false`,
    [billingMonth],
  );

  let totalConfUsd = parseDecimalToMicro(delSpendRes.rows[0]?.confirmed_usd ?? "0");
  let totalConfEur = parseDecimalToMicro(delSpendRes.rows[0]?.confirmed_eur ?? "0");
  let totalResUsd = parseDecimalToMicro(delResRes.rows[0]?.reserved_usd ?? "0");
  let totalResEur = parseDecimalToMicro(delResRes.rows[0]?.reserved_eur ?? "0");
  let anyUnpriced = Boolean(delSpendRes.rows[0]?.has_unpriced_requests);

  const accounts: AdminMonthlyUsageRow[] = rowsRes.rows.map((row) => {
    const confUsd = parseDecimalToMicro(row.confirmed_usd);
    const confEur = parseDecimalToMicro(row.confirmed_eur);
    const resUsd = parseDecimalToMicro(row.reserved_usd);
    const resEur = parseDecimalToMicro(row.reserved_eur);
    totalConfUsd += confUsd;
    totalConfEur += confEur;
    totalResUsd += resUsd;
    totalResEur += resEur;
    anyUnpriced = anyUnpriced || row.has_unpriced;
    return {
      accountId: row.account_id,
      username: row.username,
      role: row.role,
      confirmedTokens: row.confirmed_tokens,
      reservedAndUnconfirmedTokens: row.reserved_tokens,
      confirmedUsd: formatMicroAmount(confUsd),
      confirmedEur: formatMicroAmount(confEur),
      reservedAndUnconfirmedUsd: formatMicroAmount(resUsd),
      reservedAndUnconfirmedEur: formatMicroAmount(resEur),
      unconfirmedCount: Number(row.unconfirmed_count),
      hasUnpricedRequests: row.has_unpriced,
    };
  });

  return {
    billingMonth,
    nextResetIso: getNextHelsinkiResetIso(),
    accounts,
    deletedAccountCarryover: {
      confirmedUsd: formatMicroAmount(parseDecimalToMicro(delSpendRes.rows[0]?.confirmed_usd ?? "0")),
      confirmedEur: formatMicroAmount(parseDecimalToMicro(delSpendRes.rows[0]?.confirmed_eur ?? "0")),
      reservedUsd: formatMicroAmount(parseDecimalToMicro(delResRes.rows[0]?.reserved_usd ?? "0")),
      reservedEur: formatMicroAmount(parseDecimalToMicro(delResRes.rows[0]?.reserved_eur ?? "0")),
      hasUnpricedRequests: Boolean(delSpendRes.rows[0]?.has_unpriced_requests),
    },
    totals: {
      confirmedUsd: formatMicroAmount(totalConfUsd),
      confirmedEur: formatMicroAmount(totalConfEur),
      reservedAndUnconfirmedUsd: formatMicroAmount(totalResUsd),
      reservedAndUnconfirmedEur: formatMicroAmount(totalResEur),
      hasUnpricedRequests: anyUnpriced,
    },
  };
}

/**
 * Carries an account's confirmed spending and open/unconfirmed reservations into the
 * anonymized deleted_account_* tables (no account_id or request content) and removes
 * that account's ai_requests and account_ai_settings rows.
 */
export async function deleteAccountAiCarryover(
  client: QueryExecutor,
  accountId: number,
): Promise<void> {
  await client.query(
    `INSERT INTO deleted_account_spending (billing_month, confirmed_usd, confirmed_eur, has_unpriced_requests, updated_at)
     SELECT billing_month,
            COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0),
            COALESCE(SUM(COALESCE(estimated_cost_eur, 0)), 0),
            COALESCE(BOOL_OR(pricing_missing = true), false),
            CURRENT_TIMESTAMP
     FROM ai_requests
     WHERE account_id = $1 AND status = 'succeeded'
     GROUP BY billing_month
     ON CONFLICT (billing_month) DO UPDATE
     SET confirmed_usd = deleted_account_spending.confirmed_usd + EXCLUDED.confirmed_usd,
         confirmed_eur = deleted_account_spending.confirmed_eur + EXCLUDED.confirmed_eur,
         has_unpriced_requests = deleted_account_spending.has_unpriced_requests OR EXCLUDED.has_unpriced_requests,
         updated_at = CURRENT_TIMESTAMP`,
    [accountId],
  );

  await client.query(
    `INSERT INTO deleted_account_reservations (
       attempt_id, billing_month, reserved_usd, reserved_eur, pricing_snapshot,
       fx_rate_date, fx_usd_per_eur, reconciled
     )
     SELECT attempt_id, billing_month, reserved_usd, reserved_eur, pricing_snapshot,
            fx_rate_date, fx_usd_per_eur, false
     FROM ai_requests
     WHERE account_id = $1 AND status IN ('dispatching', 'unconfirmed')
     ON CONFLICT (attempt_id) DO NOTHING`,
    [accountId],
  );

  await client.query("DELETE FROM ai_requests WHERE account_id = $1", [accountId]);
  await client.query("DELETE FROM account_ai_settings WHERE account_id = $1", [accountId]);
}

/** Reconciles an already-sent deleted-account reservation once usage metadata arrives. */
export async function reconcileDeletedAccountReservation(
  client: QueryExecutor,
  attemptId: string,
  usage: TokenUsageCounts,
): Promise<boolean> {
  const locked = await client.query<{
    billing_month: string;
    pricing_snapshot: ModelPricingSnapshot | null;
    fx_usd_per_eur: string | null;
  }>(
    `SELECT billing_month, pricing_snapshot, fx_usd_per_eur::text
     FROM deleted_account_reservations
     WHERE attempt_id = $1 AND reconciled = false
     FOR UPDATE`,
    [attemptId],
  );
  const row = locked.rows[0];
  if (!row) {
    return false;
  }

  const fxMicro = row.fx_usd_per_eur ? parseUsdPerEurMicro(row.fx_usd_per_eur) : null;
  const cost = row.pricing_snapshot
    ? calculateCostMicro(usage, row.pricing_snapshot, fxMicro, "nearest")
    : null;

  await client.query(
    `UPDATE deleted_account_reservations
     SET reconciled = true, reconciled_at = CURRENT_TIMESTAMP
     WHERE attempt_id = $1`,
    [attemptId],
  );

  await client.query(
    `INSERT INTO deleted_account_spending (billing_month, confirmed_usd, confirmed_eur, has_unpriced_requests, updated_at)
     VALUES ($1, $2::numeric, $3::numeric, $4, CURRENT_TIMESTAMP)
     ON CONFLICT (billing_month) DO UPDATE
     SET confirmed_usd = deleted_account_spending.confirmed_usd + EXCLUDED.confirmed_usd,
         confirmed_eur = deleted_account_spending.confirmed_eur + EXCLUDED.confirmed_eur,
         has_unpriced_requests = deleted_account_spending.has_unpriced_requests OR EXCLUDED.has_unpriced_requests,
         updated_at = CURRENT_TIMESTAMP`,
    [
      row.billing_month,
      cost ? formatMicroAmount(cost.usdMicro) : "0",
      cost && cost.eurMicro !== null ? formatMicroAmount(cost.eurMicro) : "0",
      row.pricing_snapshot === null,
    ],
  );
  return true;
}

/** Removes metadata-only ai_requests logs past their 30-day retention window and wipes expired staged previews. */
export async function pruneExpiredAiRequests(db: QueryExecutor): Promise<number> {
  const deleted = await db.query(
    `DELETE FROM ai_requests
     WHERE expires_at <= CURRENT_TIMESTAMP`,
  );
  return deleted.rowCount ?? 0;
}
