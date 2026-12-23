import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Building2, Clock, Download, ExternalLink, Eye, MessageSquarePlus, Trash2 } from "lucide-react";
import {
  deleteApplicationReply,
  deleteSubmittedDocument,
  fetchApplicationDetail,
  fetchApplications,
  logApplicationReply,
  type ApplicationDetail,
  type ApplicationListItem,
  type SubmittedDocumentSummary,
} from "./applications-api.ts";
import { Button } from "./components/ui/Button.tsx";
import { formatPostingTimestamp } from "./postings.ts";

export interface ApplicationsWorkspaceProps {
  selectedApplicationId?: number;
  onSelectApplication: (applicationId?: number) => void;
  onOpenCompany: (companyId: number) => void;
  onSessionExpired: () => void;
}

function toDatetimeLocalValue(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ApplicationsWorkspace({
  selectedApplicationId,
  onSelectApplication,
  onOpenCompany,
  onSessionExpired,
}: ApplicationsWorkspaceProps) {
  const [applications, setApplications] = useState<ApplicationListItem[]>([]);
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [replyContent, setReplyContent] = useState("");
  const [replyReceivedAt, setReplyReceivedAt] = useState(() => toDatetimeLocalValue());
  const [savingReply, setSavingReply] = useState(false);

  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState("");
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<"cv" | "cover_letter" | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setError("");
    const res = await fetchApplications();
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
    } else {
      setApplications(res.applications);
      if (selectedApplicationId === undefined && res.applications.length > 0) {
        onSelectApplication(res.applications[0]!.id);
      }
    }
    setLoadingList(false);
  }, [onSessionExpired, onSelectApplication, selectedApplicationId]);

  const loadDetail = useCallback(
    async (id: number) => {
      setLoadingDetail(true);
      setError("");
      setPreviewPdfUrl(null);
      setConfirmDeleteDoc(null);
      const res = await fetchApplicationDetail(id);
      if (res.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (res.status === "error") {
        setDetail(null);
        setError(res.message);
      } else {
        setDetail(res.application);
      }
      setLoadingDetail(false);
    },
    [onSessionExpired],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedApplicationId !== undefined) {
      void loadDetail(selectedApplicationId);
    } else {
      setDetail(null);
    }
  }, [selectedApplicationId, loadDetail]);

  async function handleLogReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const trimmed = replyContent.trim();
    if (!trimmed) {
      setError("Enter a reply message or summary.");
      return;
    }
    setSavingReply(true);
    setError("");
    setStatus("");
    const receivedAt = replyReceivedAt ? new Date(replyReceivedAt).toISOString() : undefined;
    const res = await logApplicationReply(detail.id, { receivedAt, content: trimmed });
    setSavingReply(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setReplyContent("");
    setReplyReceivedAt(toDatetimeLocalValue());
    setStatus("Reply logged.");
    await loadDetail(detail.id);
    await loadList();
  }

  async function handleDeleteReply(replyId: number) {
    if (!detail) return;
    const res = await deleteApplicationReply(detail.id, replyId);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setStatus("Reply removed.");
    await loadDetail(detail.id);
    await loadList();
  }

  async function handleConfirmDeleteSubmitted(docType: "cv" | "cover_letter") {
    if (!detail) return;
    setDeletingDoc(true);
    setError("");
    const res = await deleteSubmittedDocument(detail.id, docType);
    setDeletingDoc(false);
    setConfirmDeleteDoc(null);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setDetail(res.application);
    setPreviewPdfUrl(null);
    setStatus(`${docType === "cv" ? "Submitted CV" : "Submitted cover letter"} deleted.`);
    await loadList();
  }

  function renderSubmittedDocCard(
    docType: "cv" | "cover_letter",
    label: string,
    summary: SubmittedDocumentSummary | null,
    deletedAt: string | null,
    photoUpdated?: boolean,
  ) {
    return (
      <div className="rounded-lg border border-border-subtle bg-surface-card p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-ink-primary">{label}</p>
            {summary ? (
              <p className="text-xs text-ink-secondary">
                Version {summary.versionNumber} · {summary.language.toUpperCase()} · saved{" "}
                {formatPostingTimestamp(summary.createdAt)}
              </p>
            ) : deletedAt ? (
              <p className="text-xs text-warning-ink">
                Document was deleted ({formatPostingTimestamp(deletedAt)}).
              </p>
            ) : (
              <p className="text-xs text-ink-muted">No {label.toLowerCase()} linked.</p>
            )}
            {photoUpdated && (
              <p className="mt-1 inline-block rounded bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
                Photo updated after submission
              </p>
            )}
          </div>
          {summary && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setPreviewPdfUrl(summary.pdfUrl);
                  setPreviewLabel(`${label} (v${summary.versionNumber})`);
                }}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Preview PDF
              </Button>
              <a
                href={`${summary.pdfUrl}?download=1`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download PDF
              </a>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDeleteDoc(docType)}
                aria-label={`Delete submitted ${label}`}
              >
                <Trash2 className="h-3.5 w-3.5 text-danger-ink" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
        {summary && (
          <p className="mt-2 text-xs text-ink-muted">
            Contact snapshot: {summary.contactSnapshot.fullName}
            {summary.contactSnapshot.email ? ` · ${summary.contactSnapshot.email}` : ""}
            {summary.contactSnapshot.location ? ` · ${summary.contactSnapshot.location}` : ""}
          </p>
        )}
        {confirmDeleteDoc === docType && detail && (
          <div className="mt-3 rounded-lg border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink">
            <p className="font-medium">
              Delete this submitted {label.toLowerCase()} used for{" "}
              <strong>{detail.positionTitle}</strong> at <strong>{detail.companyName}</strong>?
            </p>
            <p className="mt-1">
              The application record will remain and show that this document was deleted.
            </p>
            <div className="mt-2 flex gap-2">
              <Button
                variant="danger"
                size="sm"
                disabled={deletingDoc}
                onClick={() => void handleConfirmDeleteSubmitted(docType)}
              >
                {deletingDoc ? "Deleting…" : "Confirm delete"}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirmDeleteDoc(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink-primary">Applications</h1>
          <p className="text-sm text-ink-secondary">
            Submitted roles, immutable CV and cover-letter snapshots, and reply timelines.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger-ink">
          {error}
        </div>
      )}
      {status && (
        <div role="status" className="rounded-lg border border-border-subtle bg-surface-subtle px-3.5 py-2 text-sm text-ink-secondary">
          {status}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="rounded-xl border border-border-subtle bg-surface-card p-0 shadow-xs">
          <div className="border-b border-border-subtle px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Applied ({applications.length})
            </p>
          </div>
          {loadingList ? (
            <p className="p-4 text-sm text-ink-secondary">Loading applications…</p>
          ) : applications.length === 0 ? (
            <p className="p-4 text-sm text-ink-secondary">
              No applications recorded yet. Open a saved posting and click <strong>Mark as applied</strong>.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {applications.map((app) => {
                const active = selectedApplicationId === app.id;
                return (
                  <li key={app.id}>
                    <button
                      type="button"
                      onClick={() => onSelectApplication(app.id)}
                      className={[
                        "w-full px-4 py-3 text-left transition-colors",
                        active ? "bg-accent-soft" : "hover:bg-surface-subtle",
                      ].join(" ")}
                    >
                      <p className="truncate text-sm font-semibold text-ink-primary">{app.positionTitle}</p>
                      <p className="truncate text-xs text-ink-secondary">{app.companyName}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                        <span>{formatPostingTimestamp(app.appliedAt)}</span>
                        <span>· {app.repliesCount} {app.repliesCount === 1 ? "reply" : "replies"}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-4">
          {loadingDetail ? (
            <div className="rounded-xl border border-border-subtle bg-surface-card p-6 shadow-xs">
              <p className="text-sm text-ink-secondary">Loading application details…</p>
            </div>
          ) : !detail ? (
            <div className="rounded-xl border border-border-subtle bg-surface-card p-6 shadow-xs">
              <p className="text-sm text-ink-secondary">Select an application to inspect its snapshot and replies.</p>
            </div>
          ) : (
            <>
              <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-ink-primary">{detail.positionTitle}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-secondary">
                      <Building2 className="h-4 w-4" aria-hidden="true" />
                      {detail.companyId ? (
                        <button
                          type="button"
                          onClick={() => onOpenCompany(detail.companyId!)}
                          className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline"
                        >
                          {detail.companyName}
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : (
                        <span>{detail.companyName}</span>
                      )}
                      <span>·</span>
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Applied {formatPostingTimestamp(detail.appliedAt)}</span>
                    </div>
                  </div>
                </div>

                {detail.postingSummary && (
                  <div className="rounded-lg bg-surface-subtle p-3 text-sm text-ink-secondary">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      Saved posting summary
                    </p>
                    <p>{detail.postingSummary}</p>
                  </div>
                )}

                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Submitted document versions
                  </p>
                  {renderSubmittedDocCard(
                    "cv",
                    "CV",
                    detail.submittedCv,
                    detail.cvDeletedAt,
                    detail.cvPhotoUpdatedAfterSubmission,
                  )}
                  {renderSubmittedDocCard(
                    "cover_letter",
                    "Cover letter",
                    detail.submittedCoverLetter,
                    detail.coverLetterDeletedAt,
                  )}
                </div>

                {previewPdfUrl && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-ink-primary">{previewLabel}</p>
                      <Button variant="ghost" size="sm" onClick={() => setPreviewPdfUrl(null)}>
                        Close preview
                      </Button>
                    </div>
                    <iframe
                      title={previewLabel}
                      src={previewPdfUrl}
                      className="h-[520px] w-full rounded-lg border border-border-subtle bg-white"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <h3 className="text-sm font-semibold text-ink-primary">Reply timeline</h3>
                {detail.replies.length === 0 ? (
                  <p className="text-sm text-ink-secondary">No replies logged yet.</p>
                ) : (
                  <ol className="space-y-3 border-l-2 border-border-subtle pl-4">
                    {detail.replies.map((reply) => (
                      <li key={reply.id} className="relative rounded-lg border border-border-subtle bg-surface-subtle p-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-medium text-ink-muted">
                            {formatPostingTimestamp(reply.receivedAt)}
                          </p>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Delete reply"
                            onClick={() => void handleDeleteReply(reply.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-ink-muted hover:text-danger-ink" aria-hidden="true" />
                          </Button>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">{reply.content}</p>
                      </li>
                    ))}
                  </ol>
                )}

                <form onSubmit={(e) => void handleLogReply(e)} className="space-y-3 border-t border-border-subtle pt-4">
                  <p className="flex items-center gap-1.5 text-sm font-medium text-ink-primary">
                    <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                    Log reply
                  </p>
                  <div>
                    <label htmlFor="reply-received-at" className="block text-xs font-medium text-ink-secondary">
                      Received date &amp; time
                    </label>
                    <input
                      id="reply-received-at"
                      type="datetime-local"
                      value={replyReceivedAt}
                      onChange={(e) => setReplyReceivedAt(e.target.value)}
                      className="mt-1 w-full max-w-xs rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
                    />
                  </div>
                  <div>
                    <label htmlFor="reply-content" className="block text-xs font-medium text-ink-secondary">
                      Message or summary
                    </label>
                    <textarea
                      id="reply-content"
                      rows={3}
                      value={replyContent}
                      onChange={(e) => setReplyContent(e.target.value)}
                      placeholder="Paste the employer's message or summarize the update…"
                      className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-2 text-sm text-ink-primary"
                    />
                  </div>
                  <Button type="submit" disabled={savingReply || !replyContent.trim()}>
                    {savingReply ? "Saving…" : "Log reply"}
                  </Button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
