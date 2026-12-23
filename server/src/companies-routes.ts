import type { IncomingMessage, ServerResponse } from "node:http";
import { cancelAiRequest } from "./ai-gateway.ts";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import {
  enqueueCompanySummaryJob,
  findCloseCompanyMatches,
  findOrCreateCompanyByName,
  listOwnerCompanyNames,
  serializeCompanyRow,
  type CompanySummarySource,
  type CompanySummaryStatus,
} from "./companies.ts";
import { getPool, withTransaction, type QueryExecutor } from "./db.ts";
import { isJsonContentType, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { loadJobWithAiState, serializeJobRow, type JobPublicView, type JobRow } from "./jobs-routes.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";

const singleLineControlPattern = /[\u0000-\u001F\u007F]/;

function parseCompanyName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || singleLineControlPattern.test(raw)) {
    return { ok: false, error: "Invalid company name." };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 200) {
    return { ok: false, error: "Company name must be 1–200 characters." };
  }
  return { ok: true, value: trimmed };
}

function parseOptionalExtraNotes(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string" || raw.includes("\u0000")) {
    return { ok: false, error: "Invalid extraNotes." };
  }
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (trimmed.length > 16_000) {
    return { ok: false, error: "extraNotes must be at most 16000 characters." };
  }
  return { ok: true, value: trimmed };
}

