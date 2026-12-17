import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { attachGracefulShutdown } from "../src/http-server.ts";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("attachGracefulShutdown drains in-flight requests before running onShutdown", async (t) => {
  const requestStarted = createDeferred<void>();
  const releaseResponse = createDeferred<void>();

  const server = createServer((_request, response) => {
    requestStarted.resolve();
    void releaseResponse.promise.then(() => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const events: string[] = [];
  let exitCode: number | undefined;
  const handle = attachGracefulShutdown(server, {
    onShutdown: async () => {
      events.push("onShutdown");
    },
    exit: (code) => {
      exitCode = code;
      events.push(`exit:${code}`);
    },
  });
  t.after(() => {
    handle.dispose();
  });

  const { port } = server.address() as AddressInfo;
  const inFlightResponse = fetch(`http://127.0.0.1:${port}/slow`, {
    signal: AbortSignal.timeout(5000),
  });
  await requestStarted.promise;

  const shutdownPromise = handle.shutdown();
  // Calling shutdown twice must be idempotent and wait for the same drain.
  const duplicateShutdown = handle.shutdown();
  await Promise.resolve();
  assert.deepEqual(events, []);

  releaseResponse.resolve();
  const response = await inFlightResponse;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });

  await Promise.all([shutdownPromise, duplicateShutdown]);
  assert.equal(exitCode, 0);
  assert.deepEqual(events, ["onShutdown", "exit:0"]);
});

test("attachGracefulShutdown forces exit when drain exceeds shutdownTimeoutMs", async (t) => {
  const requestStarted = createDeferred<void>();

  const server = createServer((_request, _response) => {
    requestStarted.resolve();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  let exitCode: number | undefined;
  const exitCalled = createDeferred<void>();
  const handle = attachGracefulShutdown(server, {
    shutdownTimeoutMs: 50,
    exit: (code) => {
      exitCode = code;
      exitCalled.resolve();
    },
  });
  t.after(() => {
    handle.dispose();
  });

  const { port } = server.address() as AddressInfo;
  const hungRequest = fetch(`http://127.0.0.1:${port}/hung`, {
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  await requestStarted.promise;

  void handle.shutdown();
  await exitCalled.promise;
  await hungRequest;

  assert.equal(exitCode, 1);
});
