import type { IncomingMessage, ServerResponse } from "node:http";
import { wakeSharedBackgroundWorker } from "./background-worker.ts";
import { withTransaction } from "./db.ts";
import {
  hasWordingChanged,
  normalizeCoverLetterContent,
  normalizeCvContent,
  normalizeDocumentLayout,
} from "./document-diff.ts";
import {
  captureContactSnapshot,
  enqueueDraftingJob,
  insertDocumentVersion,
  listDocumentsForPosting,
  listDocumentVersions,
  listStartingPoints,
  loadDocumentById,
  loadDocumentTemplate,
  upsertDocumentTemplate,
  type DocumentType,
} from "./documents.ts";
import {
  detectPostingLanguage,
  isDocumentLanguage,
  isWritingStyle,
  type WritingStyle,
} from "./drafting-schemas.ts";
import { isJsonContentType, parsePositiveIntId, readJsonBody } from "./http-request.ts";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { isSameOriginRequest, readSessionToken, runWithSession } from "./local-session.ts";
import { renderPdfInSandbox, TypstSandboxClientError } from "./typst-client.ts";
import type { DocumentLanguage } from "./typst-templates.ts";

function isDocType(value: string): value is DocumentType {
  return value === "cv" || value === "cover_letter";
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

/** Routes /api/postings/:postingId/documents*, /api/documents/*, and /api/document-templates*. */
export async function handleDocumentsRequest(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
): Promise<void> {
  applySecurityHeaders(response);
  const parsedUrl = new URL(request.url ?? path, "https://localhost");

  try {
    // GET /api/document-templates
    if (path === "/api/document-templates") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const session = await runWithSession(request, async (db, accountId) => {
        const cv = await loadDocumentTemplate(db, accountId, "cv");
        const coverLetter = await loadDocumentTemplate(db, accountId, "cover_letter");
        return { cv, coverLetter };
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      sendJson(response, 200, { templates: session.result });
      return;
    }

    // PUT /api/document-templates/:docType
    const templateMatch = /^\/api\/document-templates\/([^/]+)$/.exec(path);
    if (templateMatch) {
      const docType = templateMatch[1];
      if (!isDocType(docType)) {
        sendJson(response, 404, { error: "Unknown document template type." });
        return;
      }
      if (request.method !== "PUT") {
        sendJson(response, 405, { error: "Use PUT" }, { Allow: "PUT" });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction((client) =>
          upsertDocumentTemplate(client, accountId, docType, {
            fontFamily: body.fontFamily,
            fontSizePt: body.fontSizePt,
            accentColorHex: body.accentColorHex,
            writingStyle: body.writingStyle,
            layoutOptions: body.layoutOptions,
          }),
        ),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      sendJson(response, 200, { template: session.result });
      return;
    }

    // GET /api/postings/:postingId/documents
    const postingDocsMatch = /^\/api\/postings\/([^/]+)\/documents$/.exec(path);
    if (postingDocsMatch) {
      const postingId = parsePositiveIntId(postingDocsMatch[1]);
      if (postingId === null) {
        sendJson(response, 400, { error: "Invalid posting id." });
        return;
      }
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const session = await runWithSession(request, async (db, accountId) => {
        const postingRes = await db.query<{ original_text: string }>(
          `SELECT original_text FROM job_postings WHERE id = $1 AND owner_id = $2`,
          [postingId, accountId],
        );
        const posting = postingRes.rows[0];
        if (!posting) return null;
        const documents = await listDocumentsForPosting(db, accountId, postingId);
        const jobsRes = await db.query<{
          id: number;
          job_type: string;
          status: string;
          error_message: string | null;
          ai_request_attempt_id: string | null;
        }>(
          `SELECT id, job_type, status, error_message, ai_request_attempt_id
           FROM background_jobs
           WHERE owner_id = $1 AND posting_id = $2
             AND job_type IN ('cv_draft', 'cover_letter_draft', 'consistency_check')
             AND status IN (
               'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
               'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching', 'unconfirmed'
             )
           ORDER BY created_at DESC, id DESC`,
          [accountId, postingId],
        );
        const startingPoints = await listStartingPoints(db, accountId, postingId);
        const cvTemplate = await loadDocumentTemplate(db, accountId, "cv");
        const coverLetterTemplate = await loadDocumentTemplate(db, accountId, "cover_letter");
        return {
          documents,
          detectedLanguage: detectPostingLanguage(posting.original_text),
          activeJobs: jobsRes.rows.map((j) => ({
            id: j.id,
            jobType: j.job_type,
            status: j.status,
            errorMessage: j.error_message,
            aiRequestAttemptId: j.ai_request_attempt_id,
          })),
          startingPoints,
          templates: { cv: cvTemplate, coverLetter: coverLetterTemplate },
        };
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result === null) {
        sendJson(response, 404, { error: "Posting not found." });
        return;
      }
      sendJson(response, 200, session.result);
      return;
    }

    // POST /api/postings/:postingId/documents/generate
    const generateMatch = /^\/api\/postings\/([^/]+)\/documents\/generate$/.exec(path);
    if (generateMatch) {
      const postingId = parsePositiveIntId(generateMatch[1]);
      if (postingId === null) {
        sendJson(response, 400, { error: "Invalid posting id." });
        return;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      const target = body.target;
      if (target !== "cv" && target !== "cover_letter" && target !== "both") {
        sendJson(response, 400, { error: "target must be 'cv', 'cover_letter', or 'both'." });
        return;
      }

      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (db) => {
          const postingRes = await db.query<{ original_text: string; outcome: string | null }>(
            `SELECT jp.original_text, pa.outcome
             FROM job_postings jp
             LEFT JOIN posting_assessments pa ON pa.posting_id = jp.id AND pa.owner_id = jp.owner_id
             WHERE jp.id = $1 AND jp.owner_id = $2`,
            [postingId, accountId],
          );
          const posting = postingRes.rows[0];
          if (!posting) {
            return { status: 404 as const, body: { error: "Posting not found." } };
          }
          if (posting.outcome === "needs_review" && body.proceedDespiteReview !== true) {
            return {
              status: 409 as const,
              body: {
                code: "REVIEW_ACKNOWLEDGEMENT_REQUIRED",
                error: "Review the uncertainty summary and choose Proceed to drafting first.",
              },
            };
          }

          const requestedLang = isDocumentLanguage(body.language) ? body.language : null;
          const detectedLang = detectPostingLanguage(posting.original_text);
          if (!requestedLang && detectedLang === "ambiguous") {
            return {
              status: 409 as const,
              body: {
                code: "LANGUAGE_REQUIRED",
                error: "Choose Finnish or English for these drafts before generating.",
              },
            };
          }
          const language: DocumentLanguage = requestedLang ?? (detectedLang === "fi" ? "fi" : "en");

          const cvTemplate = await loadDocumentTemplate(db, accountId, "cv");
          const letterTemplate = await loadDocumentTemplate(db, accountId, "cover_letter");
          const cvStyle: WritingStyle = isWritingStyle(body.cvWritingStyle)
            ? body.cvWritingStyle
            : isWritingStyle(body.writingStyle)
              ? body.writingStyle
              : cvTemplate.writingStyle;
          const letterStyle: WritingStyle = isWritingStyle(body.coverLetterWritingStyle)
            ? body.coverLetterWritingStyle
            : isWritingStyle(body.writingStyle)
              ? body.writingStyle
              : letterTemplate.writingStyle;

          const startingCvId =
            typeof body.startingCvDocumentId === "number" && Number.isInteger(body.startingCvDocumentId)
              ? body.startingCvDocumentId
              : null;
          const startingLetterId =
            typeof body.startingCoverLetterDocumentId === "number" && Number.isInteger(body.startingCoverLetterDocumentId)
              ? body.startingCoverLetterDocumentId
              : null;

          if (startingCvId !== null) {
            const check = await db.query(
              `SELECT 1 FROM documents WHERE id = $1 AND owner_id = $2 AND doc_type = 'cv'`,
              [startingCvId, accountId],
            );
            if (!check.rows[0]) {
              return { status: 404 as const, body: { error: "Starting CV document not found." } };
            }
          }
          if (startingLetterId !== null) {
            const check = await db.query(
              `SELECT 1 FROM documents WHERE id = $1 AND owner_id = $2 AND doc_type = 'cover_letter'`,
              [startingLetterId, accountId],
            );
            if (!check.rows[0]) {
              return { status: 404 as const, body: { error: "Starting cover letter not found." } };
            }
          }

          const jobIds: number[] = [];
          if (target === "cv" || target === "both") {
            const jobId = await enqueueDraftingJob(db, {
              ownerId: accountId,
              postingId,
              jobType: "cv_draft",
              inputPayload: {
                language,
                writingStyle: cvStyle,
                ...(startingCvId !== null ? { startingDocumentId: startingCvId } : {}),
                ...(target === "both"
                  ? {
                      chainCoverLetter: true,
                      coverLetterWritingStyle: letterStyle,
                      ...(startingLetterId !== null ? { startingCoverLetterId: startingLetterId } : {}),
                    }
                  : {}),
              },
            });
            jobIds.push(jobId);
          } else {
            const jobId = await enqueueDraftingJob(db, {
              ownerId: accountId,
              postingId,
              jobType: "cover_letter_draft",
              inputPayload: {
                language,
                writingStyle: letterStyle,
                ...(startingLetterId !== null ? { startingDocumentId: startingLetterId } : {}),
              },
            });
            jobIds.push(jobId);
          }

          return {
            status: 202 as const,
            body: { queuedJobIds: jobIds, language, target },
          };
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result.status === 202) {
        wakeSharedBackgroundWorker();
      }
      sendJson(response, session.result.status, session.result.body);
      return;
    }

    // GET / POST /api/documents/:id/versions
    const versionsMatch = /^\/api\/documents\/([^/]+)\/versions$/.exec(path);
    if (versionsMatch) {
      const documentId = parsePositiveIntId(versionsMatch[1]);
      if (documentId === null) {
        sendJson(response, 400, { error: "Invalid document id." });
        return;
      }
      if (request.method === "GET") {
        const session = await runWithSession(request, async (db, accountId) => {
          const exists = await db.query<{ id: number }>(
            `SELECT id FROM documents WHERE id = $1 AND owner_id = $2`,
            [documentId, accountId],
          );
          if (!exists.rows[0]) return null;
          return listDocumentVersions(db, accountId, documentId);
        });
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        if (session.result === null) {
          sendJson(response, 404, { error: "Document not found." });
          return;
        }
        sendJson(response, 200, { versions: session.result });
        return;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use GET or POST" }, { Allow: "GET, POST" });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;

      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (db) => {
          const doc = await loadDocumentById(db, accountId, documentId);
          if (!doc || !doc.currentVersion) {
            return { status: 404 as const, body: { error: "Document not found." } };
          }
          const nextContent =
            doc.docType === "cv"
              ? normalizeCvContent(body.content ?? doc.currentVersion.content)
              : normalizeCoverLetterContent(body.content ?? doc.currentVersion.content);
          const nextLayout = normalizeDocumentLayout(
            body.layout ?? doc.currentVersion.layout,
            doc.docType === "cv" ? 10 : 10.5,
          );
          const writingStyle: WritingStyle = isWritingStyle(body.writingStyle)
            ? body.writingStyle
            : doc.writingStyle;
          const { snapshot } = await captureContactSnapshot(db, accountId, doc.docType);
          const wordingChanged = hasWordingChanged(doc.docType, doc.currentVersion.content, nextContent);

          const version = await insertDocumentVersion(db, {
            documentId: doc.id,
            ownerId: accountId,
            docType: doc.docType,
            source: "user_edit",
            language: doc.language,
            writingStyle,
            content: nextContent,
            layout: nextLayout,
            contactSnapshot: snapshot,
            changeSummary: typeof body.changeSummary === "string" ? body.changeSummary : null,
            parentVersionId: doc.currentVersion.id,
          });

          let consistencyJobId: number | null = null;
          await db.query(
            `UPDATE documents
             SET current_version_id = $2,
                 writing_style = $3,
                 consistency_status = CASE WHEN $4 THEN 'unchecked' ELSE consistency_status END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1`,
            [doc.id, version.id, writingStyle, wordingChanged],
          );

          if (wordingChanged) {
            consistencyJobId = await enqueueDraftingJob(db, {
              ownerId: accountId,
              postingId: doc.postingId,
              jobType: "consistency_check",
            });
          }

          const updatedDoc = await loadDocumentById(db, accountId, doc.id);
          return {
            status: 201 as const,
            body: { document: updatedDoc, wordingChanged, consistencyJobId },
          };
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result.status === 201 && session.result.body.consistencyJobId !== null) {
        wakeSharedBackgroundWorker();
      }
      sendJson(response, session.result.status, session.result.body);
      return;
    }

    // POST /api/documents/:id/approve
    const approveMatch = /^\/api\/documents\/([^/]+)\/approve$/.exec(path);
    if (approveMatch) {
      const documentId = parsePositiveIntId(approveMatch[1]);
      if (documentId === null) {
        sendJson(response, 400, { error: "Invalid document id." });
        return;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (db) => {
          const updateRes = await db.query(
            `UPDATE documents
             SET last_reviewed_version_id = current_version_id,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND owner_id = $2 AND current_version_id IS NOT NULL`,
            [documentId, accountId],
          );
          if ((updateRes.rowCount ?? 0) === 0) return null;
          return loadDocumentById(db, accountId, documentId);
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result === null) {
        sendJson(response, 404, { error: "Document not found." });
        return;
      }
      sendJson(response, 200, { document: session.result });
      return;
    }

    // POST /api/documents/:id/change-language
    const langMatch = /^\/api\/documents\/([^/]+)\/change-language$/.exec(path);
    if (langMatch) {
      const documentId = parsePositiveIntId(langMatch[1]);
      if (documentId === null) {
        sendJson(response, 400, { error: "Invalid document id." });
        return;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" }, { Allow: "POST" });
        return;
      }
      const body = await readMutationJson(request, response);
      if (!body) return;
      if (!isDocumentLanguage(body.language)) {
        sendJson(response, 400, { error: "language must be 'en' or 'fi'." });
        return;
      }
      const nextLanguage: DocumentLanguage = body.language;
      const session = await runWithSession(request, async (_db, accountId) =>
        withTransaction(async (db) => {
          const doc = await loadDocumentById(db, accountId, documentId);
          if (!doc) return null;
          const siblingDocs = await listDocumentsForPosting(db, accountId, doc.postingId);
          const hasCv = siblingDocs.some((d) => d.docType === "cv");
          const hasLetter = siblingDocs.some((d) => d.docType === "cover_letter");
          await db.query(
            `UPDATE documents SET language = $3, updated_at = CURRENT_TIMESTAMP
             WHERE owner_id = $1 AND posting_id = $2`,
            [accountId, doc.postingId, nextLanguage],
          );
          const jobIds: number[] = [];
          if (hasCv) {
            const cvDoc = siblingDocs.find((d) => d.docType === "cv")!;
            jobIds.push(
              await enqueueDraftingJob(db, {
                ownerId: accountId,
                postingId: doc.postingId,
                jobType: "cv_draft",
                inputPayload: {
                  language: nextLanguage,
                  writingStyle: cvDoc.writingStyle,
                  ...(hasLetter
                    ? {
                        chainCoverLetter: true,
                        coverLetterWritingStyle: siblingDocs.find((d) => d.docType === "cover_letter")!.writingStyle,
                      }
                    : {}),
                },
              }),
            );
          } else if (hasLetter) {
            const letterDoc = siblingDocs.find((d) => d.docType === "cover_letter")!;
            jobIds.push(
              await enqueueDraftingJob(db, {
                ownerId: accountId,
                postingId: doc.postingId,
                jobType: "cover_letter_draft",
                inputPayload: { language: nextLanguage, writingStyle: letterDoc.writingStyle },
              }),
            );
          }
          return { queuedJobIds: jobIds, language: nextLanguage };
        }),
      );
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      if (session.result === null) {
        sendJson(response, 404, { error: "Document not found." });
        return;
      }
      wakeSharedBackgroundWorker();
      sendJson(response, 202, session.result);
      return;
    }

    // GET /api/documents/:id/versions/:versionId/pdf
    const pdfMatch = /^\/api\/documents\/([^/]+)\/versions\/([^/]+)\/pdf$/.exec(path);
    if (pdfMatch) {
      const documentId = parsePositiveIntId(pdfMatch[1]);
      const versionId = parsePositiveIntId(pdfMatch[2]);
      if (documentId === null || versionId === null) {
        sendJson(response, 400, { error: "Invalid document or version id." });
        return;
      }
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" }, { Allow: "GET" });
        return;
      }
      const session = await runWithSession(request, async (db, accountId) => {
        const res = await db.query<{
          typst_source: string;
          doc_type: DocumentType;
          version_number: number;
        }>(
          `SELECT dv.typst_source, d.doc_type, dv.version_number
           FROM document_versions dv
           JOIN documents d ON d.id = dv.document_id AND d.owner_id = dv.owner_id
           WHERE dv.id = $1 AND dv.document_id = $2 AND dv.owner_id = $3`,
          [versionId, documentId, accountId],
        );
        return res.rows[0] ?? null;
      });
      if (!session.authenticated) {
        sendJson(response, 401, { error: "Sign in first" });
        return;
      }
      const row = session.result;
      if (row === null) {
        sendJson(response, 404, { error: "Document version not found." });
        return;
      }
      try {
        const pdfBytes = await renderPdfInSandbox({ typstSource: row.typst_source });
        const download = parsedUrl.searchParams.get("download") === "1";
        const filename = `${row.doc_type === "cv" ? "cv" : "cover-letter"}-v${row.version_number}.pdf`;
        response.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "Content-Length": String(pdfBytes.length),
        });
        response.end(pdfBytes);
        return;
      } catch (error) {
        if (error instanceof TypstSandboxClientError) {
          sendJson(response, error.status, { code: error.code, error: error.message });
          return;
        }
        throw error;
      }
    }

    // DELETE /api/documents/:id
    const docMatch = /^\/api\/documents\/([^/]+)$/.exec(path);
    if (docMatch) {
      const documentId = parsePositiveIntId(docMatch[1]);
      if (documentId === null) {
        sendJson(response, 400, { error: "Invalid document id." });
        return;
      }
      if (request.method === "DELETE") {
        if (!readSessionToken(request)) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        if (!isSameOriginRequest(request)) {
          sendJson(response, 403, { error: "Forbidden" });
          return;
        }
        const session = await runWithSession(request, async (_db, accountId) =>
          withTransaction(async (db) => {
            const existsRes = await db.query<{ id: number }>(
              `SELECT id FROM documents WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
              [documentId, accountId],
            );
            if (!existsRes.rows[0]) return null;

            const submittedRes = await db.query<{ id: number }>(
              `SELECT dv.id
               FROM document_versions dv
               WHERE dv.document_id = $1 AND dv.owner_id = $2
                 AND EXISTS (
                   SELECT 1 FROM applications a
                   WHERE a.owner_id = $2
                     AND (a.submitted_cv_version_id = dv.id OR a.submitted_cover_letter_version_id = dv.id)
                 )`,
              [documentId, accountId],
            );
            const preservedSubmittedVersions = submittedRes.rows.length;
            if (preservedSubmittedVersions === 0) {
              await db.query(
                `DELETE FROM documents WHERE id = $1 AND owner_id = $2`,
                [documentId, accountId],
              );
              return { deleted: true, preservedSubmittedVersions: 0 };
            }

            // Preserve submitted versions and parent document row; clear working-draft pointers and delete only unreferenced versions.
            await db.query(
              `UPDATE documents
               SET current_version_id = NULL,
                   baseline_version_id = NULL,
                   last_reviewed_version_id = NULL,
                   consistency_status = 'unchecked',
                   consistency_findings = '[]'::jsonb,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1 AND owner_id = $2`,
              [documentId, accountId],
            );
            await db.query(
              `DELETE FROM document_versions dv
               WHERE dv.document_id = $1 AND dv.owner_id = $2
                 AND NOT EXISTS (
                   SELECT 1 FROM applications a
                   WHERE a.owner_id = $2
                     AND (a.submitted_cv_version_id = dv.id OR a.submitted_cover_letter_version_id = dv.id)
                 )`,
              [documentId, accountId],
            );
            return { deleted: true, preservedSubmittedVersions };
          }),
        );
        if (!session.authenticated) {
          sendJson(response, 401, { error: "Sign in first" });
          return;
        }
        if (!session.result) {
          sendJson(response, 404, { error: "Document not found." });
          return;
        }
        sendJson(response, 200, session.result);
        return;
      }
      sendJson(response, 405, { error: "Use DELETE" }, { Allow: "DELETE" });
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    if (error instanceof Error && (
      error.message.startsWith("Invalid ") ||
      error.message.startsWith("Unsupported ") ||
      error.message.startsWith("Font size ")
    )) {
      sendJson(response, 400, { error: error.message });
      return;
    }
    logServerError(path, 500, error);
    sendJson(response, 500, { error: "Internal server error" });
  }
}
