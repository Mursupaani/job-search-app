import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  AiCryptoConfigError,
  decryptBinarySecret,
  decryptSecret,
  encryptBinarySecret,
  encryptSecret,
  parseEncryptionKey,
  sha256Buffer,
  timingSafeEqualBuffer,
  uploadedFileAad,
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

test("encryptBinarySecret/decryptBinarySecret round-trips binary payloads and binds uploadedFileAad", () => {
  const masterKey = randomBytes(32);
  const plaintext = Buffer.from("%PDF-1.4\n\x00\xff\xfe binary payload", "latin1");
  const aad = uploadedFileAad(42, 7, "cv_pdf");
  const envelope = encryptBinarySecret(plaintext, masterKey, "uploaded-file", aad);

  assert.equal(envelope.ciphertext.length, plaintext.length);
  assert.equal(envelope.iv.length, 12);
  assert.equal(envelope.tag.length, 16);
  assert.equal(envelope.ciphertext.equals(plaintext), false);

  const decrypted = decryptBinarySecret(envelope, masterKey, "uploaded-file", aad);
  assert.equal(decrypted.equals(plaintext), true);

  // Changing file_id, owner_id, purpose, or master key must fail GCM authentication.
  assert.throws(() =>
    decryptBinarySecret(envelope, masterKey, "uploaded-file", uploadedFileAad(43, 7, "cv_pdf")),
  );
  assert.throws(() =>
    decryptBinarySecret(envelope, masterKey, "uploaded-file", uploadedFileAad(42, 8, "cv_pdf")),
  );
  assert.throws(() =>
    decryptBinarySecret(envelope, masterKey, "uploaded-file", uploadedFileAad(42, 7, "other")),
  );
  assert.throws(() =>
    decryptBinarySecret(envelope, masterKey, "ai-staged-payload", aad),
  );
  assert.throws(() =>
    decryptBinarySecret(envelope, randomBytes(32), "uploaded-file", aad),
  );
});
