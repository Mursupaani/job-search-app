import type { IncomingMessage, ServerResponse } from "node:http";
import { listApplicationsForOwner, loadApplicationById } from "./applications.ts";
import { withTransaction } from "./db.ts";
import { isJsonContentType, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";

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

/** Routes /api/applications and /api/applications/* endpoints. */
export async function handleApplicationsRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);

  try {
    // GET /api/applications
    if (path === "/api/applications") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const session = await runWithSession(request, async (db, accountId) => ({
        applications: await listApplicationsForOwner(db, accountId),
      }));
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      sendJson(response, 200, session.result);
      return;
    }

    // DELETE /api/applications/:id/submitted-documents/:docType
    const delDocMatch = /^\/api\/applications\/([^/]+)\/submitted-documents\/([^/]+)$/.exec(path);
    if (delDocMatch) {
      if (request.method !== "DELETE") {
        sendJson(response, 405, { error: "Use DELETE" }, { Allow: "DELETE" });
        return;
      }
      const applicationId = parsePositiveIntId(delDocMatch[1]);
      const docType = delDocMatch[2];
      if (applicationId === null || (docType !== "cv" && docType !== "cover_letter")) {
        sendJson(response, 400, { error: "Invalid application id or document type." });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;

      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (tx) => {
          const appRes = await tx.query<{
            id: number;
            company_name: string;
            position_title: string;
            submitted_cv_version_id: number | null;
            submitted_cover_letter_version_id: number | null;
          }>(
            `SELECT id, company_name, position_title, submitted_cv_version_id, submitted_cover_letter_version_id
             FROM applications
             WHERE id = $1 AND owner_id = $2
             FOR UPDATE`,
            [applicationId, accountId],
          );
          const app = appRes.rows[0];
          if (!app) return { kind: "not_found" as const };

          const versionId =
            docType === "cv" ? app.submitted_cv_version_id : app.submitted_cover_letter_version_id;
          if (versionId === null) return { kind: "already_missing" as const };

          if (body.confirm !== true) {
            return {
              kind: "confirm_required" as const,
              applicationId: app.id,
              companyName: app.company_name,
              positionTitle: app.position_title,
            };
          }

          if (docType === "cv") {
            await tx.query(
              `UPDATE applications
               SET submitted_cv_version_id = NULL,
                   cv_deleted_at = CURRENT_TIMESTAMP,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1 AND owner_id = $2`,
              [applicationId, accountId],
            );
          } else {
            await tx.query(
              `UPDATE applications
               SET submitted_cover_letter_version_id = NULL,
                   cover_letter_deleted_at = CURRENT_TIMESTAMP,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1 AND owner_id = $2`,
              [applicationId, accountId],
            );
          }

          // Check if the version is still referenced by another application or working draft pointer.
          const stillUsed = await tx.query<{ used: boolean }>(
            `SELECT (
                EXISTS (
                  SELECT 1 FROM applications
                  WHERE owner_id = $2
                    AND (submitted_cv_version_id = $1 OR submitted_cover_letter_version_id = $1)
                )
                OR EXISTS (
                  SELECT 1 FROM documents
                  WHERE owner_id = $2
                    AND (current_version_id = $1 OR baseline_version_id = $1 OR last_reviewed_version_id = $1)
                )
             ) AS used`,
            [versionId, accountId],
          );
          if (!stillUsed.rows[0]?.used) {
            const verRes = await tx.query<{ document_id: number }>(
              `DELETE FROM document_versions WHERE id = $1 AND owner_id = $2 RETURNING document_id`,
              [versionId, accountId],
            );
            const docId = verRes.rows[0]?.document_id;
            if (docId !== undefined) {
              const remRes = await tx.query<{ cnt: string }>(
                `SELECT count(*) AS cnt FROM document_versions WHERE document_id = $1 AND owner_id = $2`,
                [docId, accountId],
              );
              if (Number(remRes.rows[0]?.cnt ?? 0) === 0) {
                await tx.query(`DELETE FROM documents WHERE id = $1 AND owner_id = $2`, [docId, accountId]);
              }
            }
          }

          const updated = await loadApplicationById(tx, accountId, applicationId);
          return { kind: "ok" as const, application: updated };
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result.kind === "not_found") {
        sendJson(response, 404, { error: "Application not found." });
        return;
      }
      if (session.result.kind === "already_missing") {
        sendJson(response, 404, { error: "No submitted document is linked for that type." });
        return;
      }
      if (session.result.kind === "confirm_required") {
        sendJson(response, 409, {
          error: `This document is linked to your application for ${session.result.positionTitle} at ${session.result.companyName}. Pass confirm: true to delete it.`,
          applicationId: session.result.applicationId,
          companyName: session.result.companyName,
          positionTitle: session.result.positionTitle,
        });
        return;
      }
      sendJson(response, 200, { application: session.result.application });
      return;
    }

    // DELETE /api/applications/:id/replies/:replyId
    const delReplyMatch = /^\/api\/applications\/([^/]+)\/replies\/([^/]+)$/.exec(path);
    if (delReplyMatch) {
      if (request.method !== "DELETE") {
        sendJson(response, 405, { error: "Use DELETE" }, { Allow: "DELETE" });
        return;
      }
      if (!readSessionToken(request)) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!isSameOriginRequest(request)) {
        sendJson(response, 403, { error: "Forbidden" });
        return;
      }
      const applicationId = parsePositiveIntId(delReplyMatch[1]);
      const replyId = parsePositiveIntId(delReplyMatch[2]);
      if (applicationId === null || replyId === null) {
        sendJson(response, 400, { error: "Invalid application or reply id." });
        return;
      }
      const session = await runWithSession(request, async (db, accountId) => {
        const res = await db.query(
          `DELETE FROM application_replies
           WHERE id = $1 AND application_id = $2 AND owner_id = $3`,
          [replyId, applicationId, accountId],
        );
        return (res.rowCount ?? 0) > 0;
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!session.result) {
        sendJson(response, 404, { error: "Reply not found." });
        return;
      }
      sendJson(response, 200, { deleted: true });
      return;
    }

    // POST /api/applications/:id/replies
    const repliesMatch = /^\/api\/applications\/([^/]+)\/replies$/.exec(path);
    if (repliesMatch) {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const applicationId = parsePositiveIntId(repliesMatch[1]);
      if (applicationId === null) {
        sendJson(response, 400, { error: "Invalid application id." });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      const rawContent = typeof body.content === "string" ? body.content.trim() : "";
      if (!rawContent || rawContent.length > 16_000 || rawContent.includes("\u0000")) {
        sendJson(response, 400, { error: "Provide reply content (1–16000 characters)." });
        return;
      }
      let receivedAtIso: string | null = null;
      if (body.receivedAt !== undefined && body.receivedAt !== null && body.receivedAt !== "") {
        if (typeof body.receivedAt !== "string") {
          sendJson(response, 400, { error: "receivedAt must be an ISO date/time string." });
          return;
        }
        const parsedDate = new Date(body.receivedAt);
        if (Number.isNaN(parsedDate.getTime())) {
          sendJson(response, 400, { error: "Invalid receivedAt timestamp." });
          return;
        }
        receivedAtIso = parsedDate.toISOString();
      }

      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (tx) => {
          const check = await tx.query<{ id: number }>(
            `SELECT id FROM applications WHERE id = $1 AND owner_id = $2`,
            [applicationId, accountId],
          );
          if (!check.rows[0]) return null;
          const ins = await tx.query<{
            id: number;
            application_id: number;
            received_at: Date;
            content: string;
            created_at: Date;
          }>(
            `INSERT INTO application_replies (application_id, owner_id, received_at, content)
             VALUES ($1, $2, COALESCE($3::timestamptz, CURRENT_TIMESTAMP), $4)
             RETURNING id, application_id, received_at, content, created_at`,
            [applicationId, accountId, receivedAtIso, rawContent],
          );
          await tx.query(
            `UPDATE applications SET updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND owner_id = $2`,
            [applicationId, accountId],
          );
          const r = ins.rows[0]!;
          return {
            id: r.id,
            applicationId: r.application_id,
            receivedAt: r.received_at.toISOString(),
            content: r.content,
            createdAt: r.created_at.toISOString(),
          };
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!session.result) {
        sendJson(response, 404, { error: "Application not found." });
        return;
      }
      sendJson(response, 201, { reply: session.result });
      return;
    }

    // GET /api/applications/:id
    const idMatch = /^\/api\/applications\/([^/]+)$/.exec(path);
    if (idMatch) {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const applicationId = parsePositiveIntId(idMatch[1]);
      if (applicationId === null) {
        sendJson(response, 400, { error: "Invalid application id." });
        return;
      }
      const session = await runWithSession(request, (db, accountId) =>
        loadApplicationById(db, accountId, applicationId),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (!session.result) {
        sendJson(response, 404, { error: "Application not found." });
        return;
      }
      sendJson(response, 200, { application: session.result });
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    logServerError(path, 500, error);
    sendJson(response, 500, { error: "Internal server error" });
  }
}
