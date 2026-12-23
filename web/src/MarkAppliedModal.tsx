import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { markPostingAppliedWithSnapshot } from "./applications-api.ts";
import {
  fetchPostingDocuments,
  listDocumentVersions,
  type DocumentVersionSummaryItem,
} from "./documents-api.ts";
import { Button } from "./components/ui/Button.tsx";
import type { SavedPosting } from "./postings.ts";

export interface MarkAppliedModalProps {
  posting: SavedPosting;
  onClose: () => void;
  onApplied: (applicationId: number | null) => void;
  onSessionExpired: () => void;
}

function toDatetimeLocalValue(): string {
  const date = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function MarkAppliedModal({
  posting,
  onClose,
  onApplied,
  onSessionExpired,
}: MarkAppliedModalProps) {
  const [appliedAt, setAppliedAt] = useState(toDatetimeLocalValue);
  const [companyName, setCompanyName] = useState(posting.companyName ?? "");
  const [positionTitle, setPositionTitle] = useState(posting.positionTitle ?? "");
  const [summary, setSummary] = useState(posting.summary ?? "");

  const [cvVersions, setCvVersions] = useState<DocumentVersionSummaryItem[]>([]);
  const [clVersions, setClVersions] = useState<DocumentVersionSummaryItem[]>([]);
  const [cvVersionId, setCvVersionId] = useState("");
  const [clVersionId, setClVersionId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const docsRes = await fetchPostingDocuments(posting.id);
      if (cancelled) return;
      if (docsRes.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (docsRes.status === "ok") {
        const cvDoc = docsRes.data.documents.find((d) => d.docType === "cv");
        const clDoc = docsRes.data.documents.find((d) => d.docType === "cover_letter");
        if (cvDoc) {
          const vRes = await listDocumentVersions(cvDoc.id);
          if (!cancelled && vRes.status === "ok") {
            setCvVersions(vRes.versions);
            if (vRes.versions.length > 0) setCvVersionId(String(vRes.versions[0]!.id));
          }
        }
        if (clDoc) {
          const vRes = await listDocumentVersions(clDoc.id);
          if (!cancelled && vRes.status === "ok") {
            setClVersions(vRes.versions);
            if (vRes.versions.length > 0) setClVersionId(String(vRes.versions[0]!.id));
          }
        }
      }
      if (!cancelled) setLoading(false);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [posting.id, onSessionExpired]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const res = await markPostingAppliedWithSnapshot(posting.id, {
      appliedAt: appliedAt ? new Date(appliedAt).toISOString() : undefined,
      companyName: companyName.trim() || null,
      positionTitle: positionTitle.trim() || null,
      summary: summary.trim() || null,
      cvVersionId: cvVersionId ? Number(cvVersionId) : null,
      coverLetterVersionId: clVersionId ? Number(clVersionId) : null,
    });
    setSubmitting(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    onApplied(res.applicationId);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop p-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mark-applied-title"
        className="w-full max-w-lg rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xl"
      >
        <h2 id="mark-applied-title" className="text-lg font-semibold text-ink-primary">
          Mark as applied
        </h2>
        <p className="mt-1 text-xs text-ink-secondary">
          Saves an immutable snapshot of this posting and links the exact document versions you submitted.
        </p>

        {error && (
          <div role="alert" className="mt-3 rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger-ink">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          <div>
            <label htmlFor="applied-at-input" className="block text-xs font-medium text-ink-secondary">
              Submission date &amp; time
            </label>
            <input
              id="applied-at-input"
              type="datetime-local"
              value={appliedAt}
              onChange={(e) => setAppliedAt(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="applied-company" className="block text-xs font-medium text-ink-secondary">
                Company name
              </label>
              <input
                id="applied-company"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
              />
            </div>
            <div>
              <label htmlFor="applied-role" className="block text-xs font-medium text-ink-secondary">
                Position title
              </label>
              <input
                id="applied-role"
                type="text"
                value={positionTitle}
                onChange={(e) => setPositionTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
              />
            </div>
          </div>

          <div>
            <label htmlFor="applied-summary" className="block text-xs font-medium text-ink-secondary">
              Posting summary snapshot
            </label>
            <textarea
              id="applied-summary"
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
            />
          </div>

          {loading ? (
            <p className="text-xs text-ink-muted">Loading document versions…</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="applied-cv-version" className="block text-xs font-medium text-ink-secondary">
                  CV version
                </label>
                <select
                  id="applied-cv-version"
                  value={cvVersionId}
                  onChange={(e) => setCvVersionId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-2.5 py-1.5 text-sm text-ink-primary"
                >
                  <option value="">None</option>
                  {cvVersions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} ({v.language.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="applied-cl-version" className="block text-xs font-medium text-ink-secondary">
                  Cover letter version
                </label>
                <select
                  id="applied-cl-version"
                  value={clVersionId}
                  onChange={(e) => setClVersionId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-2.5 py-1.5 text-sm text-ink-primary"
                >
                  <option value="">None</option>
                  {clVersions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} ({v.language.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Saving…" : "Save as applied"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
