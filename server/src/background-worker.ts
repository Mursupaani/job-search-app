import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  claimAndDispatchById,
  createAiRequest,
  getAiRequestState,
  type GatewayDeps,
} from "./ai-gateway.ts";
import {
  buildCvExtractPrompt,
  buildPostingAssessmentPrompt,
  CV_EXTRACT_RESPONSE_SCHEMA,
  CV_EXTRACT_SYSTEM_INSTRUCTION,
  POSTING_ASSESSMENT_RESPONSE_SCHEMA,
  POSTING_ASSESSMENT_SYSTEM_INSTRUCTION,
} from "./assessment-schemas.ts";
import {
  buildConsistencyCheckPrompt,
  buildCoverLetterDraftPrompt,
  buildCvDraftPrompt,
  CONSISTENCY_CHECK_RESPONSE_SCHEMA,
  CONSISTENCY_CHECK_SYSTEM_INSTRUCTION,
  COVER_LETTER_DRAFT_RESPONSE_SCHEMA,
  COVER_LETTER_DRAFT_SYSTEM_INSTRUCTION,
  CV_DRAFT_RESPONSE_SCHEMA,
  CV_DRAFT_SYSTEM_INSTRUCTION,
  isDocumentLanguage,
  isWritingStyle,
  type WritingStyle,
} from "./drafting-schemas.ts";
import { applyCompanySummaryAiResponse, type CompanySummarySource } from "./companies.ts";
import {
  buildCompanySummaryPrompt,
  COMPANY_SUMMARY_RESPONSE_SCHEMA,
  COMPANY_SUMMARY_SYSTEM_INSTRUCTION,
} from "./company-summary-schema.ts";
import {
  applyConsistencyCheckAiResponse,
  applyCoverLetterDraftAiResponse,
  applyCvDraftAiResponse,
  enqueueDraftingJob,
  extractDocumentWordingText,
  listDocumentsForPosting,
  loadDocumentById,
} from "./documents.ts";
import { getPool, withTransaction, type QueryExecutor } from "./db.ts";
import { logServerError } from "./http-response.ts";
import {
  applyCvExtractAiResponse,
  applyPostingAssessmentAiResponse,
  loadPreferencesForScoring,
} from "./posting-assessments.ts";

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_LEASE_MS = 90_000;
const REQUEUE_DELAY_SECONDS = 30;
const MAX_ASSESSMENT_OUTPUT_TOKENS = 16_384;
const MAX_CV_EXTRACT_OUTPUT_TOKENS = 16_384;
const MAX_DRAFTING_OUTPUT_TOKENS = 16_384;

type BackgroundJobType =
  | "posting_assessment"
  | "cv_extract"
  | "cv_draft"
  | "cover_letter_draft"
  | "consistency_check"
  | "company_summary";

interface ClaimedJobRow {
  id: number;
  owner_id: number;
  job_type: BackgroundJobType;
  posting_id: number | null;
  company_id: number | null;
  uploaded_file_id: number | null;
  status: string;
  ai_request_attempt_id: string | null;
  evidence_fingerprint: Buffer | null;
  input_payload: Record<string, unknown> | null;
  attempts: number;
}

/**
 * Reconciles interrupted background_jobs on startup after recoverStaleDispatchingRequests().
 * Never auto-retries ambiguous/unconfirmed AI calls.
 */
