import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmAiRequestDispatch,
  fetchAdminAiOverview,
  fetchAiSettings,
  saveAdminGeminiKey,
  sendAiRequestPreview,
} from "../src/ai-api.ts";

test("ai-api maps 401 and 403 outcomes cleanly without leaking secrets", async () => {
  const unauth = await fetchAiSettings(async () => new Response("{}", { status: 401 }));
  assert.deepEqual(unauth, { status: "unauthenticated" });

  const forbidden = await fetchAdminAiOverview(
    undefined,
    async () => new Response("{}", { status: 403 }),
  );
  assert.deepEqual(forbidden, { status: "forbidden" });
});

test("ai-api calls send, confirm, and admin key endpoints with expected HTTP methods and JSON payloads", async () => {
  const calls: Array<{ url: string; method: string; body: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : null,
    });
    return new Response(JSON.stringify({ request: { attemptId: "a1" }, appStatus: { geminiKeyConfigured: true } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await sendAiRequestPreview("req-1", fakeFetch);
  await confirmAiRequestDispatch("req-1", "a".repeat(64), "nonce-1", fakeFetch);
  await saveAdminGeminiKey("fictional-key", fakeFetch);

  assert.deepEqual(calls, [
    { url: "/api/ai/requests/req-1/send", method: "POST", body: null },
    {
      url: "/api/ai/requests/req-1/confirm",
      method: "POST",
      body: JSON.stringify({ payloadHashHex: "a".repeat(64), confirmNonce: "nonce-1" }),
    },
    {
      url: "/api/admin/ai/key",
      method: "PUT",
      body: JSON.stringify({ apiKey: "fictional-key" }),
    },
  ]);
});
