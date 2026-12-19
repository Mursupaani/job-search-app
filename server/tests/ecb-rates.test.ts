import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEcbCsv } from "../src/ecb-rates.ts";

test("parseEcbCsv parses valid ECB EXR CSV responses and rejects malformed ones", () => {
  const validCsv = [
    "DATAFLOW,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION,COVERAGE,DECIMALS,NAT_TITLE,SOURCE_AGENCY,SOURCE_PUB,TITLE,TITLE_COMPL,UNIT,UNIT_MULT",
    "ESTAT:EXR(1.0),D,USD,EUR,SP00,A,2026-12-18,1.1523,A,F,,,P1D,,A,,,,,,,,,,,,,,,,,USD,0",
  ].join("\n");

  assert.deepEqual(parseEcbCsv(validCsv), {
    rateDate: "2026-12-18",
    usdPerEur: "1.1523",
  });

  assert.equal(parseEcbCsv("TIME_PERIOD,OBS_VALUE\n2026-12-18,0"), null);
  assert.equal(parseEcbCsv("TIME_PERIOD,OBS_VALUE\n2026-12-18,NaN"), null);
  assert.equal(parseEcbCsv("TIME_PERIOD,OBS_VALUE\nbad-date,1.15"), null);
  assert.equal(parseEcbCsv("WRONG,HEADER\n2026-12-18,1.15"), null);
  assert.equal(parseEcbCsv(""), null);
});
