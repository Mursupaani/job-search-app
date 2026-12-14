import { readFileSync } from "node:fs";
import { checkCredentials } from "./auth-check.ts";
import { handlePostingById, handlePostingsCollection } from "./job-postings.ts";
import { getSessionStatus, showSignedInPage, signIn, signOut } from "./local-session.ts";
import { handleHealth, startHttpsServer } from "./http-server.ts";
import { handleWebAppRequest } from "./web-assets.ts";

const browserExercise = new Map([
  ["/auth/check-form", { file: "auth-check-form.html", type: "text/html" }],
  ["/auth/check-form.js", { file: "auth-check-form.js", type: "text/javascript" }],
]);

startHttpsServer((request, response) => {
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
  if (handleWebAppRequest(request, response)) {
    return;
  }
  if (path === "/auth/check") {
    void checkCredentials(request, response);
    return;
  }

  if (path === "/auth/sign-in") {
    void signIn(request, response);
    return;
  }
  if (path === "/auth/sign-out") {
    void signOut(request, response);
    return;
  }
  if (path === "/auth/signed-in") {
    void showSignedInPage(request, response);
    return;
  }
  if (path === "/auth/session") {
    void getSessionStatus(request, response);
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

  handleHealth(request, response);
});