async function readMutationJson(
  request: IncomingMessage,
  response: ServerResponse,
  options: { allowEmpty?: boolean } = {},
): Promise<Record<string, unknown> | null> {
  if (!readSessionToken(request)) {
    sendJson(response, 401, { error: "Sign in first" });
    return null;
  }
  if (!isSameOriginRequest(request)) {
    sendJson(response, 403, { error: "Forbidden" });
    return null;
  }
  const contentLength = Number(request.headers["content-length"] ?? "0");
  if (options.allowEmpty && !isJsonContentType(request) && contentLength === 0) {
    return {};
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

async function loadLatestSummaryJob(
  db: QueryExecutor,
  ownerId: number,
  companyId: number,
): Promise<JobPublicView | null> {
  const res = await db.query<{ id: number }>(
    `SELECT id FROM background_jobs
     WHERE owner_id = $1 AND company_id = $2 AND job_type = 'company_summary'
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [ownerId, companyId],
  );
  const jobId = res.rows[0]?.id;
  if (!jobId) return null;
  return loadJobWithAiState(db, ownerId, jobId, { pool: getPool() });
}

async function loadCompanyDetail(
  db: QueryExecutor,
  ownerId: number,
  companyId: number,
) {
  const rowRes = await db.query<{
    id: number;
    name: string;
    summary: string | null;
    summary_sources: CompanySummarySource[];
    summary_generated_at: Date | null;
    summary_status: CompanySummaryStatus;
    extra_notes: string | null;
    created_at: Date;
    updated_at: Date;
    postings_count: string;
    applications_count: string;
  }>(
    `SELECT c.id, c.name, c.summary, c.summary_sources, c.summary_generated_at, c.summary_status,
            c.extra_notes, c.created_at, c.updated_at,
            (SELECT count(*) FROM job_postings jp WHERE jp.owner_id = c.owner_id AND jp.company_id = c.id) AS postings_count,
            (SELECT count(*) FROM applications a WHERE a.owner_id = c.owner_id AND a.company_id = c.id) AS applications_count
     FROM companies c
     WHERE c.id = $1 AND c.owner_id = $2`,
    [companyId, ownerId],
  );
  const row = rowRes.rows[0];
  if (!row) return null;

  const postingsRes = await db.query<{
    id: number;
    position_title: string | null;
    company_name: string | null;
    source_url: string | null;
    applied_at: Date | null;
    passed_at: Date | null;
    created_at: Date;
    outcome: string | null;
  }>(
    `SELECT jp.id, jp.position_title, jp.company_name, jp.source_url,
            jp.applied_at, jp.passed_at, jp.created_at, pa.outcome
     FROM job_postings jp
     LEFT JOIN posting_assessments pa ON pa.posting_id = jp.id AND pa.owner_id = jp.owner_id
     WHERE jp.owner_id = $1 AND jp.company_id = $2
     ORDER BY jp.created_at DESC, jp.id DESC`,
    [ownerId, companyId],
  );

  const appsRes = await db.query<{
    id: number;
    posting_id: number;
    company_name: string;
    position_title: string;
    applied_at: Date;
    submitted_cv_version_id: number | null;
    submitted_cover_letter_version_id: number | null;
    cv_deleted_at: Date | null;
    cover_letter_deleted_at: Date | null;
  }>(
    `SELECT id, posting_id, company_name, position_title, applied_at,
            submitted_cv_version_id, submitted_cover_letter_version_id,
            cv_deleted_at, cover_letter_deleted_at
     FROM applications
     WHERE owner_id = $1 AND company_id = $2
     ORDER BY applied_at DESC, id DESC`,
    [ownerId, companyId],
  );

  const appIds = appsRes.rows.map((a) => a.id);
  const repliesByApp = new Map<number, Array<{ id: number; receivedAt: string; content: string; createdAt: string }>>();
  if (appIds.length > 0) {
    const repliesRes = await db.query<{
      id: number;
      application_id: number;
      received_at: Date;
      content: string;
      created_at: Date;
    }>(
      `SELECT id, application_id, received_at, content, created_at
       FROM application_replies
       WHERE owner_id = $1 AND application_id = ANY($2::int[])
       ORDER BY received_at ASC, id ASC`,
      [ownerId, appIds],
    );
    for (const r of repliesRes.rows) {
      const list = repliesByApp.get(r.application_id) ?? [];
      list.push({
        id: r.id,
        receivedAt: r.received_at.toISOString(),
        content: r.content,
        createdAt: r.created_at.toISOString(),
      });
      repliesByApp.set(r.application_id, list);
    }
  }

  const allCompanies = await listOwnerCompanyNames(db, ownerId);
  const closeMatches = findCloseCompanyMatches(row.name, allCompanies, row.id);
  const activeSummaryJob = await loadLatestSummaryJob(db, ownerId, companyId);

  return {
    company: serializeCompanyRow(row),
    postings: postingsRes.rows.map((p) => ({
      id: p.id,
      positionTitle: p.position_title,
      companyName: p.company_name,
      sourceUrl: p.source_url,
      appliedAt: p.applied_at ? p.applied_at.toISOString() : null,
      passedAt: p.passed_at ? p.passed_at.toISOString() : null,
      createdAt: p.created_at.toISOString(),
      outcome: p.outcome,
    })),
    applications: appsRes.rows.map((a) => ({
      id: a.id,
      postingId: a.posting_id,
      companyName: a.company_name,
      positionTitle: a.position_title,
      appliedAt: a.applied_at.toISOString(),
      hasSubmittedCv: a.submitted_cv_version_id !== null,
      hasSubmittedCoverLetter: a.submitted_cover_letter_version_id !== null,
      cvDeletedAt: a.cv_deleted_at ? a.cv_deleted_at.toISOString() : null,
      coverLetterDeletedAt: a.cover_letter_deleted_at ? a.cover_letter_deleted_at.toISOString() : null,
      replies: repliesByApp.get(a.id) ?? [],
    })),
    closeMatches,
    activeSummaryJob,
  };
}

/** Routes /api/companies and /api/companies/* endpoints. */
export async function handleCompaniesRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);
  const parsedUrl = new URL(request.url ?? path, "https://localhost");

  try {
    // GET /api/companies/suggest?name=...
    if (path === "/api/companies/suggest") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const rawName = (parsedUrl.searchParams.get("name") ?? "").trim();
      const session = await runWithSession(request, async (db, accountId) => {
        if (!rawName) return { exactMatch: null, closeMatches: [] };
        const exactRes = await db.query<{ id: number; name: string }>(
          `SELECT id, name
           FROM companies
           WHERE owner_id = $1
             AND casefold(name COLLATE "pg_unicode_fast") = casefold($2::text COLLATE "pg_unicode_fast")
           LIMIT 1`,
          [accountId, rawName],
        );
        const exactMatch = exactRes.rows[0] ?? null;
        const all = await listOwnerCompanyNames(db, accountId);
        const closeMatches = findCloseCompanyMatches(rawName, all, exactMatch?.id);
        return { exactMatch, closeMatches };
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      sendJson(response, 200, session.result);
      return;
    }

    // GET/POST /api/companies
    if (path === "/api/companies") {
      if (request.method === "GET") {
        const session = await runWithSession(request, async (db, accountId) => {
          const res = await db.query<{
            id: number;
            name: string;
            summary: string | null;
            summary_sources: CompanySummarySource[];
            summary_generated_at: Date | null;
            summary_status: CompanySummaryStatus;
            extra_notes: string | null;
            created_at: Date;
            updated_at: Date;
            postings_count: string;
            applications_count: string;
          }>(
            `SELECT c.id, c.name, c.summary, c.summary_sources, c.summary_generated_at, c.summary_status,
                    c.extra_notes, c.created_at, c.updated_at,
                    (SELECT count(*) FROM job_postings jp WHERE jp.owner_id = c.owner_id AND jp.company_id = c.id) AS postings_count,
                    (SELECT count(*) FROM applications a WHERE a.owner_id = c.owner_id AND a.company_id = c.id) AS applications_count
             FROM companies c
             WHERE c.owner_id = $1
             ORDER BY c.name ASC, c.id ASC`,
            [accountId],
          );

          const jobsRes = await db.query<JobRow>(
            `SELECT DISTINCT ON (company_id)
                    id, owner_id, job_type, posting_id, uploaded_file_id, status,
                    ai_request_attempt_id, result_summary, error_message, run_after,
                    attempts, created_at, updated_at, completed_at, company_id
             FROM background_jobs
             WHERE owner_id = $1 AND job_type = 'company_summary' AND company_id IS NOT NULL
             ORDER BY company_id, created_at DESC, id DESC`,
            [accountId],
          );
          const jobMap = new Map<number, JobPublicView>();
          for (const jr of jobsRes.rows) {
            if (jr.company_id !== null && jr.company_id !== undefined) {
              jobMap.set(jr.company_id, serializeJobRow(jr));
            }
          }

          return {
            companies: res.rows.map((r) => ({
              ...serializeCompanyRow(r),
              activeSummaryJob: jobMap.get(r.id) ?? null,
            })),
          };
        });
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        sendJson(response, 200, session.result);
        return;
      }

      if (request.method === "POST") {
        const body = await readMutationJson(request, response);
        if (!body) return;
        const nameRes = parseCompanyName(body.name);
        if (!nameRes.ok) {
          sendJson(response, 400, { error: nameRes.error });
          return;
        }
        const notesRes = parseOptionalExtraNotes(body.extraNotes);
        if (!notesRes.ok) {
          sendJson(response, 400, { error: notesRes.error });
          return;
        }
        const session = await runWithSession(request, async (_db, accountId) =>
          withTransaction(async (tx) => {
            const out = await findOrCreateCompanyByName(tx, accountId, nameRes.value);
            if (notesRes.value !== null && out.company.extraNotes === null) {
              await tx.query(
                `UPDATE companies SET extra_notes = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND owner_id = $2`,
                [out.company.id, accountId, notesRes.value],
              );
              out.company.extraNotes = notesRes.value;
            }
            return out;
          }),
        );
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        sendJson(response, session.result.created ? 201 : 200, session.result);
        return;
      }

      sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
      return;
    }

    // POST /api/companies/:sourceId/merge
    const mergeMatch = /^\/api\/companies\/([^/]+)\/merge$/.exec(path);
    if (mergeMatch) {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const sourceId = parsePositiveIntId(mergeMatch[1]);
      if (sourceId === null) {
        sendJson(response, 400, { error: "Invalid company id." });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      const targetId = parsePositiveIntId(String(body.targetCompanyId ?? ""));
      if (targetId === null || targetId === sourceId) {
        sendJson(response, 400, { error: "Provide a different valid targetCompanyId." });
        return;
      }

      const session = await runWithSession(request, async (_db, accountId) => {
        const txOut = await withTransaction(async (tx) => {
          const [firstId, secondId] = sourceId < targetId ? [sourceId, targetId] : [targetId, sourceId];
          const lockRes = await tx.query<{
            id: number;
            summary: string | null;
            summary_sources: CompanySummarySource[];
            summary_generated_at: Date | null;
            summary_status: CompanySummaryStatus;
            extra_notes: string | null;
          }>(
            `SELECT id, summary, summary_sources, summary_generated_at, summary_status, extra_notes
             FROM companies
             WHERE owner_id = $1 AND id = ANY($2::int[])
             ORDER BY id ASC
             FOR UPDATE`,
            [accountId, [firstId, secondId]],
          );
          const sourceRow = lockRes.rows.find((r) => r.id === sourceId);
          const targetRow = lockRes.rows.find((r) => r.id === targetId);
          if (!sourceRow || !targetRow) {
            return { kind: "not_found" as const };
          }

          await tx.query(
            `UPDATE job_postings SET company_id = $3 WHERE owner_id = $1 AND company_id = $2`,
            [accountId, sourceId, targetId],
          );
          await tx.query(
            `UPDATE applications SET company_id = $3, updated_at = CURRENT_TIMESTAMP WHERE owner_id = $1 AND company_id = $2`,
            [accountId, sourceId, targetId],
          );

          const mergedNotes = [targetRow.extra_notes, sourceRow.extra_notes]
            .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
            .join("\n\n")
            .slice(0, 16_000) || null;
          const keepSourceSummary = targetRow.summary_status === "none" && sourceRow.summary_status === "ready";

          await tx.query(
            `UPDATE companies
             SET extra_notes = $3,
                 summary = CASE WHEN $4::boolean THEN $5::text ELSE summary END,
                 summary_sources = CASE WHEN $4::boolean THEN $6::jsonb ELSE summary_sources END,
                 summary_generated_at = CASE WHEN $4::boolean THEN $7::timestamptz ELSE summary_generated_at END,
                 summary_status = CASE WHEN $4::boolean THEN $8::text ELSE summary_status END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND owner_id = $2`,
            [
              targetId,
              accountId,
              mergedNotes,
              keepSourceSummary,
              sourceRow.summary,
              JSON.stringify(sourceRow.summary_sources ?? []),
              sourceRow.summary_generated_at,
              sourceRow.summary_status,
            ],
          );

          const jobsRes = await tx.query<{ ai_request_attempt_id: string | null }>(
            `UPDATE background_jobs
             SET status = 'cancelled',
                 worker_claim_id = NULL,
                 claimed_at = NULL,
                 lease_expires_at = NULL,
                 error_message = 'Company merged into another record.',
                 completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
                 updated_at = CURRENT_TIMESTAMP
             WHERE owner_id = $1 AND company_id = $2
               AND status IN (
                 'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
                 'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
               )
             RETURNING ai_request_attempt_id`,
            [accountId, sourceId],
          );
          const attemptIds = jobsRes.rows
            .map((j) => j.ai_request_attempt_id)
            .filter((id): id is string => typeof id === "string");

          await tx.query(`DELETE FROM companies WHERE id = $1 AND owner_id = $2`, [sourceId, accountId]);
          const detail = await loadCompanyDetail(tx, accountId, targetId);
          return { kind: "ok" as const, detail, attemptIds };
        });

        if (txOut.kind === "ok" && txOut.attemptIds.length > 0) {
          for (const attemptId of txOut.attemptIds) {
            await cancelAiRequest(accountId, attemptId, { pool: getPool() }).catch(() => undefined);
          }
        }
        return txOut;
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result.kind === "not_found" || !session.result.detail) {
        sendJson(response, 404, { error: "Company not found." });
        return;
      }
      sendJson(response, 200, session.result.detail);
      return;
    }

    // POST /api/companies/:id/generate-summary
    const summaryMatch = /^\/api\/companies\/([^/]+)\/generate-summary$/.exec(path);
    if (summaryMatch) {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const companyId = parsePositiveIntId(summaryMatch[1]);
      if (companyId === null) {
        sendJson(response, 400, { error: "Invalid company id." });
        return;
      }
      const body = await readMutationJson(request, response, { allowEmpty: true });
      if (!body) return;
      const hasExtraNotes = Object.hasOwn(body, "extraNotes");
      const notesRes = hasExtraNotes ? parseOptionalExtraNotes(body.extraNotes) : { ok: true as const, value: null };
      if (!notesRes.ok) {
        sendJson(response, 400, { error: notesRes.error });
        return;
      }

      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (tx) => {
          const check = await tx.query<{ id: number }>(
            `SELECT id FROM companies WHERE id = $1 AND owner_id = $2`,
            [companyId, accountId],
          );
          if (!check.rows[0]) return null;
          if (hasExtraNotes) {
            await tx.query(
              `UPDATE companies SET extra_notes = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND owner_id = $2`,
              [companyId, accountId, notesRes.value],
            );
          }
          const jobId = await enqueueCompanySummaryJob(tx, accountId, companyId);
          return loadJobWithAiState(tx, accountId, jobId, { pool: getPool() });
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!session.result) {
        sendJson(response, 404, { error: "Company not found." });
        return;
      }
      wakeSharedBackgroundWorker();
      sendJson(response, 202, { job: session.result });
      return;
    }

    // GET/PATCH /api/companies/:id
    const idMatch = /^\/api\/companies\/([^/]+)$/.exec(path);
    if (idMatch) {
      const companyId = parsePositiveIntId(idMatch[1]);
      if (companyId === null) {
        sendJson(response, 400, { error: "Invalid company id." });
        return;
      }
      if (request.method === "GET") {
        const session = await runWithSession(request, (db, accountId) =>
          loadCompanyDetail(db, accountId, companyId),
        );
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        if (!session.result) {
          sendJson(response, 404, { error: "Company not found." });
          return;
        }
        sendJson(response, 200, session.result);
        return;
      }

      if (request.method === "PATCH") {
        const body = await readMutationJson(request, response);
        if (!body) return;
        const hasName = Object.hasOwn(body, "name");
        const hasExtraNotes = Object.hasOwn(body, "extraNotes");
        if (!hasName && !hasExtraNotes) {
          sendJson(response, 400, { error: "Provide name or extraNotes to update." });
          return;
        }
        let nextName: string | null = null;
        if (hasName) {
          const parsed = parseCompanyName(body.name);
          if (!parsed.ok) {
            sendJson(response, 400, { error: parsed.error });
            return;
          }
          nextName = parsed.value;
        }
        let nextNotes: string | null = null;
        if (hasExtraNotes) {
          const parsed = parseOptionalExtraNotes(body.extraNotes);
          if (!parsed.ok) {
            sendJson(response, 400, { error: parsed.error });
            return;
          }
          nextNotes = parsed.value;
        }

        const session = await runWithSession(request, async (_db, accountId) =>
          withTransaction(async (tx) => {
            const updateRes = await tx.query<{ id: number }>(
              `UPDATE companies
               SET name = CASE WHEN $3::boolean THEN $4::text ELSE name END,
                   extra_notes = CASE WHEN $5::boolean THEN $6::text ELSE extra_notes END,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1 AND owner_id = $2
               RETURNING id`,
              [companyId, accountId, hasName, nextName, hasExtraNotes, nextNotes],
            );
            if (!updateRes.rows[0]) return null;
            return loadCompanyDetail(tx, accountId, companyId);
          }),
        );
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        if (!session.result) {
          sendJson(response, 404, { error: "Company not found." });
          return;
        }
        sendJson(response, 200, session.result);
        return;
      }

      sendJson(response, 405, { error: "Use GET or PATCH" }, { Allow: "GET, PATCH" });
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      sendJson(response, 409, { error: "A company with that name already exists. Use Merge to combine duplicates." });
      return;
    }
    logServerError(path, 500, error);
    sendJson(response, 500, { error: "Internal server error" });
  }
}
