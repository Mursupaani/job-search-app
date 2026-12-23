import type { IncomingMessage, ServerResponse } from "node:http";
import { bootstrapGeminiApiKeyFromEnv } from "./ai-crypto.ts";
import { recoverStaleDispatchingRequests } from "./ai-gateway.ts";
import { pruneExpiredAiRequests } from "./ai-limits.ts";
import { handleAdminAiRequest, handleAiRequest } from "./ai-routes.ts";
import {
  BackgroundWorker,
  recoverInterruptedBackgroundJobs,
  setSharedBackgroundWorker,
} from "./background-worker.ts";
import { handleProfileRequest } from "./career-profile.ts";
import { handleCvFilesRequest } from "./cv-files.ts";
import { closePool, getPool } from "./db.ts";
import { handleApplicationsRequest } from "./applications-routes.ts";
import { handleCompaniesRequest } from "./companies-routes.ts";
import { handleDocumentsRequest } from "./documents-routes.ts";
import { refreshEcbRateIfStale } from "./ecb-rates.ts";
import { handleHealth, startHttpsServer } from "./http-server.ts";
import { logServerError } from "./http-response.ts";
import {
  handlePostingById,
  handlePostingImportUrl,
  handlePostingMarkApplied,
  handlePostingPass,
  handlePostingReassess,
  handlePostingReopen,
  handlePostingsCollection,
  handleReassessStalePostings,
} from "./job-postings.ts";
import { handleJobsRequest } from "./jobs-routes.ts";
import { getSessionStatus, signIn, signOut } from "./local-session.ts";
import { handleMatchingRequest } from "./matching.ts";
import { handleWebAppRequest } from "./web-assets.ts";

/** Routes product web shell, session, postings API, jobs API, profile API, matching API, AI gateway API, and health requests. */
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
  if (path === "/api/postings/reassess-stale") {
    void handleReassessStalePostings(request, response);
    return;
  }
  if (path === "/api/postings/import-url") {
    void handlePostingImportUrl(request, response);
    return;
  }

  const postingMarkAppliedMatch = /^\/api\/postings\/([^/]+)\/mark-applied$/.exec(path);
  if (postingMarkAppliedMatch) {
    void handlePostingMarkApplied(request, response, postingMarkAppliedMatch[1]);
    return;
  }

  const postingPassMatch = /^\/api\/postings\/([^/]+)\/pass$/.exec(path);
  if (postingPassMatch) {
    void handlePostingPass(request, response, postingPassMatch[1]);
    return;
  }

  const postingReopenMatch = /^\/api\/postings\/([^/]+)\/reopen$/.exec(path);
  if (postingReopenMatch) {
    void handlePostingReopen(request, response, postingReopenMatch[1]);
    return;
  }

  const postingReassessMatch = /^\/api\/postings\/([^/]+)\/reassess$/.exec(path);
  if (postingReassessMatch) {
    void handlePostingReassess(request, response, postingReassessMatch[1]);
    return;
  }

  const postingDocumentsMatch = /^\/api\/postings\/[^/]+\/documents(?:\/generate)?$/.exec(path);
  if (postingDocumentsMatch) {
    void handleDocumentsRequest(request, response, path);
    return;
  }

  if (path === "/api/companies" || path.startsWith("/api/companies/")) {
    void handleCompaniesRequest(request, response, path);
    return;
  }

  if (path === "/api/applications" || path.startsWith("/api/applications/")) {
    void handleApplicationsRequest(request, response, path);
    return;
  }

  if (
    path === "/api/document-templates" ||
    path.startsWith("/api/document-templates/") ||
    path.startsWith("/api/documents/")
  ) {
    void handleDocumentsRequest(request, response, path);
    return;
  }

  const postingMatch = /^\/api\/postings\/([^/]+)$/.exec(path);
  if (postingMatch) {
    void handlePostingById(request, response, postingMatch[1]);
    return;
  }

  if (path === "/api/jobs" || path.startsWith("/api/jobs/")) {
    void handleJobsRequest(request, response, path);
    return;
  }

  if (path === "/api/profile/cv-files" || path.startsWith("/api/profile/cv-files/")) {
    void handleCvFilesRequest(request, response, path);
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

  if (path === "/api/ai" || path.startsWith("/api/ai/")) {
    void handleAiRequest(request, response, path);
    return;
  }

  if (path === "/api/admin/ai" || path.startsWith("/api/admin/ai/")) {
    void handleAdminAiRequest(request, response, path);
    return;
  }

  handleHealth(request, response);
}

async function runStartupMaintenance(): Promise<void> {
  const pool = getPool();
  try {
    await bootstrapGeminiApiKeyFromEnv(pool);
  } catch (error) {
    logServerError("startup bootstrapGeminiApiKeyFromEnv", 500, error);
  }
  try {
    await recoverStaleDispatchingRequests(pool, true);
  } catch (error) {
    logServerError("startup recoverStaleDispatchingRequests", 500, error);
  }
  try {
    await recoverInterruptedBackgroundJobs(pool);
  } catch (error) {
    logServerError("startup recoverInterruptedBackgroundJobs", 500, error);
  }
  try {
    await pruneExpiredAiRequests(pool);
  } catch (error) {
    logServerError("startup pruneExpiredAiRequests", 500, error);
  }
  // Best-effort non-blocking ECB refresh; offline environments keep cached rate.
  void refreshEcbRateIfStale(pool).catch(() => undefined);
}

if (import.meta.main) {
  const worker = new BackgroundWorker({ pool: getPool() });
  setSharedBackgroundWorker(worker);

  void runStartupMaintenance().finally(() => {
    worker.start();
  });

  const maintenanceTimer = setInterval(() => {
    const pool = getPool();
    void recoverStaleDispatchingRequests(pool, false).catch(() => undefined);
    void pruneExpiredAiRequests(pool).catch(() => undefined);
    void refreshEcbRateIfStale(pool).catch(() => undefined);
  }, 60 * 60 * 1000);
  maintenanceTimer.unref();

  startHttpsServer(handleAppRequest, {
    onShutdown: async () => {
      clearInterval(maintenanceTimer);
      setSharedBackgroundWorker(null);
      await worker.stop();
      await closePool();
    },
  });
}
