import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applySpanResolutions,
  buildCanonicalRedactedPayload,
  buildKnownRedactionEntities,
  estimateInputTokens,
  redactFreeText,
  serializeConfirmedProfileForAi,
} from "../src/ai-redaction.ts";

const sampleProfile = {
  displayName: "Aino Example",
  contactEmail: "aino.applications@example.test",
  signInEmail: "Fictional.Pilot@Example.test",
  phone: "+358 40 123 4567",
  streetAddress: "10 Example Street",
  links: [
    { url: "https://github.example.test/aino-example" },
    { url: "https://aino.example.test" },
  ],
  skills: [
    { name: "TypeScript", category: "technical", proficiency: "Proficient", confirmed: true },
    { name: "Unconfirmed Skill", category: "technical", proficiency: "Basic", confirmed: false },
  ],
  facts: [
    {
      category: "experience",
      title: "Junior Software Developer",
      organization: "Northwind Example Oy",
      organizationDescription: "Nordic logistics SaaS (~40 engineers)",
      summary: "Built APIs at Northwind Example Oy with TypeScript.",
      outcomes: "Cut order checks by 30%.",
      context: "6-person team",
      duration: "1 year 8 months",
      recency: "Recent",
      proficiency: null,
      confirmed: true,
    },
    {
      category: "project",
      title: "Seed Inventory Tracker",
      organization: null,
      organizationDescription: null,
      summary: "Personal web app for seed packets.",
      outcomes: null,
      context: "Solo project",
      duration: null,
      recency: "Current",
      proficiency: null,
      confirmed: true,
    },
    {
      category: "experience",
      title: "Draft Fact",
      organization: "Secret Draft Corp",
      organizationDescription: null,
      summary: "Should not be sent.",
      outcomes: null,
      context: null,
      duration: null,
      recency: null,
      proficiency: null,
      confirmed: false,
    },
  ],
};

test("serializeConfirmedProfileForAi omits PII, unconfirmed facts, employer names, and project titles", () => {
  const known = buildKnownRedactionEntities(sampleProfile);
  const serialized = serializeConfirmedProfileForAi(sampleProfile, known);

  const json = JSON.stringify(serialized);
  assert.equal(json.includes("Aino Example"), false);
  assert.equal(json.includes("aino.applications@example.test"), false);
  assert.equal(json.includes("+358 40 123 4567"), false);
  assert.equal(json.includes("10 Example Street"), false);
  assert.equal(json.includes("github.example.test"), false);
  assert.equal(json.includes("Northwind Example Oy"), false);
  assert.equal(json.includes("Seed Inventory Tracker"), false);
  assert.equal(json.includes("Unconfirmed Skill"), false);
  assert.equal(json.includes("Draft Fact"), false);
  assert.equal(json.includes("Nordic logistics SaaS (~40 engineers)"), true);
  assert.equal(json.includes("TypeScript"), true);
});

test("redactFreeText auto-strips exact PII/orgs and flags uncertain spans with context", () => {
  const known = buildKnownRedactionEntities(sampleProfile);
  const raw =
    "Hi, I am Aino Example (aino.applications@example.test, +358 40 123 4567). I worked at Northwind Example Oy and built Seed Inventory Tracker. Contact @other_handle or 00100 Helsinki, or call 0401234567.";

  const result = redactFreeText(raw, known, []);

  assert.equal(result.redactedText.includes("Aino Example"), false);
  assert.equal(result.redactedText.includes("aino.applications@example.test"), false);
  assert.equal(result.redactedText.includes("+358 40 123 4567"), false);
  assert.equal(result.redactedText.includes("Northwind Example Oy"), false);
  assert.equal(result.redactedText.includes("Seed Inventory Tracker"), false);
  assert.ok(result.uncertainSpans.length >= 2);
  assert.ok(result.uncertainSpans.some((s) => s.kind === "handle" && s.text.includes("@other_handle")));
  assert.ok(result.uncertainSpans.some((s) => s.kind === "digits"));
  assert.equal(result.needsCleanExcerpt, true);
});

