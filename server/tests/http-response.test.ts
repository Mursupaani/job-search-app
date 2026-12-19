import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkCredentials } from "../src/auth-check.ts";
import { closePool } from "../src/db.ts";
import {
  applySecurityHeaders,
  logServerError,
  securityHeaders,
  sendJson,
} from "../src/http-response.ts";
import { handlePostingById, handlePostingsCollection } from "../src/job-postings.ts";
import { getSessionStatus, signOut } from "../src/local-session.ts";

const origin = "https://127.0.0.1:3000";
const dummyToken = "A".repeat(43);
const dummyCookie = `__Host-job-search-session=${dummyToken}`;

function assertSecurityHeaders(headers: Headers) {
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
}

function captureConsoleErrors(t: { after: (fn: () => void) => void }): string[] {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };
  t.after(() => {
    console.error = original;
  });
  return logged;
}

test("securityHeaders, applySecurityHeaders, and sendJson enforce consistent security headers", async (t) => {
  assert.deepEqual(securityHeaders, {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });

  const server = createServer((request, response) => {
    if (request.url === "/applied") {
      applySecurityHeaders(response);
      response.writeHead(204);
      response.end();
      return;
    }
    sendJson(response, 201, { ok: true }, { Location: "/items/1" });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const { port } = server.address() as AddressInfo;

  const applied = await fetch(`http://127.0.0.1:${port}/applied`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(applied.status, 204);
  assertSecurityHeaders(applied.headers);

  const jsonResponse = await fetch(`http://127.0.0.1:${port}/json`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(jsonResponse.status, 201);
  assert.equal(jsonResponse.headers.get("location"), "/items/1");
  assert.match(jsonResponse.headers.get("content-type") ?? "", /^application\/json\b/);
  assertSecurityHeaders(jsonResponse.headers);
  assert.deepEqual(await jsonResponse.json(), { ok: true });
});

test("logServerError logs only operational metadata and validated error identifiers", (t) => {
  const logged = captureConsoleErrors(t);

  const pgError = Object.assign(
    new Error("SELECT * FROM accounts WHERE password_hash = 'secret-password-hash'"),
    {
      name: "DatabaseError",
      code: "57P01",
      detail: "sensitive-sql-detail",
      stack: "stack-with-secret",
    },
  );
  logServerError("POST /auth/sign-in", 500, pgError);

  const injectedError = Object.assign(
    new Error("secret-message"),
    {
      name: "Bad Name\nForgedLog=1",
      code: "bad code with spaces",
    },
  );
  logServerError("GET /api/postings", 500, injectedError);

  logServerError("GET /auth/session", 500, "plain-string-with-secret-token");

  assert.equal(logged.length, 3);
  assert.match(logged[0], /route=POST \/auth\/sign-in/);
  assert.match(logged[0], /status=500/);
  assert.match(logged[0], /name=DatabaseError/);
  assert.match(logged[0], /code=57P01/);
  assert.doesNotMatch(logged[0], /secret-password-hash|sensitive-sql-detail|stack-with-secret/);

  assert.match(logged[1], /route=GET \/api\/postings/);
  assert.match(logged[1], /status=500/);
  assert.match(logged[1], /name=UnknownError/);
  assert.doesNotMatch(logged[1], /ForgedLog|secret-message|bad code/);

  assert.match(logged[2], /route=GET \/auth\/session/);
  assert.match(logged[2], /status=500/);
  assert.match(logged[2], /name=UnknownError/);
  assert.doesNotMatch(logged[2], /plain-string-with-secret-token/);
});

test("checkCredentials logs sanitized 500 metadata when completion throws", async (t) => {
  const logged = captureConsoleErrors(t);

  const server = createServer((request, response) => {
    void checkCredentials(request, response, async () => {
      throw Object.assign(
        new Error("secret-credential-leak-in-message"),
        { name: "CompletionFailure", code: "57P01" },
      );
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/auth/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: "fictional-log-check",
      password: "fictional-secret-password-value",
    }),
    signal: AbortSignal.timeout(5000),
  });

  assert.equal(response.status, 500);
  assertSecurityHeaders(response.headers);
  assert.deepEqual(await response.json(), { error: "Could not check credentials" });

  assert.equal(logged.length, 1);
  assert.match(logged[0], /route=POST \/auth\/sign-in/);
  assert.match(logged[0], /status=500/);
  assert.match(logged[0], /name=CompletionFailure/);
  assert.match(logged[0], /code=57P01/);
  assert.doesNotMatch(
    logged[0],
    /secret-credential-leak-in-message|fictional-log-check|fictional-secret-password-value/,
  );
});

test("session and postings handlers log sanitized 500 metadata on database errors", async (t) => {
  const logged = captureConsoleErrors(t);
  const originalDatabase = process.env.PGDATABASE;
  const missingDatabase = "fictional_missing_db_check";

  await closePool();
  process.env.PGDATABASE = missingDatabase;
  t.after(async () => {
    await closePool();
    if (originalDatabase === undefined) {
      delete process.env.PGDATABASE;
    } else {
      process.env.PGDATABASE = originalDatabase;
    }
  });

  const server = createServer((request, response) => {
    const path = request.url?.split("?", 1)[0];
    if (path === "/auth/session") {
      void getSessionStatus(request, response);
      return;
    }
    if (path === "/auth/sign-out") {
      void signOut(request, response);
      return;
    }
    if (path === "/api/postings") {
      void handlePostingsCollection(request, response);
      return;
    }
    const postingMatch = /^\/api\/postings\/([^/]+)$/.exec(path ?? "");
    if (postingMatch) {
      void handlePostingById(request, response, postingMatch[1]);
      return;
    }
    response.writeHead(404).end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const sensitivePostingBody = "confidential-posting-body-text-never-log";

  const cases: Array<{
    expectedRoute: string;
    request: () => Promise<Response>;
  }> = [
    {
      expectedRoute: "GET /auth/session",
      request: () =>
        fetch(`http://127.0.0.1:${port}/auth/session`, {
          headers: { Cookie: dummyCookie },
          signal: AbortSignal.timeout(5000),
        }),
    },
    {
      expectedRoute: "POST /auth/sign-out",
      request: () =>
        fetch(`http://127.0.0.1:${port}/auth/sign-out`, {
          method: "POST",
          headers: { Cookie: dummyCookie, Origin: origin },
          signal: AbortSignal.timeout(5000),
        }),
    },
    {
      expectedRoute: "GET /api/postings",
      request: () =>
        fetch(`http://127.0.0.1:${port}/api/postings`, {
          headers: { Cookie: dummyCookie },
          signal: AbortSignal.timeout(5000),
        }),
    },
    {
      expectedRoute: "POST /api/postings",
      request: () =>
        fetch(`http://127.0.0.1:${port}/api/postings`, {
          method: "POST",
          headers: {
            Cookie: dummyCookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ originalText: sensitivePostingBody }),
          signal: AbortSignal.timeout(5000),
        }),
    },
    {
      expectedRoute: "GET /api/postings/:id",
      request: () =>
        fetch(`http://127.0.0.1:${port}/api/postings/42`, {
          headers: { Cookie: dummyCookie },
          signal: AbortSignal.timeout(5000),
        }),
    },
    {
      expectedRoute: "PATCH /api/postings/:id",
      request: () =>
        fetch(`http://127.0.0.1:${port}/api/postings/42`, {
          method: "PATCH",
          headers: {
            Cookie: dummyCookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ companyName: sensitivePostingBody }),
          signal: AbortSignal.timeout(5000),
        }),
    },
  ];

  for (const [index, entry] of cases.entries()) {
    const response = await entry.request();
    assert.equal(response.status, 500, `expected 500 for ${entry.expectedRoute}`);
    assertSecurityHeaders(response.headers);

    const logLine = logged[index];
    assert.ok(logLine, `expected log entry for ${entry.expectedRoute}`);
    assert.ok(logLine.includes(`route=${entry.expectedRoute}`), `unexpected log route: ${logLine}`);
    assert.match(logLine, /status=500/);
    assert.match(logLine, /code=3D000/);
    assert.doesNotMatch(
      logLine,
      new RegExp(`${dummyToken}|${sensitivePostingBody}|${missingDatabase}|/api/postings/42`),
    );
  }
});