export async function recoverInterruptedBackgroundJobs(pool: Pool): Promise<number> {
  let updated = 0;

  // Sync any active job whose linked ai_request is already unconfirmed.
  const unconfirmedRes = await pool.query(
    `UPDATE background_jobs bj
     SET status = 'unconfirmed',
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         error_message = COALESCE(bj.error_message, 'Could not confirm completion after restart. Choose Retry to run a new attempt.'),
         completed_at = COALESCE(bj.completed_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     FROM ai_requests ar
     WHERE bj.ai_request_attempt_id = ar.attempt_id
       AND ar.status = 'unconfirmed'
       AND bj.status IN ('preparing', 'awaiting_user', 'ready_to_dispatch', 'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching')`,
  );
  updated += unconfirmedRes.rowCount ?? 0;

  // Sync terminal cancelled/failed ai_requests.
  const terminalRes = await pool.query(
    `UPDATE background_jobs bj
     SET status = ar.status,
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         error_message = COALESCE(bj.error_message, ar.error_code),
         completed_at = COALESCE(bj.completed_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     FROM ai_requests ar
     WHERE bj.ai_request_attempt_id = ar.attempt_id
       AND ar.status IN ('failed_terminal', 'cancelled')
       AND bj.status IN ('preparing', 'awaiting_user', 'ready_to_dispatch', 'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching')`,
  );
  updated += terminalRes.rowCount ?? 0;

  // Any dispatching job with no confirmed ai_request status and expired lease is treated as unconfirmed.
  const staleDispatchRes = await pool.query(
    `UPDATE background_jobs
     SET status = 'unconfirmed',
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         error_message = COALESCE(error_message, 'Interrupted while dispatching. Choose Retry to run a new attempt.'),
         completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'dispatching'`,
  );
  updated += staleDispatchRes.rowCount ?? 0;

  // Preparing jobs that crashed before creating an ai_request can safely return to queued.
  const stalePrepRes = await pool.query(
    `UPDATE background_jobs
     SET status = 'queued',
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         run_after = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'preparing' AND ai_request_attempt_id IS NULL`,
  );
  updated += stalePrepRes.rowCount ?? 0;

  return updated;
}

async function resolveModelForAccount(
  db: QueryExecutor,
  ownerId: number,
): Promise<string | null> {
  const prefRes = await db.query<{ assessment_model: string | null }>(
    `SELECT assessment_model FROM account_ai_settings WHERE account_id = $1`,
    [ownerId],
  );
  const chosen = prefRes.rows[0]?.assessment_model;
  if (chosen) {
    return chosen;
  }
  const fallbackRes = await db.query<{ model_id: string }>(
    `SELECT model_id
     FROM model_prices
     WHERE supports_assessment = true
     ORDER BY model_id ASC
     LIMIT 1`,
  );
  return fallbackRes.rows[0]?.model_id ?? null;
}

async function resolveDraftingModelForAccount(
  db: QueryExecutor,
  ownerId: number,
): Promise<string | null> {
  const prefRes = await db.query<{ drafting_model: string | null }>(
    `SELECT drafting_model FROM account_ai_settings WHERE account_id = $1`,
    [ownerId],
  );
  const chosen = prefRes.rows[0]?.drafting_model;
  if (chosen) {
    return chosen;
  }
  const fallbackRes = await db.query<{ model_id: string }>(
    `SELECT model_id
     FROM model_prices
     WHERE supports_drafting = true
     ORDER BY model_id ASC
     LIMIT 1`,
  );
  return fallbackRes.rows[0]?.model_id ?? null;
}

async function markJobFinished(
  pool: Pool,
  jobId: number,
  status: "succeeded" | "failed_retryable" | "failed_terminal" | "unconfirmed" | "cancelled",
  options: {
    errorMessage?: string | null;
    resultSummary?: Record<string, unknown> | null;
  } = {},
): Promise<void> {
  await pool.query(
    `UPDATE background_jobs
     SET status = $2,
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         input_payload = NULL,
         error_message = $3,
         result_summary = COALESCE($4::jsonb, result_summary),
         completed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [
      jobId,
      status,
      options.errorMessage ? options.errorMessage.slice(0, 1000) : null,
      options.resultSummary ? JSON.stringify(options.resultSummary) : null,
    ],
  );
}

async function markJobWaiting(
  pool: Pool,
  jobId: number,
  status: "awaiting_user" | "queued_budget" | "queued_pricing" | "queued_fx",
  options: { errorMessage?: string | null; delaySeconds?: number } = {},
): Promise<void> {
  const delaySeconds = Math.max(0, Math.floor(options.delaySeconds ?? REQUEUE_DELAY_SECONDS));
  await pool.query(
    `UPDATE background_jobs
     SET status = $2,
         worker_claim_id = NULL,
         claimed_at = NULL,
         lease_expires_at = NULL,
         error_message = $3,
         run_after = CURRENT_TIMESTAMP + make_interval(secs => $4),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [
      jobId,
      status,
      options.errorMessage ? options.errorMessage.slice(0, 1000) : null,
      status === "awaiting_user" ? 0 : delaySeconds,
    ],
  );
}

