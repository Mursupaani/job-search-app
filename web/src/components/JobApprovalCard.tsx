import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  cancelJob,
  confirmJobDispatch,
  editJobPreview,
  fetchJob,
  resolveJobSpans,
  retryJob,
  sendJobPreview,
} from "../api.ts";
import type { BackgroundJobView } from "../postings.ts";
import { AlertBanner } from "./ui/AlertBanner.tsx";
import { Badge } from "./ui/Badge.tsx";
import { Button } from "./ui/Button.tsx";

interface JobApprovalCardProps {
  job: BackgroundJobView;
  onJobUpdated: (job: BackgroundJobView) => void;
  onCompleted?: (job: BackgroundJobView) => void;
  onSessionExpired: () => void;
}

const ACTIVE_POLL_STATUSES = new Set([
  "queued",
  "preparing",
  "ready_to_dispatch",
  "queued_budget",
  "queued_pricing",
  "queued_fx",
  "dispatching",
]);

function formatJobStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "preparing":
      return "Preparing";
    case "awaiting_user":
      return "Action required";
    case "ready_to_dispatch":
      return "Ready to send";
    case "queued_budget":
      return "Waiting for budget";
    case "queued_pricing":
      return "Waiting for pricing";
    case "queued_fx":
      return "Waiting for exchange rate";
    case "dispatching":
      return "Running AI request";
    case "succeeded":
      return "Completed";
    case "unconfirmed":
      return "Couldn't confirm completion";
    case "failed_retryable":
      return "Retryable error";
    case "failed_terminal":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export function JobApprovalCard({
  job,
  onJobUpdated,
  onCompleted,
  onSessionExpired,
}: JobApprovalCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [promptDraft, setPromptDraft] = useState(job.aiRequest?.redactedPreview?.promptText ?? "");
  const [confirmNonce, setConfirmNonce] = useState<string | null>(job.aiRequest?.confirmNonce ?? null);
  const [spanEdits, setSpanEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    setPromptDraft(job.aiRequest?.redactedPreview?.promptText ?? "");
    if (job.aiRequest?.confirmNonce) {
      setConfirmNonce(job.aiRequest.confirmNonce);
    } else if (job.aiRequest?.status !== "awaiting_confirm") {
      setConfirmNonce(null);
    }
  }, [job.id, job.aiRequest?.status, job.aiRequest?.confirmNonce, job.aiRequest?.redactedPreview?.promptText]);

  // Poll lightly while a job is actively progressing on the backend worker.
  useEffect(() => {
    if (!ACTIVE_POLL_STATUSES.has(job.status)) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void fetchJob(job.id).then((res) => {
        if (cancelled) return;
        if (res.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (res.status === "ok") {
          onJobUpdated(res.job);
          if (res.job.status === "succeeded" && onCompleted) {
            onCompleted(res.job);
          }
        }
      });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [job.id, job.status, onCompleted, onJobUpdated, onSessionExpired]);

  async function runAction(fn: () => Promise<{ status: "ok"; job: BackgroundJobView } | { status: "unauthenticated" } | { status: "error"; message: string }>) {
    setBusy(true);
    setError("");
    try {
      const res = await fn();
      if (res.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (res.status === "error") {
        setError(res.message);
        return;
      }
      onJobUpdated(res.job);
      if (res.job.status === "succeeded" && onCompleted) {
        onCompleted(res.job);
      }
      if (res.job.aiRequest?.confirmNonce) {
        setConfirmNonce(res.job.aiRequest.confirmNonce);
      }
    } finally {
      setBusy(false);
    }
  }

  const ai = job.aiRequest;
  const spans = ai?.uncertainSpans ?? [];
  const isPolling = ACTIVE_POLL_STATUSES.has(job.status);
  const canCancel = isPolling || job.status === "awaiting_user";
  const canRetry =
    job.jobType === "posting_assessment" &&
    (job.status === "unconfirmed" ||
      job.status === "failed_retryable" ||
      job.status === "failed_terminal" ||
      job.status === "cancelled");

  const statusBadgeVariant =
    job.status === "succeeded"
      ? "positive"
      : job.status === "awaiting_user" || job.status === "unconfirmed"
        ? "warning"
        : job.status === "failed_terminal" || job.status === "failed_retryable"
          ? "danger"
          : "neutral";

  return (
    <div className="rounded-lg border border-border-default bg-surface-subtle p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isPolling && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-secondary" aria-hidden="true" />}
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
            {job.jobType === "cv_extract" ? "CV extraction" : "Posting assessment"}
          </span>
          <Badge variant={statusBadgeVariant}>{formatJobStatusLabel(job.status)}</Badge>
        </div>
        <div className="flex items-center gap-2">
          {canRetry && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runAction(() => retryJob(job.id))}>
              Try again
            </Button>
          )}
          {canCancel && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void runAction(() => cancelJob(job.id))}>
              {job.jobType === "cv_extract" ? "Cancel extraction" : "Cancel assessment"}
            </Button>
          )}
        </div>
      </div>

      {job.errorMessage && job.status !== "succeeded" && (
        <AlertBanner variant={job.status === "unconfirmed" ? "warning" : "error"}>
          {job.errorMessage}
        </AlertBanner>
      )}
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      {ai?.status === "needs_clean_excerpt" && spans.length > 0 && (
        <div className="space-y-3 rounded-md border border-border-default bg-surface-default p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-secondary">
              Review {spans.length} flagged detail{spans.length === 1 ? "" : "s"} before sending to Gemini:
            </p>
            {spans.length > 1 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void runAction(() =>
                    resolveJobSpans(
                      job.id,
                      spans.map((span) => ({ spanId: span.id, action: "keep_safe" })),
                    ),
                  )
                }
              >
                Keep all as-is
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {spans.map((span) => (
              <div key={span.id} className="rounded border border-border-default p-2.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink-primary">{span.reason}</span>
                  <span className="font-mono text-ink-secondary">{span.text}</span>
                </div>
                <p className="text-ink-muted">{span.snippet}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    className="flex-1 min-w-[140px] rounded border border-border-default bg-surface-default px-2 py-1 text-xs text-ink-primary"
                    value={spanEdits[span.id] ?? span.suggestedReplacement}
                    onChange={(e) => setSpanEdits((cur) => ({ ...cur, [span.id]: e.target.value }))}
                    aria-label={`Replacement for ${span.text}`}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() =>
                        resolveJobSpans(job.id, [
                          {
                            spanId: span.id,
                            action: "edit",
                            replacement: spanEdits[span.id] ?? span.suggestedReplacement,
                          },
                        ]),
                      )
                    }
                  >
                    Use replacement
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() => resolveJobSpans(job.id, [{ spanId: span.id, action: "remove" }]))
                    }
                  >
                    Delete text
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() => resolveJobSpans(job.id, [{ spanId: span.id, action: "keep_safe" }]))
                    }
                  >
                    Keep as-is
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(ai?.status === "awaiting_preview" || ai?.status === "awaiting_confirm") && ai.redactedPreview && (
        <div className="space-y-3 rounded-md border border-border-default bg-surface-default p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <span>
              Redacted preview · Model: <strong className="font-mono text-ink-primary">{ai.redactedPreview.modelId}</strong>
            </span>
            {ai.payloadHashHex && (
              <span className="font-mono text-[11px] text-ink-muted">
                SHA-256: {ai.payloadHashHex.slice(0, 12)}…
              </span>
            )}
          </div>
          {editingPrompt ? (
            <div className="space-y-2">
              <textarea
                rows={8}
                className="w-full rounded border border-border-default bg-surface-default p-2 font-mono text-xs text-ink-primary"
                value={promptDraft}
                onChange={(e) => setPromptDraft(e.target.value)}
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await editJobPreview(job.id, promptDraft);
                      if (res.status === "ok") setEditingPrompt(false);
                      return res;
                    })
                  }
                >
                  Save edited preview
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditingPrompt(false)}>
                  Cancel edit
                </Button>
              </div>
            </div>
          ) : (
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded border border-border-default bg-surface-subtle p-2.5 font-mono text-[11px] text-ink-primary">
              {ai.redactedPreview.promptText}
            </pre>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {ai.status === "awaiting_preview" && !editingPrompt && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void runAction(() => sendJobPreview(job.id))}
                >
                  Send
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEditingPrompt(true)}>
                  Edit text
                </Button>
              </>
            )}
            {ai.status === "awaiting_confirm" && ai.payloadHashHex && confirmNonce && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() =>
                  void runAction(() => confirmJobDispatch(job.id, ai.payloadHashHex!, confirmNonce))
                }
              >
                Confirm
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
