import assert from "node:assert/strict";
import { test } from "node:test";
import { closePool, createPool, defaultPoolConfig, getPool } from "../src/db.ts";

test("defaultPoolConfig sets bounded connection, idle, and query timeouts", () => {
  assert.equal(defaultPoolConfig.max, 10);
  assert.equal(defaultPoolConfig.connectionTimeoutMillis, 5000);
  assert.equal(defaultPoolConfig.idleTimeoutMillis, 30000);
  assert.equal(defaultPoolConfig.statement_timeout, 10000);
  assert.equal(defaultPoolConfig.query_timeout, 15000);
});

test("createPool runs parameterized queries and enforces statement_timeout", async (t) => {
  const pool = createPool({ statement_timeout: 100 });
  t.after(() => pool.end());

  const { rows } = await pool.query<{ value: number }>("SELECT $1::integer AS value", [42]);
  assert.equal(rows[0]?.value, 42);

  await assert.rejects(
    pool.query("SELECT pg_sleep(1)"),
    { code: "57014" },
  );
});

test("createPool handles idle client error events with sanitized logging", async (t) => {
  const pool = createPool();
  t.after(() => pool.end());

  const loggedMessages: string[] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedMessages.push(args.map((arg) => String(arg)).join(" "));
  };
  t.after(() => {
    console.error = originalConsoleError;
  });

  const error = Object.assign(new Error("postgres://fictional-user:fictional-secret@127.0.0.1/db"), {
    code: "57P01",
  });
  pool.emit("error", error, {} as never);

  assert.equal(loggedMessages.length, 1);
  assert.match(loggedMessages[0], /57P01/);
  assert.doesNotMatch(loggedMessages[0], /fictional-secret|fictional-user/);
});

test("getPool returns a shared singleton and closePool resets it idempotently", async (t) => {
  t.after(() => closePool());

  const first = getPool();
  const second = getPool();
  assert.equal(first, second);

  const { rows } = await first.query<{ ok: number }>("SELECT 1 AS ok");
  assert.equal(rows[0]?.ok, 1);

  await closePool();
  await closePool();

  const third = getPool();
  assert.notEqual(third, first);
  const afterReset = await third.query<{ ok: number }>("SELECT 2 AS ok");
  assert.equal(afterReset.rows[0]?.ok, 2);
});
