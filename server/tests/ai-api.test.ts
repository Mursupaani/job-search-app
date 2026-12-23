import assert from "node:assert/strict";
import { test } from "node:test";
import { Pool } from "pg";
import { createFictionalAccount } from "./fictional-account.ts";

const origin = "https://127.0.0.1:3000";

async function signIn(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${origin}/auth/sign-in`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ identifier, password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 204);
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";", 1)[0];
}

test("AI settings and admin AI APIs enforce auth, CSRF, admin 403, missing-price cap guard, and cross-account isolation", async () => {
  const admin = await createFictionalAccount("fictional-ai-admin", "ai.admin@example.test", {
    role: "admin",
  });
  const member = await createFictionalAccount("fictional-ai-member", "ai.member@example.test", {
    role: "member",
  });

  // Unauthenticated -> 401
  const unauthSettings = await fetch(`${origin}/api/ai/settings`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(unauthSettings.status, 401);

  const unauthAdmin = await fetch(`${origin}/api/admin/ai/overview`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(unauthAdmin.status, 401);

  const adminCookie = await signIn(admin.username, admin.password);
  const memberCookie = await signIn(member.username, member.password);

  // /auth/session includes role for authenticated accounts
  const adminSession = (await (
    await fetch(`${origin}/auth/session`, {
      headers: { Cookie: adminCookie },
      signal: AbortSignal.timeout(5000),
    })
  ).json()) as { authenticated: boolean; role?: string };
  assert.deepEqual(adminSession, { authenticated: true, role: "admin" });

  const memberSession = (await (
    await fetch(`${origin}/auth/session`, {
      headers: { Cookie: memberCookie },
      signal: AbortSignal.timeout(5000),
    })
  ).json()) as { authenticated: boolean; role?: string };
  assert.deepEqual(memberSession, { authenticated: true, role: "member" });

  // Non-admin is blocked from /api/admin/ai/* with 403
  const forbiddenOverview = await fetch(`${origin}/api/admin/ai/overview`, {
    headers: { Cookie: memberCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(forbiddenOverview.status, 403);

  const forbiddenKey = await fetch(`${origin}/api/admin/ai/key`, {
    method: "PUT",
    headers: {
      Cookie: memberCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ apiKey: "fictional-blocked" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(forbiddenKey.status, 403);

  // CSRF check on mutating routes
  const csrfDenied = await fetch(`${origin}/api/ai/settings`, {
    method: "PUT",
    headers: {
      Cookie: memberCookie,
      Origin: "https://evil.example.test",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ previewBeforeSend: true }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(csrfDenied.status, 403);

  // Admin can save model price, set encrypted key (never echoed back!), and set app cap
  const saveKeyRes = await fetch(`${origin}/api/admin/ai/key`, {
    method: "PUT",
    headers: {
      Cookie: adminCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ apiKey: "fictional-secret-never-echo" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(saveKeyRes.status, 200);
  const saveKeyText = await saveKeyRes.text();
  assert.equal(saveKeyText.includes("fictional-secret-never-echo"), false);
  assert.equal(saveKeyText.includes('"geminiKeyConfigured":true'), true);

  const savePriceRes = await fetch(`${origin}/api/admin/ai/models/gemini-2.5-flash`, {
    method: "PUT",
    headers: {
      Cookie: adminCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      displayName: "Gemini 2.5 Flash",
      inputUsdPerMillion: "0.30",
      cachedInputUsdPerMillion: "0.03",
      outputUsdPerMillion: "2.50",
      supportsAssessment: true,
      supportsDrafting: true,
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(savePriceRes.status, 200);

  // Member cannot enable spending cap with an unpriced model
  const unpricedCap = await fetch(`${origin}/api/ai/settings`, {
    method: "PUT",
    headers: {
      Cookie: memberCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      assessmentModel: "gemini-unpriced-test",
      draftingModel: "gemini-2.5-flash",
      previewBeforeSend: true,
      monthlyTokenLimit: "50000",
      monthlySpendingCapAmount: "5.00",
      monthlySpendingCapCurrency: "USD",
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(unpricedCap.status, 400);

  // Member saves valid AI settings with preview enabled
  const saveSettings = await fetch(`${origin}/api/ai/settings`, {
    method: "PUT",
    headers: {
      Cookie: memberCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      assessmentModel: "gemini-2.5-flash",
      draftingModel: "gemini-2.5-flash",
      previewBeforeSend: true,
      monthlyTokenLimit: "50000",
      monthlySpendingCapAmount: "5.00",
      monthlySpendingCapCurrency: "USD",
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(saveSettings.status, 200);

  // Member creates gateway_test with an uncertain span -> needs_clean_excerpt
  const createReq = await fetch(`${origin}/api/ai/requests`, {
    method: "POST",
    headers: {
      Cookie: memberCookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      modelId: "gemini-2.5-flash",
      promptText: "Contact @fictional_handle for a quick test.",
      maxOutputTokens: 16,
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(createReq.status, 201);
  const createdJson = (await createReq.json()) as {
    request: {
      attemptId: string;
      status: string;
      uncertainSpans?: Array<{ id: string }>;
    };
  };
  assert.equal(createdJson.request.status, "needs_clean_excerpt");
  assert.ok((createdJson.request.uncertainSpans?.length ?? 0) >= 1);

  // Cross-account isolation: admin gets 404 reading member's request
  const foreignRead = await fetch(`${origin}/api/ai/requests/${createdJson.request.attemptId}`, {
    headers: { Cookie: adminCookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(foreignRead.status, 404);

  // Resolve span -> awaiting_preview -> send -> cancel (no external call!)
  const resolveRes = await fetch(
    `${origin}/api/ai/requests/${createdJson.request.attemptId}/resolve-spans`,
    {
      method: "POST",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        resolutions: [{ spanId: createdJson.request.uncertainSpans![0].id, action: "remove" }],
      }),
      signal: AbortSignal.timeout(5000),
    },
  );
  assert.equal(resolveRes.status, 200);
  const resolvedJson = (await resolveRes.json()) as { request: { status: string } };
  assert.equal(resolvedJson.request.status, "awaiting_preview");

  const sendRes = await fetch(
    `${origin}/api/ai/requests/${createdJson.request.attemptId}/send`,
    {
      method: "POST",
      headers: { Cookie: memberCookie, Origin: origin },
      signal: AbortSignal.timeout(5000),
    },
  );
  assert.equal(sendRes.status, 200);
  const sendJson = (await sendRes.json()) as { request: { status: string; confirmNonce?: string } };
  assert.equal(sendJson.request.status, "awaiting_confirm");
  assert.ok(sendJson.request.confirmNonce);

  const cancelRes = await fetch(
    `${origin}/api/ai/requests/${createdJson.request.attemptId}/cancel`,
    {
      method: "POST",
      headers: { Cookie: memberCookie, Origin: origin },
      signal: AbortSignal.timeout(5000),
    },
  );
  assert.equal(cancelRes.status, 200);

  // Logs endpoint omits prompt text
  const logsText = await (
    await fetch(`${origin}/api/ai/logs`, {
      headers: { Cookie: memberCookie },
      signal: AbortSignal.timeout(5000),
    })
  ).text();
  assert.equal(logsText.includes("@fictional_handle"), false);
  assert.equal(logsText.includes(createdJson.request.attemptId), true);

  // Malformed percent-encoding in :modelId returns 400 (never 500)
  const malformedModel = await fetch(`${origin}/api/admin/ai/models/%E0%A4%A`, {
    method: "DELETE",
    headers: { Cookie: adminCookie, Origin: origin },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(malformedModel.status, 400);

  // Clean up test key so subsequent suites see clean state
  await fetch(`${origin}/api/admin/ai/key`, {
    method: "DELETE",
    headers: { Cookie: adminCookie, Origin: origin },
    signal: AbortSignal.timeout(5000),
  });
});

test("ai-routes never auto-dispatch non-gateway_test requests on resolve-spans, confirm, or dispatch", async () => {
  const member = await createFictionalAccount("fictional-ai-bg", "ai.bg@example.test", {
    role: "member",
  });
  const memberCookie = await signIn(member.username, member.password);
  const pool = new Pool({ max: 2, connectionTimeoutMillis: 5000 });
  const createdIds: string[] = [];

  try {
    // Case 1: previewBeforeSend = false -> resolve-spans leaves posting_assessment in 'confirmed'
    const disablePreview = await fetch(`${origin}/api/ai/settings`, {
      method: "PUT",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        assessmentModel: "gemini-2.5-flash",
        draftingModel: "gemini-2.5-flash",
        previewBeforeSend: false,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(disablePreview.status, 200);

    const createNoPreview = await fetch(`${origin}/api/ai/requests`, {
      method: "POST",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        modelId: "gemini-2.5-flash",
        promptText: "Ping @fictional_bg_one for test.",
        maxOutputTokens: 16,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(createNoPreview.status, 201);
    const req1 = (await createNoPreview.json()) as {
      request: { attemptId: string; status: string; uncertainSpans?: Array<{ id: string }> };
    };
    createdIds.push(req1.request.attemptId);
    assert.equal(req1.request.status, "needs_clean_excerpt");
    await pool.query(
      "UPDATE ai_requests SET task_type = 'posting_assessment' WHERE attempt_id = $1",
      [req1.request.attemptId],
    );

    const resolveNoPreview = await fetch(
      `${origin}/api/ai/requests/${req1.request.attemptId}/resolve-spans`,
      {
        method: "POST",
        headers: {
          Cookie: memberCookie,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          resolutions: [{ spanId: req1.request.uncertainSpans![0].id, action: "remove" }],
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    assert.equal(resolveNoPreview.status, 200);
    const resolved1 = (await resolveNoPreview.json()) as { request: { status: string } };
    assert.equal(resolved1.request.status, "confirmed");

    const directDispatch1 = await fetch(
      `${origin}/api/ai/requests/${req1.request.attemptId}/dispatch`,
      {
        method: "POST",
        headers: { Cookie: memberCookie, Origin: origin },
        signal: AbortSignal.timeout(5000),
      },
    );
    assert.equal(directDispatch1.status, 409);

    // Case 2: previewBeforeSend = true -> resolve-spans -> send -> confirm leaves posting_assessment in 'confirmed'
    const enablePreview = await fetch(`${origin}/api/ai/settings`, {
      method: "PUT",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        assessmentModel: "gemini-2.5-flash",
        draftingModel: "gemini-2.5-flash",
        previewBeforeSend: true,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(enablePreview.status, 200);

    const createPreview = await fetch(`${origin}/api/ai/requests`, {
      method: "POST",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        modelId: "gemini-2.5-flash",
        promptText: "Ping @fictional_bg_two for test.",
        maxOutputTokens: 16,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(createPreview.status, 201);
    const req2 = (await createPreview.json()) as {
      request: { attemptId: string; status: string; uncertainSpans?: Array<{ id: string }> };
    };
    createdIds.push(req2.request.attemptId);
    assert.equal(req2.request.status, "needs_clean_excerpt");
    await pool.query(
      "UPDATE ai_requests SET task_type = 'posting_assessment' WHERE attempt_id = $1",
      [req2.request.attemptId],
    );

    const resolvePreview = await fetch(
      `${origin}/api/ai/requests/${req2.request.attemptId}/resolve-spans`,
      {
        method: "POST",
        headers: {
          Cookie: memberCookie,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          resolutions: [{ spanId: req2.request.uncertainSpans![0].id, action: "remove" }],
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    assert.equal(resolvePreview.status, 200);

    const sendRes = await fetch(`${origin}/api/ai/requests/${req2.request.attemptId}/send`, {
      method: "POST",
      headers: { Cookie: memberCookie, Origin: origin },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(sendRes.status, 200);
    const sent2 = (await sendRes.json()) as {
      request: { payloadHashHex?: string; confirmNonce?: string };
    };
    assert.ok(sent2.request.payloadHashHex);
    assert.ok(sent2.request.confirmNonce);

    const confirmRes = await fetch(`${origin}/api/ai/requests/${req2.request.attemptId}/confirm`, {
      method: "POST",
      headers: {
        Cookie: memberCookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        payloadHashHex: sent2.request.payloadHashHex,
        confirmNonce: sent2.request.confirmNonce,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(confirmRes.status, 200);
    const confirmed2 = (await confirmRes.json()) as { request: { status: string } };
    assert.equal(confirmed2.request.status, "confirmed");

    const directDispatch2 = await fetch(
      `${origin}/api/ai/requests/${req2.request.attemptId}/dispatch`,
      {
        method: "POST",
        headers: { Cookie: memberCookie, Origin: origin },
        signal: AbortSignal.timeout(5000),
      },
    );
    assert.equal(directDispatch2.status, 409);
  } finally {
    for (const id of createdIds) {
      await fetch(`${origin}/api/ai/requests/${id}/cancel`, {
        method: "POST",
        headers: { Cookie: memberCookie, Origin: origin },
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    }
    await pool.end();
  }
});
