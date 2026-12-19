import assert from "node:assert/strict";
import { test } from "node:test";
import { generateContent, listSupportedModels } from "../src/gemini-client.ts";

test("listSupportedModels sends x-goog-api-key header, omits key from URL, and filters to generateContent models", async () => {
  let capturedUrl = "";
  let capturedHeaders = new Headers();
  let calls = 0;

  const result = await listSupportedModels("fictional-key-abc", {
    fetchFn: async (input, init) => {
      calls += 1;
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return new Response(
        JSON.stringify({
          models: [
            {
              name: "models/gemini-2.5-flash",
              displayName: "Gemini 2.5 Flash",
              supportedGenerationMethods: ["generateContent", "countTokens"],
            },
            {
              name: "models/text-embedding-004",
              displayName: "Text Embedding",
              supportedGenerationMethods: ["embedContent"],
            },
            {
              name: "models/INVALID/MODEL",
              displayName: "Invalid",
              supportedGenerationMethods: ["generateContent"],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  assert.equal(calls, 1);
  assert.equal(capturedUrl.includes("fictional-key-abc"), false);
  assert.equal(capturedUrl.includes("key="), false);
  assert.equal(capturedHeaders.get("x-goog-api-key"), "fictional-key-abc");
  assert.deepEqual(result, {
    ok: true,
    models: [
      {
        modelId: "gemini-2.5-flash",
        displayName: "Gemini 2.5 Flash",
      },
    ],
  });
});

test("generateContent always sends top-level store:false, x-goog-api-key header, parses usageMetadata, and never retries", async () => {
  let capturedUrl = "";
  let capturedHeaders = new Headers();
  let capturedBody: Record<string, unknown> = {};
  let calls = 0;

  const result = await generateContent(
    "fictional-key-xyz",
    {
      modelId: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: "Say ok." }] }],
      maxOutputTokens: 32,
      systemInstruction: "Be concise.",
    },
    {
      fetchFn: async (input, init) => {
        calls += 1;
        capturedUrl = String(input);
        capturedHeaders = new Headers(init?.headers);
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: { parts: [{ text: "OK" }] },
                finishReason: "STOP",
              },
            ],
            usageMetadata: {
              promptTokenCount: 12,
              cachedContentTokenCount: 4,
              candidatesTokenCount: 2,
              thoughtsTokenCount: 7,
              totalTokenCount: 21,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  );

  assert.equal(calls, 1);
  assert.equal(capturedUrl.endsWith("/v1beta/models/gemini-2.5-flash:generateContent"), true);
  assert.equal(capturedUrl.includes("fictional-key-xyz"), false);
  assert.equal(capturedHeaders.get("x-goog-api-key"), "fictional-key-xyz");
  assert.equal(capturedBody.store, false);
  assert.deepEqual(result, {
    outcome: "ok",
    text: "OK",
    finishReason: "STOP",
    usage: {
      promptTokens: 12,
      cachedInputTokens: 4,
      outputTokens: 2,
      thinkingTokens: 7,
      totalTokens: 21,
    },
  });
});

test("generateContent classifies 429/503 as retryable_not_processed, 400/403 as terminal, and timeouts/500 as ambiguous with 0 retries", async () => {
  for (const status of [429, 503]) {
    let calls = 0;
    const result = await generateContent(
      "k",
      { modelId: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], maxOutputTokens: 16 },
      {
        fetchFn: async () => {
          calls += 1;
          return new Response("{}", { status });
        },
      },
    );
    assert.equal(calls, 1);
    assert.deepEqual(result, { outcome: "retryable_not_processed", errorCode: `HTTP_${status}` });
  }

  for (const status of [400, 401, 403, 404]) {
    let calls = 0;
    const result = await generateContent(
      "k",
      { modelId: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], maxOutputTokens: 16 },
      {
        fetchFn: async () => {
          calls += 1;
          return new Response("{}", { status });
        },
      },
    );
    assert.equal(calls, 1);
    assert.deepEqual(result, { outcome: "terminal_client_error", errorCode: `HTTP_${status}` });
  }

  let timeoutCalls = 0;
  const timeoutResult = await generateContent(
    "k",
    { modelId: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], maxOutputTokens: 16 },
    {
      fetchFn: async () => {
        timeoutCalls += 1;
        const err = new DOMException("Timed out", "TimeoutError");
        throw err;
      },
    },
  );
  assert.equal(timeoutCalls, 1);
  assert.deepEqual(timeoutResult, { outcome: "ambiguous_unconfirmed", errorCode: "REQUEST_TIMEOUT" });

  let serverErrCalls = 0;
  const serverErrResult = await generateContent(
    "k",
    { modelId: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], maxOutputTokens: 16 },
    {
      fetchFn: async () => {
        serverErrCalls += 1;
        return new Response("internal", { status: 500 });
      },
    },
  );
  assert.equal(serverErrCalls, 1);
  assert.deepEqual(serverErrResult, { outcome: "ambiguous_unconfirmed", errorCode: "HTTP_500" });

  let connectErrCalls = 0;
  const connectErrResult = await generateContent(
    "k",
    { modelId: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], maxOutputTokens: 16 },
    {
      fetchFn: async () => {
        connectErrCalls += 1;
        const cause = Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" });
        throw Object.assign(new TypeError("fetch failed"), { cause });
      },
    },
  );
  assert.equal(connectErrCalls, 1);
  assert.deepEqual(connectErrResult, { outcome: "retryable_not_processed", errorCode: "CONNECT_ERROR" });
});
