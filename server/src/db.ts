import { Pool, type PoolConfig } from "pg";

/** Database query interface satisfied by `pg.Pool`, `pg.PoolClient`, and `pg.Client`. */
export type QueryExecutor = Pick<Pool, "query">;

export const defaultPoolConfig: Readonly<PoolConfig> = {
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  statement_timeout: 10000,
  query_timeout: 15000,
};

function getErrorIdentifier(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code = "code" in error && typeof error.code === "string" ? error.code : null;
    if (code) {
      return code;
    }
    const name = "name" in error && typeof error.name === "string" ? error.name : null;
    if (name) {
      return name;
    }
  }
  return "UnknownError";
}

/** Creates a `pg.Pool` with bounded timeouts and a sanitized idle-client error listener. */
export function createPool(config: PoolConfig = {}): Pool {
  const pool = new Pool({ ...defaultPoolConfig, ...config });
  pool.on("error", (error) => {
    console.error(`PostgreSQL pool idle client error (${getErrorIdentifier(error)})`);
  });
  return pool;
}

let sharedPool: Pool | null = null;

/** Returns the lazily initialized shared `pg.Pool` for this server process. */
export function getPool(): Pool {
  if (sharedPool === null) {
    sharedPool = createPool();
  }
  return sharedPool;
}

/** Drains and closes the shared `pg.Pool` if it has been initialized. */
export async function closePool(): Promise<void> {
  const pool = sharedPool;
  sharedPool = null;
  if (pool !== null) {
    await pool.end();
  }
}

/** Runs a callback inside one PostgreSQL transaction on a checked-out PoolClient. */
export async function withTransaction<T>(
  fn: (client: QueryExecutor) => Promise<T>,
  pool: Pool = getPool(),
): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | boolean | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError = rollbackError instanceof Error ? rollbackError : true;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}