test("applySpanResolutions handles edit, remove, and keep_safe, then re-verifies edited text", () => {
  const known = buildKnownRedactionEntities(sampleProfile);
  const initial = redactFreeText("Ping @reviewer about code review ref 1234567.", known, []);
  const handleSpan = initial.uncertainSpans.find((s) => s.kind === "handle");
  const digitSpan = initial.uncertainSpans.find((s) => s.kind === "digits");
  assert.ok(handleSpan);
  assert.ok(digitSpan);

  // Injecting an unknown email during edit must fail re-verification and flag it as an uncertain email span.
  const editedWithEmail = applySpanResolutions(
    initial.redactedText,
    known,
    [
      { spanId: handleSpan.id, action: "edit", replacement: "new.leak@example.org" },
      { spanId: digitSpan.id, action: "keep_safe" },
    ],
    [],
  );
  assert.equal(editedWithEmail.needsCleanExcerpt, true);
  assert.equal(
    editedWithEmail.uncertainSpans.some((s) => s.kind === "email" && s.text === "new.leak@example.org"),
    true,
  );

  // Injecting a known profile email during edit must be auto-stripped on re-verification.
  const editedWithKnownEmail = applySpanResolutions(
    initial.redactedText,
    known,
    [{ spanId: handleSpan.id, action: "edit", replacement: "aino.applications@example.test" }],
    [],
  );
  assert.equal(editedWithKnownEmail.redactedText.includes("aino.applications@example.test"), false);

  // Clean resolution clears uncertainSpans completely.
  const cleanFirst = redactFreeText("Ping @reviewer about role.", known, []);
  assert.equal(cleanFirst.uncertainSpans.length, 1);
  const resolved = applySpanResolutions(
    cleanFirst.redactedText,
    known,
    [{ spanId: cleanFirst.uncertainSpans[0].id, action: "remove" }],
    [],
  );
  assert.equal(resolved.needsCleanExcerpt, false);
  assert.deepEqual(resolved.uncertainSpans, []);
});

test("buildCanonicalRedactedPayload produces deterministic SHA-256 hash", () => {
  const first = buildCanonicalRedactedPayload({
    taskType: "gateway_test",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Reply briefly.",
    promptText: "Hello",
    maxOutputTokens: 32,
  });
  const second = buildCanonicalRedactedPayload({
    taskType: "gateway_test",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Reply briefly.",
    promptText: "Hello",
    maxOutputTokens: 32,
  });
  const changed = buildCanonicalRedactedPayload({
    taskType: "gateway_test",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Reply briefly.",
    promptText: "Hello!",
    maxOutputTokens: 32,
  });

  assert.equal(first.canonicalJson, second.canonicalJson);
  assert.deepEqual(first.payloadHash, second.payloadHash);
  assert.notDeepEqual(first.payloadHash, changed.payloadHash);
});

test("keep_safe applies only to the reviewed occurrence, not identical text elsewhere", () => {
  const known = buildKnownRedactionEntities(sampleProfile);
  const initial = redactFreeText("Order ref 1234567 is fine. Call me back on 1234567 today.", known, []);
  const digitSpans = initial.uncertainSpans.filter((s) => s.kind === "digits");
  assert.equal(digitSpans.length, 2);

  const afterFirst = applySpanResolutions(
    initial.redactedText,
    known,
    [{ spanId: digitSpans[0].id, action: "keep_safe" }],
    [],
  );
  const remaining = afterFirst.uncertainSpans.filter((s) => s.kind === "digits");
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].start, digitSpans[1].start);
  assert.equal(afterFirst.needsCleanExcerpt, true);
});

test("redactFreeText never flags partial tokens inside its own [REDACTED_*] placeholders", () => {
  const trickyProfile = {
    ...sampleProfile,
    displayName: "Email Name",
    facts: [
      {
        ...sampleProfile.facts[0],
        organization: "Phone Link Corp",
      },
      {
        ...sampleProfile.facts[1],
        title: "Project Address Tracker",
      },
    ],
  };
  const known = buildKnownRedactionEntities(trickyProfile);
  const redacted = redactFreeText(
    "I am Email Name at Phone Link Corp building Project Address Tracker.",
    known,
    [],
  );
  assert.equal(redacted.redactedText.includes("Email Name"), false);
  assert.equal(redacted.redactedText.includes("Phone Link Corp"), false);
  assert.equal(redacted.redactedText.includes("Project Address Tracker"), false);
  assert.deepEqual(redacted.uncertainSpans, []);
  assert.equal(redacted.needsCleanExcerpt, false);
});

