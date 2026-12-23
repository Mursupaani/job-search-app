import { useCallback, useEffect, useState } from "react";
import { Download, FileText, RefreshCw } from "lucide-react";
import type { DocumentLanguage } from "./cover-letter-tiptap.ts";
import {
  changeDocumentLanguage,
  fetchPostingDocuments,
  generatePostingDocuments,
  getDocumentPdfUrl,
  WRITING_STYLE_OPTIONS,
  type DocumentRecord,
  type PostingDraftsResponse,
  type WritingStyle,
} from "./documents-api.ts";
import { CoverLetterEditorPanel } from "./CoverLetterEditorPanel.tsx";
import { CvEditorPanel } from "./CvEditorPanel.tsx";
import { JobApprovalCard } from "./components/JobApprovalCard.tsx";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { inputClassName } from "./components/ui/Field.tsx";
import type { BackgroundJobView, SavedPosting } from "./postings.ts";

interface PostingDraftsPanelProps {
  posting: SavedPosting;
  onSessionExpired: () => void;
}

export function PostingDraftsPanel({ posting, onSessionExpired }: PostingDraftsPanelProps) {
  const [data, setData] = useState<PostingDraftsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<"cv" | "cover_letter">("cv");
  const [proceededReview, setProceededReview] = useState(false);
  const [language, setLanguage] = useState<DocumentLanguage | "">("");
  const [cvStyle, setCvStyle] = useState<WritingStyle>("direct_and_concise");
  const [letterStyle, setLetterStyle] = useState<WritingStyle>("direct_and_concise");
  const [startingCvId, setStartingCvId] = useState<string>("");
  const [startingLetterId, setStartingLetterId] = useState<string>("");
  const [previewKey, setPreviewKey] = useState(0);
  const [previewVersionId, setPreviewVersionId] = useState<number | null>(null);
  const [activeJobDetails, setActiveJobDetails] = useState<Record<number, BackgroundJobView>>({});

  const loadDrafts = useCallback(async () => {
    setLoading(true);
    setError("");
    const res = await fetchPostingDocuments(posting.id);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      setLoading(false);
      return;
    }
    setData(res.data);
    setCvStyle(res.data.templates.cv.writingStyle);
    setLetterStyle(res.data.templates.coverLetter.writingStyle);
    if (res.data.detectedLanguage !== "ambiguous") {
      setLanguage((prev) => prev || (res.data.detectedLanguage as DocumentLanguage));
    }
    setLoading(false);
  }, [posting.id, onSessionExpired]);

  useEffect(() => {
    void loadDrafts();
  }, [loadDrafts]);

  // Poll active jobs while any drafting/consistency job is in flight.
  useEffect(() => {
    const jobs = data?.activeJobs ?? [];
    if (jobs.length === 0) return;
    const timer = window.setInterval(async () => {
      await loadDrafts();
      for (const job of jobs) {
        const res = await fetch(`/api/jobs/${job.id}`, { credentials: "same-origin" });
        if (res.ok) {
          const body = (await res.json()) as { job?: BackgroundJobView };
          if (body.job) {
            setActiveJobDetails((prev) => ({ ...prev, [job.id]: body.job! }));
          }
        }
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [data?.activeJobs, loadDrafts]);

  const cvDoc = data?.documents.find((d) => d.docType === "cv") ?? null;
  const letterDoc = data?.documents.find((d) => d.docType === "cover_letter") ?? null;
  const activeDoc: DocumentRecord | null = activeTab === "cv" ? cvDoc : letterDoc;

  // Auto-render PDF preview on the first version of the active document.
  useEffect(() => {
    if (activeDoc?.currentVersion && activeDoc.currentVersion.versionNumber === 1 && previewVersionId === null) {
      setPreviewVersionId(activeDoc.currentVersion.id);
    }
  }, [activeDoc, previewVersionId]);

  async function handleGenerate(target: "cv" | "cover_letter" | "both") {
    setBusy(true);
    setError("");
    try {
      const res = await generatePostingDocuments(posting.id, {
        target,
        ...(language ? { language } : {}),
        cvWritingStyle: cvStyle,
        coverLetterWritingStyle: letterStyle,
        startingCvDocumentId: startingCvId ? Number(startingCvId) : null,
        startingCoverLetterDocumentId: startingLetterId ? Number(startingLetterId) : null,
        proceedDespiteReview: proceededReview,
      });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") {
        setError(res.message);
        return;
      }
      await loadDrafts();
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeLanguage(nextLang: DocumentLanguage) {
    if (!activeDoc) return;
    setBusy(true);
    setError("");
    try {
      const res = await changeDocumentLanguage(activeDoc.id, nextLang);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") {
        setError(res.message);
        return;
      }
      setLanguage(nextLang);
      await loadDrafts();
    } finally {
      setBusy(false);
    }
  }

  const outcome = posting.assessment?.outcome ?? null;
  const needsReviewGate = outcome === "needs_review" && !proceededReview && !cvDoc && !letterDoc;
  const consistencyFindings = (cvDoc?.consistencyFindings.length ? cvDoc.consistencyFindings : letterDoc?.consistencyFindings) ?? [];
  const consistencyStatus = cvDoc?.consistencyStatus ?? letterDoc?.consistencyStatus ?? "unchecked";

  if (loading && !data) {
    return (
      <section className="rounded-xl border border-border-subtle bg-surface-card p-4 text-xs text-ink-secondary">
        Loading drafts...
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-accent-ink" />
          <h3 className="text-sm font-semibold text-ink-primary">CV &amp; Cover Letter Drafts</h3>
          {activeDoc && (
            <Badge variant="neutral">
              v{activeDoc.currentVersion?.versionNumber ?? 1} · {activeDoc.language.toUpperCase()}
            </Badge>
          )}
        </div>
        {activeDoc && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink-secondary">Language:</span>
            <select
              className="rounded border border-border-subtle bg-surface-card px-2 py-1 text-xs"
              value={activeDoc.language}
              disabled={busy}
              onChange={(e) => void handleChangeLanguage(e.target.value as DocumentLanguage)}
            >
              <option value="en">English (EN)</option>
              <option value="fi">Finnish (FI)</option>
            </select>
          </div>
        )}
      </div>

      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      {/* Active drafting/consistency jobs */}
      {(data?.activeJobs ?? []).map((job) => {
        const detail = activeJobDetails[job.id];
        if (detail && detail.aiRequest) {
          return (
            <JobApprovalCard
              key={job.id}
              job={detail}
              onJobUpdated={(updated: BackgroundJobView) => {
                setActiveJobDetails((prev) => ({ ...prev, [job.id]: updated }));
                void loadDrafts();
              }}
              onSessionExpired={onSessionExpired}
            />
          );
        }
        return (
          <AlertBanner key={job.id} variant="info">
            Running <strong>{job.jobType.replace("_", " ")}</strong> ({job.status})...
          </AlertBanner>
        );
      })}

      {/* Needs review gate */}
      {needsReviewGate ? (
        <div className="space-y-2 rounded-lg border border-warning-border bg-warning-soft p-3 text-xs text-warning-ink">
          <div className="font-semibold">This posting is marked Needs review.</div>
          <p>{posting.assessment?.reviewSummary ?? "Review the uncertainty details above before drafting."}</p>
          <Button type="button" variant="secondary" onClick={() => setProceededReview(true)}>
            Proceed to drafting
          </Button>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border-subtle bg-surface-subtle/40 p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs text-ink-secondary">
              Application language
              <select
                className={`${inputClassName} mt-1 text-xs`}
                value={language}
                onChange={(e) => setLanguage(e.target.value as DocumentLanguage | "")}
              >
                <option value="">
                  {data?.detectedLanguage === "ambiguous"
                    ? "Select language (required)"
                    : `Auto (${(data?.detectedLanguage ?? "en").toUpperCase()})`}
                </option>
                <option value="en">English (EN)</option>
                <option value="fi">Finnish (FI)</option>
              </select>
            </label>
            <label className="text-xs text-ink-secondary">
              CV writing style
              <select
                className={`${inputClassName} mt-1 text-xs`}
                value={cvStyle}
                onChange={(e) => setCvStyle(e.target.value as WritingStyle)}
              >
                {WRITING_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-ink-secondary">
              Cover-letter style
              <select
                className={`${inputClassName} mt-1 text-xs`}
                value={letterStyle}
                onChange={(e) => setLetterStyle(e.target.value as WritingStyle)}
              >
                {WRITING_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </label>
          </div>

          {(data?.startingPoints.length ?? 0) > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-xs text-ink-secondary">
                CV starting point (optional)
                <select
                  className={`${inputClassName} mt-1 text-xs`}
                  value={startingCvId}
                  onChange={(e) => setStartingCvId(e.target.value)}
                >
                  <option value="">Approved career profile</option>
                  {data?.startingPoints
                    .filter((sp) => sp.docType === "cv")
                    .map((sp) => (
                      <option key={sp.documentId} value={String(sp.documentId)}>
                        {sp.label} ({sp.language.toUpperCase()})
                      </option>
                    ))}
                </select>
              </label>
              <label className="text-xs text-ink-secondary">
                Cover-letter starting point (optional)
                <select
                  className={`${inputClassName} mt-1 text-xs`}
                  value={startingLetterId}
                  onChange={(e) => setStartingLetterId(e.target.value)}
                >
                  <option value="">Start fresh</option>
                  {data?.startingPoints
                    .filter((sp) => sp.docType === "cover_letter")
                    .map((sp) => (
                      <option key={sp.documentId} value={String(sp.documentId)}>
                        {sp.label} ({sp.language.toUpperCase()})
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={() => void handleGenerate("cv")}>
              Generate CV
            </Button>
            <Button type="button" disabled={busy} onClick={() => void handleGenerate("cover_letter")}>
              Generate cover letter
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void handleGenerate("both")}>
              Generate both
            </Button>
          </div>
        </div>
      )}

      {/* Consistency check banner */}
      {(cvDoc || letterDoc) && consistencyStatus !== "unchecked" && (
        <div
          className={`rounded-lg border p-3 text-xs ${
            consistencyStatus === "conflicts"
              ? "border-warning-border bg-warning-soft text-warning-ink"
              : consistencyStatus === "clean"
                ? "border-positive-border bg-positive-soft text-positive-ink"
                : "border-border-subtle bg-surface-subtle text-ink-secondary"
          }`}
        >
          <div className="font-semibold">
            Consistency check: {consistencyStatus === "conflicts" ? `${consistencyFindings.length} finding(s) to review` : consistencyStatus}
          </div>
          {consistencyFindings.map((f, idx) => (
            <div key={idx} className="mt-2 rounded border border-current/20 bg-surface-card/70 p-2 text-ink-primary">
              <div className="font-medium">
                [{f.severity}] {f.category}: {f.summary}
              </div>
              {f.cvExcerpt && <div className="mt-1 text-ink-secondary"><strong>CV:</strong> {f.cvExcerpt}</div>}
              {f.coverLetterExcerpt && <div className="text-ink-secondary"><strong>Cover letter:</strong> {f.coverLetterExcerpt}</div>}
              {f.profileEvidence && <div className="text-ink-secondary"><strong>Profile:</strong> {f.profileEvidence}</div>}
            </div>
          ))}
        </div>
      )}

      {/* Document tabs */}
      {(cvDoc || letterDoc) && (
        <>
          <div className="flex border-b border-border-subtle text-xs font-medium">
            <button
              type="button"
              className={`border-b-2 px-3 py-2 ${activeTab === "cv" ? "border-accent text-accent-ink" : "border-transparent text-ink-secondary hover:text-ink-primary"}`}
              onClick={() => {
                setActiveTab("cv");
                setPreviewVersionId(null);
              }}
            >
              CV {cvDoc ? `(v${cvDoc.currentVersion?.versionNumber ?? 1})` : "(not generated)"}
            </button>
            <button
              type="button"
              className={`border-b-2 px-3 py-2 ${activeTab === "cover_letter" ? "border-accent text-accent-ink" : "border-transparent text-ink-secondary hover:text-ink-primary"}`}
              onClick={() => {
                setActiveTab("cover_letter");
                setPreviewVersionId(null);
              }}
            >
              Cover Letter {letterDoc ? `(v${letterDoc.currentVersion?.versionNumber ?? 1})` : "(not generated)"}
            </button>
          </div>

          {activeTab === "cv" && cvDoc && (
            <CvEditorPanel
              key={`${cvDoc.id}-${cvDoc.currentVersionId ?? 0}`}
              document={cvDoc}
              onUpdated={(updated) => {
                setData((prev) =>
                  prev
                    ? { ...prev, documents: prev.documents.map((d) => (d.id === updated.id ? updated : d)) }
                    : prev,
                );
                void loadDrafts();
              }}
              onDeleted={() => void loadDrafts()}
              onTemplateUpdated={() => void loadDrafts()}
              onSessionExpired={onSessionExpired}
            />
          )}

          {activeTab === "cover_letter" && letterDoc && (
            <CoverLetterEditorPanel
              key={`${letterDoc.id}-${letterDoc.currentVersionId ?? 0}`}
              document={letterDoc}
              onUpdated={(updated) => {
                setData((prev) =>
                  prev
                    ? { ...prev, documents: prev.documents.map((d) => (d.id === updated.id ? updated : d)) }
                    : prev,
                );
                void loadDrafts();
              }}
              onDeleted={() => void loadDrafts()}
              onTemplateUpdated={() => void loadDrafts()}
              onSessionExpired={onSessionExpired}
            />
          )}

          {activeDoc?.currentVersion && (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setPreviewVersionId(activeDoc.currentVersion!.id);
                    setPreviewKey((k) => k + 1);
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh preview
                </Button>
                <a
                  href={getDocumentPdfUrl(activeDoc.id, activeDoc.currentVersion.id, true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface-card px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-hover"
                >
                  <Download className="h-3.5 w-3.5" /> Download PDF
                </a>
              </div>
              {previewVersionId !== null && (
                <iframe
                  key={`${previewVersionId}-${previewKey}`}
                  title={`${activeTab === "cv" ? "CV" : "Cover letter"} PDF preview`}
                  src={getDocumentPdfUrl(activeDoc.id, previewVersionId, false)}
                  className="h-[520px] w-full rounded-lg border border-border-subtle bg-white"
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
