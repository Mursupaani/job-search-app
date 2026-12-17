import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { QueryExecutor } from "./db.ts";

const argon2Async = promisify(argon2);
const saltLength = 16;
const hashOptions = { memory: 19 * 1024, passes: 2, parallelism: 1, tagLength: 32 };
const hashPrefix = `$argon2id$v=19$m=${hashOptions.memory},t=${hashOptions.passes},p=${hashOptions.parallelism}$`;

/** Error thrown when password hashing/verification reaches its concurrency and queue cap. */
export class PasswordHashBusyError extends Error {
  constructor(message = "Password hashing capacity is temporarily full.") {
    super(message);
    this.name = "PasswordHashBusyError";
  }
}

export interface ConcurrencyLimiter {
  run<T>(task: () => Promise<T>): Promise<T>;
}

/** Bounds simultaneous executions and queued waiters in FIFO order. */
export function createConcurrencyLimiter(
  maxConcurrent: number,
  maxQueued: number,
): ConcurrencyLimiter {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new RangeError("maxConcurrent must be a positive integer");
  }
  if (!Number.isInteger(maxQueued) || maxQueued < 0) {
    throw new RangeError("maxQueued must be a non-negative integer");
  }

  let active = 0;
  const queue: Array<() => void> = [];

  async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active < maxConcurrent) {
      active += 1;
    } else {
      if (queue.length >= maxQueued) {
        throw new PasswordHashBusyError();
      }
      await new Promise<void>((resolve) => {
        queue.push(resolve);
      });
    }

    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) {
        next();
      } else {
        active -= 1;
      }
    }
  }

  return { run };
}

const passwordHashLimiter = createConcurrencyLimiter(2, 4);

function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return passwordHashLimiter.run(() =>
    argon2Async("argon2id", { ...hashOptions, message: password, nonce: salt }),
  );
}

function encodeHashPart(bytes: Buffer): string {
  return bytes.toString("base64").replace(/=+$/, "");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(saltLength);
  const key = await derivePasswordKey(password, salt);
  return `${hashPrefix}${encodeHashPart(salt)}$${encodeHashPart(key)}`;
}

async function matchesPassword(password: string, storedHash: string): Promise<boolean> {
  const [encodedSalt = "", encodedKey = "", extra] = storedHash.slice(hashPrefix.length).split("$");
  const salt = Buffer.from(encodedSalt, "base64");
  const storedKey = Buffer.from(encodedKey, "base64");
  const validHash = storedHash.startsWith(hashPrefix) && extra === undefined &&
    salt.length === saltLength && storedKey.length === hashOptions.tagLength &&
    encodeHashPart(salt) === encodedSalt && encodeHashPart(storedKey) === encodedKey;

  // Do the same costly hashing work when the identifier has no usable hash.
  const key = await derivePasswordKey(password, validHash ? salt : Buffer.alloc(saltLength));
  const matches = timingSafeEqual(key, validHash ? storedKey : Buffer.alloc(hashOptions.tagLength));
  return validHash && matches;
}

function lowercaseAscii(value: string): string {
  return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

export async function verifyAccountPassword(
  db: QueryExecutor,
  identifier: string,
  password: string,
): Promise<number | null> {
  const isEmail = identifier.includes("@");
  const query = isEmail
    ? `SELECT id, password_hash FROM accounts
       WHERE casefold(sign_in_email) = casefold($1 COLLATE pg_unicode_fast)`
    : "SELECT id, password_hash FROM accounts WHERE username = $1";
  const lookupIdentifier = isEmail ? identifier : lowercaseAscii(identifier);
  const { rows } = await db.query<{ id: number; password_hash: string | null }>(
    query,
    [lookupIdentifier],
  );
  const account = rows[0];
  const matches = await matchesPassword(password, account?.password_hash ?? "");
  return matches ? account.id : null;
}
