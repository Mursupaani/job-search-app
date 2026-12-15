import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAppRequest } from "./app-server.ts";
import { checkCredentials } from "./auth-check.ts";
import { runWithSession, signOut } from "./local-session.ts";
import { startHttpsServer } from "./http-server.ts";

const browserExercise = new Map([
  ["/auth/check-form", { file: "auth-check-form.html", type: "text/html" }],
  ["/auth/check-form.js", { file: "auth-check-form.js", type: "text/javascript" }],
]);

async function showSignedInPage(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }

  try {
    const session = await runWithSession(request, async () => true);
    if (!session.authenticated) {
      response.writeHead(401).end("Sign in first.");
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Signed in</title><main><h1>Signed in</h1><form method="post" action="/auth/sign-out"><button>Sign out</button></form></main></html>');
  } catch {
    response.writeHead(500).end("Could not check the session.");
  }
}

function handleLocalExerciseRequest(
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const path = request.url?.split("?", 1)[0];
  const asset = browserExercise.get(path ?? "");
  if (asset) {
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
      "Content-Type": `${asset.type}; charset=utf-8`,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(readFileSync(new URL(asset.file, import.meta.url)));
    return;
  }

  if (path === "/auth/check") {
    void checkCredentials(request, response);
    return;
  }
  if (path === "/auth/signed-in") {
    void showSignedInPage(request, response);
    return;
  }
  if (path === "/auth/sign-out") {
    void signOut(request, response, "/auth/check-form");
    return;
  }

  handleAppRequest(request, response);
}

if (import.meta.main) {
  startHttpsServer(handleLocalExerciseRequest);
}
