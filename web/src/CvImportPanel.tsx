import { useCallback, useEffect, useRef, useState } from "react";
import { FileUp, Loader2, Trash2 } from "lucide-react";
import { fetchJob } from "./api.ts";
import { JobApprovalCard } from "./components/JobApprovalCard.tsx";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Button } from "./components/ui/Button.tsx";
import type { BackgroundJobView } from "./postings.ts";
import {
  deleteCvFile,
  listCvFiles,
  startCvExtract,
  uploadCvFile,
  type UploadedCvFile,
} from "./profile-api.ts";

interface CvImportPanelProps {
  onImportComplete: () => void;
  onSessionExpired: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CvImportPanel({ onImportComplete, onSessionExpired }: CvImportPanelProps) {
  const [files, setFiles] = useState<UploadedCvFile[]>([]);
  const [mode, setMode] = useState<"pdf" | "paste">("pdf");
  const [pasteText, setPasteText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [activeJob, setActiveJob] = useState<BackgroundJobView | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async () => {
    try {
      const res = await listCvFiles();
      if (res.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      setFiles(res.files);
    } catch {
      // Non-fatal: PDF list can stay empty if unavailable.
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  async function handlePdfSelected(file: File | null) {
    if (!file) return;
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const uploadRes = await uploadCvFile(file);
      if (uploadRes.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (uploadRes.status === "rejected") {
        setError(uploadRes.message);
        if (uploadRes.fallback === "paste_cv_text") {
          setMode("paste");
        }
        return;
      }
      setFiles((cur) => [uploadRes.file, ...cur]);
      setNotice(`Uploaded ${uploadRes.file.originalFilename} (${uploadRes.pageCount} page${uploadRes.pageCount === 1 ? "" : "s"}). Queuing extraction…`);
      const extractRes = await startCvExtract({
        text: uploadRes.extractedText,
        uploadedFileId: uploadRes.file.id,
      });
      if (extractRes.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (extractRes.status === "error") {
        setError(extractRes.message);
        return;
      }
      setActiveJob(extractRes.job);
      // Immediately fetch full job state in case worker already paused on preview/spans.
      const polled = await fetchJob(extractRes.job.id);
      if (polled.status === "ok") setActiveJob(polled.job);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handlePasteExtract() {
    if (!pasteText.trim()) {
      setError("Paste your CV text before starting extraction.");
      return;
    }
    setExtracting(true);
    setError("");
    setNotice("");
    try {
      const extractRes = await startCvExtract({ text: pasteText });
      if (extractRes.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (extractRes.status === "error") {
        setError(extractRes.message);
        return;
      }
      setActiveJob(extractRes.job);
      setNotice("CV extraction queued. Proposed facts and skills will be added as unconfirmed for your review.");
      setPasteText("");
    } finally {
      setExtracting(false);
    }
  }

  async function handleDeleteFile(id: number) {
    setError("");
    const res = await deleteCvFile(id);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "deleted") {
      setFiles((cur) => cur.filter((f) => f.id !== id));
    }
  }

  return (
    <div className="rounded-xl border border-border-default bg-surface-default p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink-primary">Import CV</h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Upload a PDF (up to 20 MB) or paste CV text. Original PDFs stay encrypted on the server; extracted facts and skills are saved as unconfirmed until you approve them.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border-default bg-surface-subtle p-0.5 text-xs">
          <button
            type="button"
            className={`rounded-md px-2.5 py-1 font-medium ${mode === "pdf" ? "bg-surface-default text-ink-primary shadow-sm" : "text-ink-secondary"}`}
            onClick={() => setMode("pdf")}
          >
            Upload PDF
          </button>
          <button
            type="button"
            className={`rounded-md px-2.5 py-1 font-medium ${mode === "paste" ? "bg-surface-default text-ink-primary shadow-sm" : "text-ink-secondary"}`}
            onClick={() => setMode("paste")}
          >
            Paste CV text
          </button>
        </div>
      </div>

      {notice && <AlertBanner variant="info">{notice}</AlertBanner>}
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      {mode === "pdf" ? (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            id="cv-pdf-upload-input"
            onChange={(e) => void handlePdfSelected(e.target.files?.[0] ?? null)}
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            )}
            {uploading ? "Uploading & extracting…" : "Choose PDF CV"}
          </Button>
          <span className="text-xs text-ink-muted">Scanned PDFs without text automatically fall back to Paste CV text.</span>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            rows={6}
            className="w-full rounded-lg border border-border-default bg-surface-default p-2.5 text-sm text-ink-primary"
            placeholder="Paste your CV text here…"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <Button size="sm" variant="primary" disabled={extracting || !pasteText.trim()} onClick={() => void handlePasteExtract()}>
            {extracting ? "Queuing…" : "Extract facts & skills"}
          </Button>
        </div>
      )}

      {activeJob && (
        <JobApprovalCard
          job={activeJob}
          onJobUpdated={setActiveJob}
          onCompleted={() => {
            setNotice("Extraction complete. Review the unconfirmed CV extract items under Career facts and Skills.");
            onImportComplete();
          }}
          onSessionExpired={onSessionExpired}
        />
      )}

      {files.length > 0 && (
        <div className="border-t border-border-default pt-3 space-y-2">
          <p className="text-xs font-medium text-ink-secondary">Retained CV PDFs</p>
          <ul className="space-y-1.5">
            {files.map((file) => (
              <li
                key={file.id}
                className="flex items-center justify-between gap-2 rounded-md border border-border-default bg-surface-subtle px-3 py-1.5 text-xs"
              >
                <span className="truncate font-medium text-ink-primary">{file.originalFilename}</span>
                <div className="flex items-center gap-3 shrink-0 text-ink-secondary">
                  <span className="tabular-nums">{formatBytes(file.byteSize)}</span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-ink-secondary hover:text-status-danger-text"
                    onClick={() => void handleDeleteFile(file.id)}
                    aria-label={`Delete ${file.originalFilename}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
