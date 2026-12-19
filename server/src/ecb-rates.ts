import type { QueryExecutor } from "./db.ts";

const ECB_USD_EUR_URL =
  "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=1&format=csvdata";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const POSITIVE_DECIMAL_PATTERN = /^\d{1,4}(\.\d{1,6})?$/;

export interface ParsedEcbRate {
  rateDate: string;
  usdPerEur: string;
}

export interface ExchangeRateRow {
  rateDate: string;
  usdPerEur: string;
  fetchedAt: string;
}

export interface EcbFetchDeps {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
  force?: boolean;
}

/** Parses an ECB EXR CSV payload and returns the latest valid USD/EUR observation, or null. */
export function parseEcbCsv(csvText: string): ParsedEcbRate | null {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length < 2) {
    return null;
  }

  const headers = lines[0].split(",");
  const periodIdx = headers.indexOf("TIME_PERIOD");
  const valueIdx = headers.indexOf("OBS_VALUE");
  if (periodIdx < 0 || valueIdx < 0) {
    return null;
  }

  const cols = lines[lines.length - 1].split(",");
  const rateDate = cols[periodIdx]?.trim() ?? "";
  const rawValue = cols[valueIdx]?.trim() ?? "";
  if (!DATE_PATTERN.test(rateDate) || !POSITIVE_DECIMAL_PATTERN.test(rawValue)) {
    return null;
  }

  const numericValue = Number(rawValue);
  if (!Number.isFinite(numericValue) || numericValue <= 0 || numericValue > 1000) {
    return null;
  }

  return { rateDate, usdPerEur: rawValue };
}

/** Returns the latest cached ECB USD/EUR rate from PostgreSQL, or null if none exists yet. */
export async function getLatestExchangeRate(
  db: QueryExecutor,
): Promise<ExchangeRateRow | null> {
  const result = await db.query<{
    rate_date: string;
    usd_per_eur: string;
    fetched_at: Date;
  }>(
    `SELECT rate_date::text, usd_per_eur::text, fetched_at
     FROM exchange_rates
     ORDER BY rate_date DESC
     LIMIT 1`,
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    rateDate: row.rate_date,
    usdPerEur: row.usd_per_eur,
    fetchedAt: row.fetched_at.toISOString(),
  };
}

/**
 * Fetches the latest ECB USD/EUR reference rate once per 24 hours (or when force=true)
 * and upserts it into exchange_rates. Preserves the cached rate on network outages.
 */
export async function refreshEcbRateIfStale(
  db: QueryExecutor,
  deps: EcbFetchDeps = {},
): Promise<{ status: "updated" | "fresh" | "unavailable"; rate: ExchangeRateRow | null }> {
  const now = deps.now ? deps.now() : new Date();
  const cached = await getLatestExchangeRate(db);
  if (
    !deps.force &&
    cached &&
    now.getTime() - new Date(cached.fetchedAt).getTime() < ONE_DAY_MS
  ) {
    return { status: "fresh", rate: cached };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 10_000;
  try {
    const response = await fetchFn(ECB_USD_EUR_URL, {
      method: "GET",
      headers: { Accept: "text/csv" },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { status: "unavailable", rate: cached };
    }
    const text = await response.text();
    const parsed = parseEcbCsv(text);
    if (!parsed) {
      return { status: "unavailable", rate: cached };
    }
    const upserted = await db.query<{
      rate_date: string;
      usd_per_eur: string;
      fetched_at: Date;
    }>(
      `INSERT INTO exchange_rates (rate_date, usd_per_eur, fetched_at)
       VALUES ($1::date, $2::numeric, CURRENT_TIMESTAMP)
       ON CONFLICT (rate_date) DO UPDATE
       SET usd_per_eur = EXCLUDED.usd_per_eur,
           fetched_at = CURRENT_TIMESTAMP
       RETURNING rate_date::text, usd_per_eur::text, fetched_at`,
      [parsed.rateDate, parsed.usdPerEur],
    );
    const row = upserted.rows[0];
    return {
      status: "updated",
      rate: {
        rateDate: row.rate_date,
        usdPerEur: row.usd_per_eur,
        fetchedAt: row.fetched_at.toISOString(),
      },
    };
  } catch {
    return { status: "unavailable", rate: cached };
  }
}
