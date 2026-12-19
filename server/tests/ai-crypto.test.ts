import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  AiCryptoConfigError,
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
  sha256Buffer,
  timingSafeEqualBuffer,
} from "../src/ai-crypto.ts";

test("parseEncryptionKey handles unset, hex, base64, base64url, and rejects malformed keys", () => {
  assert.equal(parseEncryptionKey(undefined), null);
  assert.equal(parseEncryptionKey(""), null);
  assert.equal(parseEncryptionKey("   "), null);

  const raw = randomBytes(32);
  assert.deepEqual(parseEncryptionKey(raw.toString("hex")), raw);
  assert.deepEqual(parseEncryptionKey(raw.toString("base64")), raw);
  assert.deepEqual(parseEncryptionKey(raw.toString("base64url")), raw);

  assert.throws(() => parseEncryptionKey("not-a-key"), AiCryptoConfigError);
  assert.throws(() => parseEncryptionKey(randomBytes(16).toString("hex")), AiCryptoConfigError);
  assert.throws(() => parseEncryptionKey(randomBytes(31).toString("base64")), AiCryptoConfigError);
});

test("encryptSecret/decryptSecret round-trips and enforces purpose and AAD separation", () => {
  const masterKey = randomBytes(32);
  const plaintext = "fictional-test-secret-value";
  const envelope = encryptSecret(plaintext, masterKey, "gemini-api-key", "app_ai_settings:1");

  assert.equal(envelope.iv.length, 12);
  assert.equal(envelope.tag.length, 16);
  assert.notEqual(envelope.ciphertext.toString("utf8"), plaintext);

  assert.equal(
    decryptSecret(envelope, masterKey, "gemini-api-key", "app_ai_settings:1"),
    plaintext,
  );

  // Wrong AAD must fail authentication.
  assert.throws(() =>
    decryptSecret(envelope, masterKey, "gemini-api-key", "app_ai_settings:2"),
  );

  // Wrong HKDF purpose must fail authentication.
  assert.throws(() =>
    decryptSecret(envelope, masterKey, "ai-staged-payload", "app_ai_settings:1"),
  );

  // Wrong master key must fail authentication.
  assert.throws(() =>
    decryptSecret(envelope, randomBytes(32), "gemini-api-key", "app_ai_settings:1"),
  );

  // Tampered auth tag must fail authentication.
  const tamperedTag = Buffer.from(envelope.tag);
  tamperedTag[0] ^= 0xff;
  assert.throws(() =>
    decryptSecret(
      { ...envelope, tag: tamperedTag },
      masterKey,
      "gemini-api-key",
      "app_ai_settings:1",
    ),
  );
});

test("sha256Buffer and timingSafeEqualBuffer compare digests safely", () => {
  const a = sha256Buffer("hello");
  const b = sha256Buffer("hello");
  const c = sha256Buffer("world");
  assert.equal(a.length, 32);
  assert.equal(timingSafeEqualBuffer(a, b), true);
  assert.equal(timingSafeEqualBuffer(a, c), false);
  assert.equal(timingSafeEqualBuffer(a, Buffer.alloc(16)), false);
});
