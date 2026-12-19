import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateCostMicro,
  formatMicroAmount,
  getHelsinkiBillingMonth,
  getNextHelsinkiResetIso,
  parseUsdPerEurMicro,
} from "../src/ai-limits.ts";

test("getHelsinkiBillingMonth and getNextHelsinkiResetIso respect Europe/Helsinki midnight (EET/EEST)", () => {
  // Winter (EET = UTC+2): 2026-01-31T21:59:59Z is 2026-01-31 23:59:59 in Helsinki.
  assert.equal(getHelsinkiBillingMonth(new Date("2026-01-31T21:59:59Z")), "2026-01");
  // One second later is 2026-02-01 00:00:00 in Helsinki.
  assert.equal(getHelsinkiBillingMonth(new Date("2026-01-31T22:00:00Z")), "2026-02");
  assert.equal(
    getNextHelsinkiResetIso(new Date("2026-01-15T12:00:00Z")),
    "2026-01-31T22:00:00.000Z",
  );

  // Summer (EEST = UTC+3): 2026-06-30T20:59:59Z is 2026-06-30 23:59:59 in Helsinki.
  assert.equal(getHelsinkiBillingMonth(new Date("2026-06-30T20:59:59Z")), "2026-06");
  assert.equal(getHelsinkiBillingMonth(new Date("2026-06-30T21:00:00Z")), "2026-07");
  assert.equal(
    getNextHelsinkiResetIso(new Date("2026-06-15T12:00:00Z")),
    "2026-06-30T21:00:00.000Z",
  );
});

test("calculateCostMicro computes exact micro-USD and micro-EUR with cached and thinking tokens", () => {
  const prices = {
    inputUsdPerMillion: "1.000000",
    cachedInputUsdPerMillion: "0.250000",
    outputUsdPerMillion: "4.000000",
  };
  const usdPerEurMicro = parseUsdPerEurMicro("1.250000");

  // 1000 prompt (400 cached -> 600 uncached @ $1/M = 600 microUSD, 400 cached @ $0.25/M = 100 microUSD)
  // 200 output + 300 thinking = 500 billable @ $4/M = 2000 microUSD
  // Total = 2700 microUSD = $0.002700
  // At 1.25 USD/EUR => 2700 / 1.25 = 2160 microEUR = €0.002160
  const result = calculateCostMicro(
    {
      promptTokens: 1000,
      cachedInputTokens: 400,
      outputTokens: 200,
      thinkingTokens: 300,
    },
    prices,
    usdPerEurMicro,
    "nearest",
  );

  assert.equal(result.usdMicro, 2700n);
  assert.equal(result.eurMicro, 2160n);
  assert.equal(formatMicroAmount(result.usdMicro), "0.002700");
  assert.equal(formatMicroAmount(result.eurMicro ?? 0n), "0.002160");

  // Reservation rounding ("ceil") rounds up non-exact fractions.
  const roundedUp = calculateCostMicro(
    { promptTokens: 1, cachedInputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
    { inputUsdPerMillion: "0.300000", cachedInputUsdPerMillion: "0.030000", outputUsdPerMillion: "2.500000" },
    parseUsdPerEurMicro("1.150000"),
    "ceil",
  );
  assert.equal(roundedUp.usdMicro, 1n);
  assert.equal(roundedUp.eurMicro, 1n);
});
