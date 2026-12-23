import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { QueryExecutor } from "./db.ts";

export type SecretPurpose = "gemini-api-key" | "ai-staged-payload" | "uploaded-file";

export interface EncryptedEnvelope {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
}

/** Raised when AI_KEY_ENCRYPTION_KEY is present in the environment but invalid. */
export class AiCryptoConfigError extends Error {
  readonly code = "AI_ENCRYPTION_KEY_INVALID";

  constructor(message: string) {
    super(message);
    this.name = "AiCryptoConfigError";
  }
}

/** Parses a 32-byte master key from hex (64 chars) or base64/base64url. Returns null if unset. */
export function parseEncryptionKey(raw: string | undefined): Buffer | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, "base64");
    if (decoded.length === 32) {
      return decoded;
    }
  }

  if (/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, "base64url");
    if (decoded.length === 32) {
      return decoded;
    }
  }

  throw new AiCryptoConfigError(
    "AI_KEY_ENCRYPTION_KEY must encode exactly 32 random bytes as hex or base64.",
  );
}

/** Reads AI_KEY_ENCRYPTION_KEY from process.env (returns null if unset, throws if malformed). */
export function readMasterEncryptionKey(): Buffer | null {
  return parseEncryptionKey(process.env.AI_KEY_ENCRYPTION_KEY);
}

function deriveSubkey(masterKey: Buffer, purpose: SecretPurpose): Buffer {
  if (masterKey.length !== 32) {
    throw new AiCryptoConfigError("Master encryption key must be exactly 32 bytes.");
  }
  const derived = hkdfSync(
    "sha256",
    masterKey,
    Buffer.from("job-search-app:ai-crypto:v1", "utf8"),
    Buffer.from(purpose, "utf8"),
    32,
  );
  return Buffer.from(derived);
}

/** Encrypts binary bytes using AES-256-GCM with an HKDF-SHA256 purpose subkey and AAD. */
export function encryptBinarySecret(
  plaintext: Buffer,
  masterKey: Buffer,
  purpose: SecretPurpose,
  aad: string,
): EncryptedEnvelope {
  const subkey = deriveSubkey(masterKey, purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", subkey, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext, iv, tag };
}

/** Decrypts an AES-256-GCM binary envelope using an HKDF-SHA256 purpose subkey and AAD. */
export function decryptBinarySecret(
  envelope: EncryptedEnvelope,
  masterKey: Buffer,
  purpose: SecretPurpose,
  aad: string,
): Buffer {
  const subkey = deriveSubkey(masterKey, purpose);
  const decipher = createDecipheriv("aes-256-gcm", subkey, envelope.iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(envelope.tag);
  return Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]);
}

/** Encrypts UTF-8 plaintext using AES-256-GCM with an HKDF-SHA256 purpose subkey and AAD. */
export function encryptSecret(
  plaintext: string,
  masterKey: Buffer,
  purpose: SecretPurpose,
  aad: string,
): EncryptedEnvelope {
  return encryptBinarySecret(Buffer.from(plaintext, "utf8"), masterKey, purpose, aad);
}

/** Decrypts an AES-256-GCM envelope using an HKDF-SHA256 purpose subkey and AAD. */
export function decryptSecret(
  envelope: EncryptedEnvelope,
  masterKey: Buffer,
  purpose: SecretPurpose,
  aad: string,
): string {
  return decryptBinarySecret(envelope, masterKey, purpose, aad).toString("utf8");
}

/** Computes a SHA-256 digest buffer for canonical payload/nonce binding. */
export function sha256Buffer(input: string | Buffer): Buffer {
  return createHash("sha256").update(input).digest();
}

/** Constant-time equality comparison for fixed-length digests. */
export function timingSafeEqualBuffer(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export const GEMINI_KEY_AAD = "app_ai_settings:1:gemini_api_key";

export function stagedPayloadAad(attemptId: string, accountId: number): string {
  return `ai_requests:${attemptId}:${accountId}:staged_payload`;
}

export function uploadedFileAad(fileId: number, ownerId: number, purpose: string): string {
  return `uploaded_files:${fileId}:${ownerId}:${purpose}`;
}

/**
 * One-time startup bootstrap: if app_ai_settings has no stored key and both
 * AI_KEY_ENCRYPTION_KEY and GEMINI_API_KEY are set in env, encrypts and stores it.
 * Never overwrites an existing DB key and never logs secret values.
 */
export async function bootstrapGeminiApiKeyFromEnv(
  db: QueryExecutor,
  env: NodeJS.ProcessEnv = process.env,
): Promise<"bootstrapped" | "already_configured" | "skipped_no_env_key" | "skipped_no_encryption_key"> {
  const rawGeminiKey = env.GEMINI_API_KEY?.trim() ?? "";
  if (rawGeminiKey === "") {
    return "skipped_no_env_key";
  }

  const masterKey = parseEncryptionKey(env.AI_KEY_ENCRYPTION_KEY);
  if (!masterKey) {
    return "skipped_no_encryption_key";
  }

  const envelope = encryptSecret(rawGeminiKey, masterKey, "gemini-api-key", GEMINI_KEY_AAD);
  const updated = await db.query(
    `UPDATE app_ai_settings
     SET gemini_api_key_ciphertext = $1,
         gemini_api_key_iv = $2,
         gemini_api_key_tag = $3,
         gemini_api_key_updated_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1 AND gemini_api_key_ciphertext IS NULL`,
    [envelope.ciphertext, envelope.iv, envelope.tag],
  );
  return (updated.rowCount ?? 0) > 0 ? "bootstrapped" : "already_configured";
}
