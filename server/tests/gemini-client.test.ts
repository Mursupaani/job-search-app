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

test("generateContent forwards responseMimeType and responseJsonSchema, omits when unset, and rejects invalid combos locally", async () => {
  const schema = {
    type: "object",
    properties: {
      summary: { type: "string" },
    },
    required: ["summary"],
  };

  let capturedBodyWithSchema: Record<string, unknown> = {};
  let callsWithSchema = 0;
  const okResult = await generateContent(
    "fictional-key-schema",
    {
      modelId: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: "Return JSON." }] }],
      maxOutputTokens: 128,
      responseMimeType: "application/json",
      responseJsonSchema: schema,
    },
    {
      fetchFn: async (_input, init) => {
        callsWithSchema += 1;
        capturedBodyWithSchema = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"summary":"ok"}' }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  );
  assert.equal(okResult.outcome, "ok");
  assert.equal(callsWithSchema, 1);
  assert.equal(capturedBodyWithSchema.store, false);
  assert.deepEqual(capturedBodyWithSchema.generationConfig, {
    maxOutputTokens: 128,
    responseMimeType: "application/json",
    responseJsonSchema: schema,
  });

  // Omitting optional structured output fields keeps generationConfig unchanged.
  let capturedBodyPlain: Record<string, unknown> = {};
  await generateContent(
    "fictional-key-plain",
    {
      modelId: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: "Plain text." }] }],
      maxOutputTokens: 32,
    },
    {
      fetchFn: async (_input, init) => {
        capturedBodyPlain = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  );
  assert.deepEqual(capturedBodyPlain.generationConfig, { maxOutputTokens: 32 });

  // Invalid combos fail locally with 0 fetch calls.
  let invalidCalls = 0;
  const failFetch: typeof fetch = async () => {
    invalidCalls += 1;
    throw new Error("Should not call fetch");
  };

  const schemaWithoutMime = await generateContent(
    "k",
    {
      modelId: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      maxOutputTokens: 32,
      responseJsonSchema: schema,
    } as Parameters<typeof generateContent>[1],
    { fetchFn: failFetch },
  );
  assert.deepEqual(schemaWithoutMime, {
    outcome: "terminal_client_error",
    errorCode: "INVALID_RESPONSE_SCHEMA",
  });

  const badMime = await generateContent(
    "k",
    {
      modelId: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      maxOutputTokens: 32,
      responseMimeType: "text/plain",
    } as unknown as Parameters<typeof generateContent>[1],
    { fetchFn: failFetch },
  );
  assert.deepEqual(badMime, {
    outcome: "terminal_client_error",
    errorCode: "INVALID_RESPONSE_MIME_TYPE",
  });

  for (const badSchema of [
    null,
    [],
    "not-an-object",
    42,
    { toJSON: () => "scalar" },
    { toJSON: () => [] },
    { toJSON: () => undefined },
  ]) {
    const res = await generateContent(
      "k",
      {
        modelId: "gemini-2.5-flash",
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        maxOutputTokens: 32,
        responseMimeType: "application/json",
        responseJsonSchema: badSchema,
      } as unknown as Parameters<typeof generateContent>[1],
      { fetchFn: failFetch },
    );
    assert.deepEqual(res, {
      outcome: "terminal_client_error",
      errorCode: "INVALID_RESPONSE_SCHEMA",
    });
  }

  assert.equal(invalidCalls, 0);
});

test("generateContent excludes thought parts from returned text", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { thought: true, text: "Internal reasoning draft..." },
                { text: '{"postingIsComplete":true,"benefits":[],"skills":[],"preferenceRatings":[]}' },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 20,
          thoughtsTokenCount: 15,
          totalTokenCount: 45,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  const res = await generateContent(
    "k",
    {
      modelId: "gemini-3.1-pro-preview",
      contents: [{ role: "user", parts: [{ text: "assess" }] }],
      maxOutputTokens: 16384,
      responseMimeType: "application/json",
    },
    { fetchFn: mockFetch as typeof fetch },
  );
  assert.equal(res.outcome, "ok");
  if (res.outcome === "ok") {
    assert.equal(
      res.text,
      '{"postingIsComplete":true,"benefits":[],"skills":[],"preferenceRatings":[]}',
    );
    assert.equal(res.usage.thinkingTokens, 15);
  }
});