test("buildCanonicalRedactedPayload binds responseMimeType/responseJsonSchema with sorted keys and estimateInputTokens accounts for schema", () => {
  const base = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess posting.",
    maxOutputTokens: 256,
  });

  // Backward compatibility: omitting optional fields omits those keys from canonical JSON.
  assert.equal(base.canonicalJson.includes("responseMimeType"), false);
  assert.equal(base.canonicalJson.includes("responseJsonSchema"), false);

  const schemaA = {
    type: "object",
    required: ["outcome", "skills"],
    properties: {
      skills: {
        type: "array",
        items: { type: "object", properties: { name: { type: "string" }, level: { type: "string" } } },
      },
      outcome: { type: "string" },
    },
  };
  const schemaB = {
    properties: {
      outcome: { type: "string" },
      skills: {
        items: { properties: { level: { type: "string" }, name: { type: "string" } }, type: "object" },
        type: "array",
      },
    },
    required: ["outcome", "skills"],
    type: "object",
  };
  const schemaChanged = {
    ...schemaA,
    required: ["outcome"],
  };

  const withSchemaA = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess posting.",
    maxOutputTokens: 256,
    responseMimeType: "application/json",
    responseJsonSchema: schemaA,
  });
  const withSchemaB = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess posting.",
    maxOutputTokens: 256,
    responseMimeType: "application/json",
    responseJsonSchema: schemaB,
  });
  const withSchemaChanged = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess posting.",
    maxOutputTokens: 256,
    responseMimeType: "application/json",
    responseJsonSchema: schemaChanged,
  });

  assert.notDeepEqual(base.payloadHash, withSchemaA.payloadHash);
  assert.equal(withSchemaA.canonicalJson, withSchemaB.canonicalJson);
  assert.deepEqual(withSchemaA.payloadHash, withSchemaB.payloadHash);
  assert.notDeepEqual(withSchemaA.payloadHash, withSchemaChanged.payloadHash);

  const tokensWithoutSchema = estimateInputTokens("Return JSON.", "Assess posting.");
  const tokensWithSchema = estimateInputTokens("Return JSON.", "Assess posting.", schemaA);
  assert.ok(tokensWithSchema > tokensWithoutSchema);
  const expectedSchemaBytes = Buffer.byteLength(JSON.stringify(schemaA), "utf8");
  const expectedTotalBytes =
    Buffer.byteLength("Return JSON.", "utf8") +
    Buffer.byteLength("Assess posting.", "utf8") +
    expectedSchemaBytes;
  assert.equal(tokensWithSchema, Math.max(1, Math.ceil(expectedTotalBytes / 3) + 16));

  // Own "__proto__" keys preserved in JSON must not mutate prototypes or collapse hashes.
  const protoStr = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess.",
    maxOutputTokens: 64,
    responseMimeType: "application/json",
    responseJsonSchema: JSON.parse('{"__proto__":{"type":"string"},"a":1}') as Record<string, unknown>,
  });
  const protoNum = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess.",
    maxOutputTokens: 64,
    responseMimeType: "application/json",
    responseJsonSchema: JSON.parse('{"__proto__":{"type":"number"},"a":1}') as Record<string, unknown>,
  });
  const withoutProto = buildCanonicalRedactedPayload({
    taskType: "posting_assessment",
    modelId: "gemini-2.5-flash",
    systemInstruction: "Return JSON.",
    promptText: "Assess.",
    maxOutputTokens: 64,
    responseMimeType: "application/json",
    responseJsonSchema: { a: 1 },
  });
  assert.equal(protoStr.canonicalJson.includes('"__proto__"'), true);
  assert.notEqual(protoStr.canonicalJson, protoNum.canonicalJson);
  assert.notEqual(protoStr.canonicalJson, withoutProto.canonicalJson);
  assert.notDeepEqual(protoStr.payloadHash, protoNum.payloadHash);
  assert.notDeepEqual(protoStr.payloadHash, withoutProto.payloadHash);
});

test("redactFreeText skips generic and skill words inside project titles while flagging distinctive tokens", () => {
  const profile = {
    ...sampleProfile,
    skills: [
      { name: "TypeScript", category: "technical", proficiency: "Proficient", confirmed: true },
      { name: "Cataloging", category: "professional", proficiency: "Intermediate", confirmed: true },
    ],
    facts: [
      {
        category: "project",
        title: "Full-stack agent-based inventory tracker",
        organization: null,
        organizationDescription: null,
        summary: "Personal project.",
        outcomes: null,
        context: null,
        duration: null,
        recency: null,
        proficiency: null,
        confirmed: true,
      },
      {
        category: "project",
        title: "Kestrel Cataloging",
        organization: "Northwind Example Oy",
        organizationDescription: null,
        summary: "Internal catalog.",
        outcomes: null,
        context: null,
        duration: null,
        recency: null,
        proficiency: null,
        confirmed: true,
      },
    ],
  };
  const known = buildKnownRedactionEntities(profile);
  const text =
    'Role label: "Full-stack product engineering". Experience in agent-based development and building across the stack with tracker tools. Mentions Kestrel and Aino.';
  const result = redactFreeText(text, known);
  const flaggedTexts = result.uncertainSpans.map((s) => s.text.toLowerCase());

  assert.equal(flaggedTexts.includes("full"), false);
  assert.equal(flaggedTexts.includes("stack"), false);
  assert.equal(flaggedTexts.includes("based"), false);
  assert.equal(flaggedTexts.includes("tracker"), false);
  assert.equal(flaggedTexts.includes("cataloging"), false);
  assert.equal(flaggedTexts.includes("kestrel"), true);
  assert.equal(flaggedTexts.includes("aino"), true);
});