export interface BackgroundWorkerOptions {
  pool?: Pool;
  gatewayDeps?: GatewayDeps;
  pollIntervalMs?: number;
  leaseDurationMs?: number;
}

export class BackgroundWorker {
  private readonly pool: Pool;
  private readonly gatewayDeps: GatewayDeps;
  private readonly pollIntervalMs: number;
  private readonly leaseDurationMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private activePromise: Promise<void> | null = null;
  private stopped = false;
  private wakeRequested = false;

  constructor(options: BackgroundWorkerOptions = {}) {
    this.pool = options.pool ?? getPool();
    this.gatewayDeps = { ...options.gatewayDeps, pool: this.pool };
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_MS;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      this.wake();
    }, this.pollIntervalMs);
    this.timer.unref();
    this.wake();
  }

  wake(): void {
    if (this.stopped) return;
    if (this.activePromise) {
      this.wakeRequested = true;
      return;
    }
    this.activePromise = this.drainLoop().finally(() => {
      this.activePromise = null;
      if (this.wakeRequested && !this.stopped) {
        this.wakeRequested = false;
        this.wake();
      }
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activePromise) {
      await this.activePromise;
    }
  }

  private async drainLoop(): Promise<void> {
    while (!this.stopped) {
      const processed = await this.processNextJob().catch((error) => {
        logServerError("background-worker processNextJob", 500, error);
        return false;
      });
      if (!processed) {
        break;
      }
    }
  }

  /** Claims and processes at most one due job using FOR UPDATE SKIP LOCKED. */
  async processNextJob(): Promise<boolean> {
    const claimId = randomUUID();
    const leaseSeconds = Math.max(10, Math.ceil(this.leaseDurationMs / 1000));

    const claimed = await withTransaction(async (client) => {
      const pick = await client.query<ClaimedJobRow>(
        `SELECT id, owner_id, job_type, posting_id, company_id, uploaded_file_id, status,
                ai_request_attempt_id, evidence_fingerprint, input_payload, attempts
         FROM background_jobs
         WHERE status IN ('queued', 'ready_to_dispatch', 'queued_budget', 'queued_pricing', 'queued_fx')
           AND run_after <= CURRENT_TIMESTAMP
         ORDER BY run_after ASC, created_at ASC, id ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      );
      const row = pick.rows[0];
      if (!row) return null;

      const nextStatus = row.ai_request_attempt_id ? "dispatching" : "preparing";
      await client.query(
        `UPDATE background_jobs
         SET status = $2,
             worker_claim_id = $3,
             claimed_at = CURRENT_TIMESTAMP,
             lease_expires_at = CURRENT_TIMESTAMP + make_interval(secs => $4),
             attempts = attempts + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [row.id, nextStatus, claimId, leaseSeconds],
      );
      return row;
    }, this.pool);

    if (!claimed) {
      return false;
    }

    await this.executeClaimedJob(claimed);
    return true;
  }

  private async executeClaimedJob(job: ClaimedJobRow): Promise<void> {
    // Cancel immediately if the posting was marked applied or passed before execution.
    if (job.job_type === "posting_assessment" && job.posting_id !== null) {
      const appliedRes = await this.pool.query<{ applied_at: Date | null; passed_at: Date | null }>(
        `SELECT applied_at, passed_at FROM job_postings WHERE id = $1 AND owner_id = $2`,
        [job.posting_id, job.owner_id],
      );
      const posting = appliedRes.rows[0];
      if (!posting) {
        await markJobFinished(this.pool, job.id, "cancelled", {
          errorMessage: "Posting was removed.",
        });
        return;
      }
      if (posting.applied_at !== null) {
        await markJobFinished(this.pool, job.id, "cancelled", {
          errorMessage: "Posting was marked applied; score is frozen.",
        });
        return;
      }
      if (posting.passed_at !== null) {
        await markJobFinished(this.pool, job.id, "cancelled", {
          errorMessage: "Posting was passed; assessment cancelled.",
        });
        return;
      }
    }

    let attemptId = job.ai_request_attempt_id;

    if (!attemptId) {
      const isDraftingJob =
        job.job_type === "cv_draft" ||
        job.job_type === "cover_letter_draft" ||
        job.job_type === "consistency_check";
      const modelId = isDraftingJob
        ? await resolveDraftingModelForAccount(this.pool, job.owner_id)
        : await resolveModelForAccount(this.pool, job.owner_id);
      if (!modelId) {
        await markJobFinished(this.pool, job.id, "failed_terminal", {
          errorMessage: isDraftingJob
            ? "No drafting model configured. Configure a model in AI settings."
            : "No assessment model configured. Configure a model in AI settings.",
        });
        return;
      }

      let systemInstruction: string;
      let promptText: string;
      let responseJsonSchema: Record<string, unknown>;
      let includeConfirmedProfile: boolean;
      let maxOutputTokens: number;

      if (job.job_type === "posting_assessment" && job.posting_id !== null) {
        const postingRes = await this.pool.query<{
          original_text: string;
          is_complete_override: boolean;
          company_name: string | null;
          position_title: string | null;
        }>(
          `SELECT original_text, is_complete_override, company_name, position_title
           FROM job_postings
           WHERE id = $1 AND owner_id = $2`,
          [job.posting_id, job.owner_id],
        );
        const posting = postingRes.rows[0];
        if (!posting) {
          await markJobFinished(this.pool, job.id, "cancelled", { errorMessage: "Posting not found." });
          return;
        }
        const prefs = await loadPreferencesForScoring(this.pool, job.owner_id);
        systemInstruction = POSTING_ASSESSMENT_SYSTEM_INSTRUCTION;
        promptText = buildPostingAssessmentPrompt(
          {
            originalText: posting.original_text,
            isCompleteOverride: posting.is_complete_override,
            companyName: posting.company_name,
            positionTitle: posting.position_title,
          },
          prefs,
        );
        responseJsonSchema = POSTING_ASSESSMENT_RESPONSE_SCHEMA;
        includeConfirmedProfile = true;
        maxOutputTokens = MAX_ASSESSMENT_OUTPUT_TOKENS;
      } else if (job.job_type === "cv_draft" && job.posting_id !== null) {
        const postingRes = await this.pool.query<{ original_text: string }>(
          `SELECT original_text FROM job_postings WHERE id = $1 AND owner_id = $2`,
          [job.posting_id, job.owner_id],
        );
        const posting = postingRes.rows[0];
        if (!posting) {
          await markJobFinished(this.pool, job.id, "cancelled", { errorMessage: "Posting not found." });
          return;
        }
        const language = isDocumentLanguage(job.input_payload?.language) ? job.input_payload.language : "en";
        const writingStyle: WritingStyle = isWritingStyle(job.input_payload?.writingStyle)
          ? job.input_payload.writingStyle
          : "direct_and_concise";
        const startingDocumentId =
          typeof job.input_payload?.startingDocumentId === "number"
            ? job.input_payload.startingDocumentId
            : null;
        let startingCvJson: string | null = null;
        if (startingDocumentId) {
          const startDoc = await loadDocumentById(this.pool, job.owner_id, startingDocumentId);
          if (startDoc && startDoc.docType === "cv" && startDoc.currentVersion) {
            startingCvJson = JSON.stringify(startDoc.currentVersion.content);
          }
        }
        systemInstruction = CV_DRAFT_SYSTEM_INSTRUCTION;
        promptText = buildCvDraftPrompt({
          language,
          writingStyle,
          redactedPostingText: posting.original_text,
          redactedProfileText: "(Included below from confirmed career profile.)",
          redactedStartingCvJson: startingCvJson,
        });
        responseJsonSchema = CV_DRAFT_RESPONSE_SCHEMA;
        includeConfirmedProfile = true;
        maxOutputTokens = MAX_DRAFTING_OUTPUT_TOKENS;
      } else if (job.job_type === "cover_letter_draft" && job.posting_id !== null) {
        const postingRes = await this.pool.query<{ original_text: string }>(
          `SELECT original_text FROM job_postings WHERE id = $1 AND owner_id = $2`,
          [job.posting_id, job.owner_id],
        );
        const posting = postingRes.rows[0];
        if (!posting) {
          await markJobFinished(this.pool, job.id, "cancelled", { errorMessage: "Posting not found." });
          return;
        }
        const language = isDocumentLanguage(job.input_payload?.language) ? job.input_payload.language : "en";
        const writingStyle: WritingStyle = isWritingStyle(job.input_payload?.writingStyle)
          ? job.input_payload.writingStyle
          : "direct_and_concise";
        const docs = await listDocumentsForPosting(this.pool, job.owner_id, job.posting_id);
        const cvDoc = docs.find((d) => d.docType === "cv");
        const cvWording = cvDoc?.currentVersion
          ? extractDocumentWordingText("cv", cvDoc.currentVersion.content)
          : null;
        const startingDocumentId =
          typeof job.input_payload?.startingDocumentId === "number"
            ? job.input_payload.startingDocumentId
            : null;
        let startingLetterJson: string | null = null;
        if (startingDocumentId) {
          const startDoc = await loadDocumentById(this.pool, job.owner_id, startingDocumentId);
          if (startDoc && startDoc.docType === "cover_letter" && startDoc.currentVersion) {
            startingLetterJson = extractDocumentWordingText("cover_letter", startDoc.currentVersion.content);
          }
        }
        systemInstruction = COVER_LETTER_DRAFT_SYSTEM_INSTRUCTION;
        promptText = buildCoverLetterDraftPrompt({
          language,
          writingStyle,
          redactedPostingText: posting.original_text,
          redactedProfileText: "(Included below from confirmed career profile.)",
          redactedCvWording: cvWording,
          redactedStartingLetterJson: startingLetterJson,
        });
        responseJsonSchema = COVER_LETTER_DRAFT_RESPONSE_SCHEMA;
        includeConfirmedProfile = true;
        maxOutputTokens = MAX_DRAFTING_OUTPUT_TOKENS;
      } else if (job.job_type === "consistency_check" && job.posting_id !== null) {
        const docs = await listDocumentsForPosting(this.pool, job.owner_id, job.posting_id);
        const cvDoc = docs.find((d) => d.docType === "cv");
        const letterDoc = docs.find((d) => d.docType === "cover_letter");
        if (!cvDoc?.currentVersion && !letterDoc?.currentVersion) {
          await markJobFinished(this.pool, job.id, "cancelled", {
            errorMessage: "No drafts exist to check.",
          });
          return;
        }
        await this.pool.query(
          `UPDATE documents SET consistency_status = 'checking', updated_at = CURRENT_TIMESTAMP
           WHERE owner_id = $1 AND posting_id = $2`,
          [job.owner_id, job.posting_id],
        );
        systemInstruction = CONSISTENCY_CHECK_SYSTEM_INSTRUCTION;
        promptText = buildConsistencyCheckPrompt({
          redactedProfileText: "(Included below from confirmed career profile.)",
          redactedCvWording: cvDoc?.currentVersion
            ? extractDocumentWordingText("cv", cvDoc.currentVersion.content)
            : null,
          redactedCoverLetterWording: letterDoc?.currentVersion
            ? extractDocumentWordingText("cover_letter", letterDoc.currentVersion.content)
            : null,
        });
        responseJsonSchema = CONSISTENCY_CHECK_RESPONSE_SCHEMA;
        includeConfirmedProfile = true;
        maxOutputTokens = MAX_DRAFTING_OUTPUT_TOKENS;
      } else if (job.job_type === "company_summary" && job.company_id !== null) {
        const compRes = await this.pool.query<{ name: string; extra_notes: string | null }>(
          `SELECT name, extra_notes FROM companies WHERE id = $1 AND owner_id = $2`,
          [job.company_id, job.owner_id],
        );
        const company = compRes.rows[0];
        if (!company) {
          await markJobFinished(this.pool, job.id, "cancelled", { errorMessage: "Company not found." });
          return;
        }
        const postingsRes = await this.pool.query<{
          id: number;
          position_title: string | null;
          original_text: string;
        }>(
          `SELECT id, position_title, original_text
           FROM job_postings
           WHERE owner_id = $1 AND company_id = $2
           ORDER BY created_at DESC, id DESC
           LIMIT 5`,
          [job.owner_id, job.company_id],
        );
        const sources: CompanySummarySource[] = [];
        const postingInputs = postingsRes.rows.map((p) => {
          sources.push({
            type: "posting",
            postingId: p.id,
            label: p.position_title ? `${p.position_title} (#${p.id})` : `Posting #${p.id}`,
          });
          return {
            postingId: p.id,
            positionTitle: p.position_title,
            excerpt: p.original_text.slice(0, 2000),
          };
        });
        if (company.extra_notes && company.extra_notes.trim().length > 0) {
          sources.push({ type: "user_notes", label: "User-provided notes" });
        }
        await this.pool.query(
          `UPDATE background_jobs SET input_payload = $2::jsonb WHERE id = $1`,
          [job.id, JSON.stringify({ sources })],
        );
        job.input_payload = { sources };
        systemInstruction = COMPANY_SUMMARY_SYSTEM_INSTRUCTION;
        promptText = buildCompanySummaryPrompt({
          companyName: company.name,
          postings: postingInputs,
          extraNotes: company.extra_notes,
        });
        responseJsonSchema = COMPANY_SUMMARY_RESPONSE_SCHEMA;
        includeConfirmedProfile = false;
        maxOutputTokens = 2048;
      } else {
        const cvText = typeof job.input_payload?.text === "string" ? job.input_payload.text : "";
        if (!cvText.trim()) {
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: "CV text payload is missing.",
          });
          return;
        }
        systemInstruction = CV_EXTRACT_SYSTEM_INSTRUCTION;
        promptText = buildCvExtractPrompt(cvText);
        responseJsonSchema = CV_EXTRACT_RESPONSE_SCHEMA;
        includeConfirmedProfile = false;
        maxOutputTokens = MAX_CV_EXTRACT_OUTPUT_TOKENS;
      }

      const created = await createAiRequest(
        {
          accountId: job.owner_id,
          taskType: job.job_type,
          modelId,
          systemInstruction,
          promptText,
          maxOutputTokens,
          includeConfirmedProfile,
          responseMimeType: "application/json",
          responseJsonSchema,
        },
        this.gatewayDeps,
      );

      if (!created.ok) {
        await markJobFinished(this.pool, job.id, "failed_terminal", {
          errorMessage: created.error,
        });
        return;
      }

      attemptId = created.state.attemptId;
      await this.pool.query(
        `UPDATE background_jobs
         SET ai_request_attempt_id = $2,
             input_payload = CASE WHEN job_type IN ('cv_draft', 'cover_letter_draft', 'consistency_check', 'company_summary') THEN input_payload ELSE NULL END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [job.id, attemptId],
      );

      if (
        created.state.status === "needs_clean_excerpt" ||
        created.state.status === "awaiting_preview" ||
        created.state.status === "awaiting_confirm"
      ) {
        await markJobWaiting(this.pool, job.id, "awaiting_user");
        return;
      }
      if (created.state.status !== "confirmed") {
        await markJobFinished(this.pool, job.id, "failed_terminal", {
          errorMessage: `Unexpected AI request state: ${created.state.status}`,
        });
        return;
      }
    }

    // Check current AI request status before attempting dispatch.
    const currentState = await getAiRequestState(job.owner_id, attemptId, this.gatewayDeps);
    if (!currentState) {
      await markJobFinished(this.pool, job.id, "failed_terminal", {
        errorMessage: "Linked AI request not found.",
      });
      return;
    }

    if (
      currentState.status === "needs_clean_excerpt" ||
      currentState.status === "awaiting_preview" ||
      currentState.status === "awaiting_confirm"
    ) {
      await markJobWaiting(this.pool, job.id, "awaiting_user");
      return;
    }

    if (currentState.status === "unconfirmed") {
      await markJobFinished(this.pool, job.id, "unconfirmed", {
        errorMessage: "Could not confirm completion. Choose Retry to run a new attempt.",
      });
      return;
    }

    if (currentState.status === "cancelled" || currentState.status === "failed_terminal") {
      await markJobFinished(this.pool, job.id, currentState.status, {
        errorMessage: currentState.errorCode ?? currentState.status,
      });
      return;
    }

    await this.pool.query(
      `UPDATE background_jobs SET status = 'dispatching', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [job.id],
    );

    const finalState = await claimAndDispatchById(attemptId, this.gatewayDeps);
    if (!finalState) {
      // Another worker claimed this request or it is no longer eligible.
      return;
    }

    if (finalState.status === "succeeded") {
      const responseText = finalState.responseText ?? "";
      if (job.job_type === "posting_assessment" && job.posting_id !== null) {
        const applied = await withTransaction(
          (client) =>
            applyPostingAssessmentAiResponse(
              client,
              job.owner_id,
              job.posting_id!,
              job.evidence_fingerprint,
              responseText,
            ),
          this.pool,
        );
        if (!applied.ok) {
          const hitLimit =
            finalState.outputTokens !== null &&
            finalState.outputTokens + (finalState.thinkingTokens ?? 0) >= finalState.maxOutputTokens - 64;
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: hitLimit
              ? "AI response hit the output token limit before finishing JSON. Try again or pick a faster model."
              : applied.error,
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: applied.skippedFrozen
            ? { skippedFrozen: true }
            : { outcome: applied.outcome },
        });
      } else if (job.job_type === "cv_draft" && job.posting_id !== null) {
        const language = isDocumentLanguage(job.input_payload?.language) ? job.input_payload.language : "en";
        const writingStyle: WritingStyle = isWritingStyle(job.input_payload?.writingStyle)
          ? job.input_payload.writingStyle
          : "direct_and_concise";
        const startingDocumentId =
          typeof job.input_payload?.startingDocumentId === "number"
            ? job.input_payload.startingDocumentId
            : null;
        const chainCoverLetter = job.input_payload?.chainCoverLetter === true;
        const coverLetterStyle: WritingStyle = isWritingStyle(job.input_payload?.coverLetterWritingStyle)
          ? job.input_payload.coverLetterWritingStyle
          : writingStyle;
        const startingCoverLetterId =
          typeof job.input_payload?.startingCoverLetterId === "number"
            ? job.input_payload.startingCoverLetterId
            : null;
        let result: { documentId: number; versionId: number };
        try {
          result = await withTransaction(
            async (client) => {
              const applied = await applyCvDraftAiResponse(client, {
                ownerId: job.owner_id,
                postingId: job.posting_id!,
                language,
                writingStyle,
                startingDocumentId,
                rawJsonText: responseText,
              });
              if (chainCoverLetter) {
                await enqueueDraftingJob(client, {
                  ownerId: job.owner_id,
                  postingId: job.posting_id!,
                  jobType: "cover_letter_draft",
                  inputPayload: {
                    language,
                    writingStyle: coverLetterStyle,
                    ...(startingCoverLetterId ? { startingDocumentId: startingCoverLetterId } : {}),
                  },
                });
              } else {
                await enqueueDraftingJob(client, {
                  ownerId: job.owner_id,
                  postingId: job.posting_id!,
                  jobType: "consistency_check",
                });
              }
              return applied;
            },
            this.pool,
          );
        } catch (error) {
          const hitLimit =
            finalState.outputTokens !== null &&
            finalState.outputTokens + (finalState.thinkingTokens ?? 0) >= finalState.maxOutputTokens - 64;
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: hitLimit
              ? "AI response hit the output token limit before finishing JSON. Try again or pick a faster model."
              : error instanceof Error ? error.message.slice(0, 500) : "Could not parse AI CV draft response.",
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: { documentId: result.documentId, versionId: result.versionId, chainedCoverLetter: chainCoverLetter },
        });
      } else if (job.job_type === "cover_letter_draft" && job.posting_id !== null) {
        const language = isDocumentLanguage(job.input_payload?.language) ? job.input_payload.language : "en";
        const writingStyle: WritingStyle = isWritingStyle(job.input_payload?.writingStyle)
          ? job.input_payload.writingStyle
          : "direct_and_concise";
        let result: { documentId: number; versionId: number };
        try {
          result = await withTransaction(
            async (client) => {
              const applied = await applyCoverLetterDraftAiResponse(client, {
                ownerId: job.owner_id,
                postingId: job.posting_id!,
                language,
                writingStyle,
                rawJsonText: responseText,
              });
              await enqueueDraftingJob(client, {
                ownerId: job.owner_id,
                postingId: job.posting_id!,
                jobType: "consistency_check",
              });
              return applied;
            },
            this.pool,
          );
        } catch (error) {
          const hitLimit =
            finalState.outputTokens !== null &&
            finalState.outputTokens + (finalState.thinkingTokens ?? 0) >= finalState.maxOutputTokens - 64;
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: hitLimit
              ? "AI response hit the output token limit before finishing JSON. Try again or pick a faster model."
              : error instanceof Error ? error.message.slice(0, 500) : "Could not parse AI cover letter draft response.",
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: { documentId: result.documentId, versionId: result.versionId },
        });
      } else if (job.job_type === "consistency_check" && job.posting_id !== null) {
        let result: { status: string; findingsCount: number };
        try {
          result = await withTransaction(
            (client) =>
              applyConsistencyCheckAiResponse(client, {
                ownerId: job.owner_id,
                postingId: job.posting_id!,
                rawJsonText: responseText,
              }),
            this.pool,
          );
        } catch (error) {
          await this.pool.query(
            `UPDATE documents SET consistency_status = 'failed', updated_at = CURRENT_TIMESTAMP
             WHERE owner_id = $1 AND posting_id = $2`,
            [job.owner_id, job.posting_id],
          );
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: error instanceof Error ? error.message.slice(0, 500) : "Could not parse consistency check response.",
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: { consistencyStatus: result.status, findingsCount: result.findingsCount },
        });
      } else if (job.job_type === "company_summary" && job.company_id !== null) {
        const rawSources = Array.isArray(job.input_payload?.sources)
          ? (job.input_payload.sources as CompanySummarySource[])
          : [];
        const applied = await withTransaction(
          (client) =>
            applyCompanySummaryAiResponse(client, job.owner_id, job.company_id!, responseText, rawSources),
          this.pool,
        );
        if (!applied.ok) {
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: applied.error,
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: { status: applied.status, reason: applied.reason },
        });
      } else {
        const applied = await withTransaction(
          (client) => applyCvExtractAiResponse(client, job.owner_id, responseText),
          this.pool,
        );
        if (!applied.ok) {
          const hitLimit =
            finalState.outputTokens !== null &&
            finalState.outputTokens + (finalState.thinkingTokens ?? 0) >= finalState.maxOutputTokens - 64;
          await markJobFinished(this.pool, job.id, "failed_terminal", {
            errorMessage: hitLimit
              ? "AI response hit the output token limit before finishing JSON. Try again or pick a faster model."
              : applied.error,
          });
          return;
        }
        await markJobFinished(this.pool, job.id, "succeeded", {
          resultSummary: {
            skillsCreated: applied.skillsCreated,
            skillsReused: applied.skillsReused,
            factsCreated: applied.factsCreated,
            linksCreated: applied.linksCreated,
          },
        });
      }
      return;
    }

    if (
      finalState.status === "queued_budget" ||
      finalState.status === "queued_pricing" ||
      finalState.status === "queued_fx"
    ) {
      await markJobWaiting(this.pool, job.id, finalState.status, {
        errorMessage: finalState.blockReason ?? finalState.status,
      });
      return;
    }

    if (finalState.status === "unconfirmed") {
      await markJobFinished(this.pool, job.id, "unconfirmed", {
        errorMessage: "Couldn't confirm completion. Choose Retry to run a new attempt.",
      });
      return;
    }

    if (finalState.status === "failed_retryable") {
      await markJobFinished(this.pool, job.id, "failed_retryable", {
        errorMessage: finalState.errorCode ?? "Retryable provider error.",
      });
      return;
    }

    await markJobFinished(this.pool, job.id, finalState.status === "cancelled" ? "cancelled" : "failed_terminal", {
      errorMessage: finalState.errorCode ?? finalState.blockReason ?? finalState.status,
    });
  }
}

let sharedWorker: BackgroundWorker | null = null;

export function setSharedBackgroundWorker(worker: BackgroundWorker | null): void {
  sharedWorker = worker;
}

export function wakeSharedBackgroundWorker(): void {
  sharedWorker?.wake();
}
