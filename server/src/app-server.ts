import type { IncomingMessage, ServerResponse } from "node:http";
import { handleProfileRequest } from "./career-profile.ts";
import { closePool } from "./db.ts";
import { handlePostingById, handlePostingsCollection } from "./job-postings.ts";
import { getSessionStatus, signIn, signOut } from "./local-session.ts";
import { handleMatchingRequest } from "./matching.ts";
import { handleHealth, startHttpsServer } from "./http-server.ts";
import { handleWebAppRequest } from "./web-assets.ts";

/** Routes product web shell, session, postings API, profile API, and health requests. */
export function handleAppRequest(
  request: IncomingMessage,
  response: ServerResponse,
): void {
  if (handleWebAppRequest(request, response)) {
    return;
  }

  const path = request.url?.split("?", 1)[0] ?? "";
  if (path === "/auth/sign-in") {
    void signIn(request, response);
    return;
  }
  if (path === "/auth/sign-out") {
    void signOut(request, response);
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

  const postingMatch = /^\/api\/postings\/([^/]+)$/.exec(path);
  if (postingMatch) {
    void handlePostingById(request, response, postingMatch[1]);
    return;
  }

  if (path === "/api/profile" || path.startsWith("/api/profile/")) {
    void handleProfileRequest(request, response, path);
    return;
  }

  if (path === "/api/matching" || path.startsWith("/api/matching/")) {
    void handleMatchingRequest(request, response, path);
    return;
  }

  handleHealth(request, response);
}

if (import.meta.main) {
  startHttpsServer(handleAppRequest, { onShutdown: closePool });
}
