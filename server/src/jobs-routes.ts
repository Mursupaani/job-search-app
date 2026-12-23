import type { IncomingMessage, ServerResponse } from "node:http";
import {
  cancelAiRequest,
  confirmAiRequest,
  getAiRequestState,
  initiateAiRequestSend,
  resolveAiRequestSpans,
  updatePreviewPromptText,
  type AiRequestPublicState,
  type GatewayDeps,
} from "./ai-gateway.ts";
import type { SpanResolution } from "./ai-redaction.ts";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import { getPool, type QueryExecutor } from "./db.ts";
import { isJsonContentType, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";
import { enqueueCompanySummaryJob } from "./companies.ts";
import { enqueuePostingAssessmentJob } from "./posting-assessments.ts";

export interface JobRow {
  id: number;
  owner_id: number;
  job_type: "posting_assessment" | "cv_extract" | "cv_draft" | "cover_letter_draft" | "consistency_check" | "company_summary";
  posting_id: number | null;
  company_id?: number | null;
  uploaded_file_id: number | null;
  status: string;
  ai_request_attempt_id: string | null;
  result_summary: Record<string, unknown> | null;
  error_message: string | null;
  run_after: Date;
  attempts: number;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

export interface JobPublicView {
  id: number;
  jobType: "posting_assessment" | "cv_extract" | "cv_draft" | "cover_letter_draft" | "consistency_check" | "company_summary";
  postingId: number | null;
  companyId: number | null;
  uploadedFileId: number | null;
  status: string;
  aiRequestAttemptId: string | null;
  resultSummary: Record<string, unknown> | null;
  errorMessage: string | null;
  runAfter: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  aiRequest?: AiRequestPublicState | null;
}

export function serializeJobRow(row: JobRow, aiRequest?: AiRequestPublicState | null): JobPublicView {
  return {
    id: row.id,
    jobType: row.job_type,
    postingId: row.posting_id,
    companyId: row.company_id ?? null,
    uploadedFileId: row.uploaded_file_id,
    status: row.status,
    aiRequestAttemptId: row.ai_request_attempt_id,
    resultSummary: row.result_summary,
    errorMessage: row.error_message,
    runAfter: row.run_after.toISOString(),
    attempts: row.attempts,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    ...(aiRequest !== undefined ? { aiRequest } : {}),
  };
}

export async function loadJobWithAiState(
  db: QueryExecutor,
  ownerId: number,
  jobId: number,
  deps: GatewayDeps = {},
): Promise<JobPublicView | null> {
  const res = await db.query<JobRow>(
    `SELECT id, owner_id, job_type, posting_id, company_id, uploaded_file_id, status,
            ai_request_attempt_id, result_summary, error_message, run_after,
            attempts, created_at, updated_at, completed_at
     FROM background_jobs
     WHERE id = $1 AND owner_id = $2`,
    [jobId, ownerId],
  );
  const row = res.rows[0];
  if (!row) return null;

  let aiRequest: AiRequestPublicState | null = null;
  if (row.ai_request_attempt_id) {
    aiRequest = await getAiRequestState(ownerId, row.ai_request_attempt_id, {
      ...deps,
      pool: deps.pool ?? getPool(),
    });
  }
  return serializeJobRow(row, aiRequest);
}

async function readMutationJson(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Record<string, unknown> | null> {
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return null;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return null;
  }
  if (!isJsonContentType(request)) {
    sendJson(response, 415, { error: "Expected application/json" });
    return null;
  }
  const bodyRes = await readJsonBody(request);
  if (!bodyRes.ok) {
    sendJson(response, bodyRes.status, { error: bodyRes.error });
    return null;
  }
  if (typeof bodyRes.body !== "object" || bodyRes.body === null || Array.isArray(bodyRes.body)) {
    sendJson(response, 400, { error: "Expected a JSON object" });
    return null;
  }
  return bodyRes.body as Record<string, unknown>;
}

/** Routes authenticated owner-scoped /api/jobs and /api/jobs/:id/* endpoints. */
export async function handleJobsRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  deps: GatewayDeps = {},
): Promise<void> {
  applySecurityHeaders(response);
  const gatewayDeps: GatewayDeps = { ...deps, pool: deps.pool ?? getPool() };

  try {
    if (path === "/api/jobs") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const parsedUrl = new URL(request.url ?? path, "https://localhost");
      const postingIdParam = parsedUrl.searchParams.get("postingId");
      const jobTypeParam = parsedUrl.searchParams.get("jobType");
      const postingIdFilter = postingIdParam ? parsePositiveIntId(postingIdParam) : null;

      const session = await runWithSession(request, async (db, accountId) => {
        const clauses = ["owner_id = $1"];
        const params: unknown[] = [accountId];
        if (postingIdFilter !== null) {
          params.push(postingIdFilter);
          clauses.push(`posting_id = $${params.length}`);
        }
        if (
          jobTypeParam === "posting_assessment" ||
          jobTypeParam === "cv_extract" ||
          jobTypeParam === "cv_draft" ||
          jobTypeParam === "cover_letter_draft" ||
          jobTypeParam === "consistency_check" ||
          jobTypeParam === "company_summary"
        ) {
          params.push(jobTypeParam);
          clauses.push(`job_type = $${params.length}`);
        }
        const res = await db.query<JobRow>(
          `SELECT id, owner_id, job_type, posting_id, uploaded_file_id, status,
                  ai_request_attempt_id, result_summary, error_message, run_after,
                  attempts, created_at, updated_at, completed_at
           FROM background_jobs
           WHERE ${clauses.join(" AND ")}
           ORDER BY created_at DESC, id DESC
           LIMIT 50`,
          params,
        );
        return res.rows.map((row) => serializeJobRow(row));
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      sendJson(response, 200, { jobs: session.result });
      return;
    }

    const itemMatch = /^\/api\/jobs\/([^/]+)$/.exec(path);
    if (itemMatch) {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const jobId = parsePositiveIntId(itemMatch[1]);
      const session = await runWithSession(request, async (db, accountId) => {
        if (jobId === null) return null;
        return loadJobWithAiState(db, accountId, jobId, gatewayDeps);
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!session.result) {
        sendJson(response, 404, { error: "Job not found" });
        return;
      }
      sendJson(response, 200, { job: session.result });
      return;
    }

    const actionMatch = /^\/api\/jobs\/([^/]+)\/(resolve-spans|edit-preview|send|confirm|cancel|retry)$/.exec(path);
    if (!actionMatch) {
      sendJson(response, 404, { error: "Not found" });
      return;
    }
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
      return;
    }

    const rawId = actionMatch[1];
    const action = actionMatch[2];
    const jobId = parsePositiveIntId(rawId);

    const needsBody = action === "resolve-spans" || action === "edit-preview" || action === "confirm";
    let body: Record<string, unknown> = {};
    if (needsBody) {
      const parsed = await readMutationJson(request, response);
      if (!parsed) return;
      body = parsed;
    } else {
      if (!readSessionToken(request)) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!isSameOriginRequest(request)) {
        sendJson(response, 403, { error: "Forbidden" });
        return;
      }
    }

    const session = await runWithSession(request, async (db, accountId) => {
      if (jobId === null) {
        return { kind: "not_found" as const };
      }
      const jobRes = await db.query<JobRow>(
        `SELECT id, owner_id, job_type, posting_id, uploaded_file_id, status,
                ai_request_attempt_id, result_summary, error_message, run_after,
                attempts, created_at, updated_at, completed_at
         FROM background_jobs
         WHERE id = $1 AND owner_id = $2`,
        [jobId, accountId],
      );
      const job = jobRes.rows[0];
      if (!job) {
        return { kind: "not_found" as const };
      }

      if (action === "cancel") {
        if (job.ai_request_attempt_id) {
          await cancelAiRequest(accountId, job.ai_request_attempt_id, gatewayDeps).catch(() => undefined);
        }
        await db.query(
          `UPDATE background_jobs
           SET status = 'cancelled',
               worker_claim_id = NULL,
               claimed_at = NULL,
               lease_expires_at = NULL,
               input_payload = NULL,
               completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND owner_id = $2
             AND status NOT IN ('succeeded', 'cancelled')`,
          [job.id, accountId],
        );
        const updated = await loadJobWithAiState(db, accountId, job.id, gatewayDeps);
        return { kind: "ok" as const, job: updated! };
      }

      if (action === "retry") {
        if (job.job_type === "company_summary" && job.company_id !== null && job.company_id !== undefined) {
          const newJobId = await enqueueCompanySummaryJob(db, accountId, job.company_id);
          wakeSharedBackgroundWorker();
          const updated = await loadJobWithAiState(db, accountId, newJobId, gatewayDeps);
          return { kind: "ok" as const, job: updated! };
        }
        if (job.job_type !== "posting_assessment" || job.posting_id === null) {
          return { kind: "error" as const, status: 400, error: "Only posting assessment and company summary jobs can be retried from here." };
        }
        const newJobId = await enqueuePostingAssessmentJob(db, accountId, job.posting_id);
        if (newJobId === null) {
          return { kind: "error" as const, status: 409, error: "Posting is already applied or unavailable." };
        }
        wakeSharedBackgroundWorker();
        const updated = await loadJobWithAiState(db, accountId, newJobId, gatewayDeps);
        return { kind: "ok" as const, job: updated! };
      }

      if (!job.ai_request_attempt_id) {
        return { kind: "error" as const, status: 409, error: "This job has no staged AI request yet." };
      }

      if (action === "resolve-spans") {
        if (!Array.isArray(body.resolutions) || body.resolutions.length === 0 || body.resolutions.length > 200) {
          return { kind: "error" as const, status: 400, error: "resolutions must be a non-empty array." };
        }
        const resolutions: SpanResolution[] = [];
        for (const item of body.resolutions) {
          if (typeof item !== "object" || item === null || Array.isArray(item)) {
            return { kind: "error" as const, status: 400, error: "Invalid resolution entry." };
          }
          const rec = item as Record<string, unknown>;
          if (typeof rec.spanId !== "string" || rec.spanId.trim() === "") {
            return { kind: "error" as const, status: 400, error: "Resolution spanId must be a non-empty string." };
          }
          if (rec.action !== "edit" && rec.action !== "remove" && rec.action !== "keep_safe") {
            return { kind: "error" as const, status: 400, error: "Resolution action must be edit, remove, or keep_safe." };
          }
          if (rec.replacement !== undefined && (typeof rec.replacement !== "string" || rec.replacement.length > 500)) {
            return { kind: "error" as const, status: 400, error: "Resolution replacement must be a string up to 500 characters." };
          }
          resolutions.push({
            spanId: rec.spanId,
            action: rec.action,
            ...(rec.replacement !== undefined ? { replacement: rec.replacement } : {}),
          });
        }
        const res = await resolveAiRequestSpans(accountId, job.ai_request_attempt_id, resolutions, gatewayDeps);
        if (!res.ok) {
          return { kind: "error" as const, status: res.status, error: res.error };
        }
        const nextStatus = res.state.status === "confirmed" ? "ready_to_dispatch" : "awaiting_user";
        await db.query(
          `UPDATE background_jobs SET status = $2, run_after = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [job.id, nextStatus],
        );
        if (nextStatus === "ready_to_dispatch") {
          wakeSharedBackgroundWorker();
        }
        return { kind: "ok" as const, job: serializeJobRow({ ...job, status: nextStatus }, res.state) };
      }

      if (action === "edit-preview") {
        const promptText = typeof body.promptText === "string" ? body.promptText : null;
        if (promptText === null) {
          return { kind: "error" as const, status: 400, error: "promptText is required." };
        }
        const res = await updatePreviewPromptText(accountId, job.ai_request_attempt_id, promptText, gatewayDeps);
        if (!res.ok) {
          return { kind: "error" as const, status: res.status, error: res.error };
        }
        return { kind: "ok" as const, job: serializeJobRow(job, res.state) };
      }

      if (action === "send") {
        const res = await initiateAiRequestSend(accountId, job.ai_request_attempt_id, gatewayDeps);
        if (!res.ok) {
          return { kind: "error" as const, status: res.status, error: res.error };
        }
        return { kind: "ok" as const, job: serializeJobRow(job, res.state) };
      }

      // confirm
      const payloadHashHex = typeof body.payloadHashHex === "string" ? body.payloadHashHex : "";
      const confirmNonce = typeof body.confirmNonce === "string" ? body.confirmNonce : "";
      const res = await confirmAiRequest(
        accountId,
        job.ai_request_attempt_id,
        payloadHashHex,
        confirmNonce,
        gatewayDeps,
      );
      if (!res.ok) {
        return { kind: "error" as const, status: res.status, error: res.error };
      }
      await db.query(
        `UPDATE background_jobs SET status = 'ready_to_dispatch', run_after = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [job.id],
      );
      wakeSharedBackgroundWorker();
      return { kind: "ok" as const, job: serializeJobRow({ ...job, status: "ready_to_dispatch" }, res.state) };
    });

    if (!session.authenticated) {
      sendJson(response, 401, { error: "Sign in first" });
      return;
    }
    const out = session.result;
    if (out.kind === "not_found") {
      sendJson(response, 404, { error: "Job not found" });
      return;
    }
    if (out.kind === "error") {
      sendJson(response, out.status, { error: out.error });
      return;
    }
    sendJson(response, 200, { job: out.job });
  } catch (error) {
    logServerError(`${request.method ?? "UNKNOWN"} ${path}`, 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, { error: "Could not process job request." });
    }
  }
}
