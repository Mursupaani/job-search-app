import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createPosting, getPosting, listPostings } from "./api.ts";
import {
  formatPostingPreview,
  formatPostingTimestamp,
  parseSafeSourceUrl,
  validatePostingDraft,
  type PostingFieldErrors,
  type SavedPosting,
} from "./postings.ts";

interface PostingsWorkspaceProps {
  busy: boolean;
  onSessionExpired: () => void;
}

export function PostingsWorkspace({
  busy,
  onSessionExpired,
}: PostingsWorkspaceProps) {
  const [originalText, setOriginalText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<PostingFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [saveError, setSaveError] = useState(false);

  const [postings, setPostings] = useState<SavedPosting[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");

  const [selectedPostingId, setSelectedPostingId] = useState<number | null>(null);
  const [reopenedPosting, setReopenedPosting] = useState<SavedPosting | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const mountedRef = useRef(true);
  const openRequestIdRef = useRef(0);
  const listRequestIdRef = useRef(0);

  const fetchPostingsList = useCallback(
    async (isCancelled: () => boolean) => {
      const requestId = listRequestIdRef.current + 1;
      listRequestIdRef.current = requestId;
      setListLoading(true);
      setListError("");

      try {
        const result = await listPostings();
        if (isCancelled() || !mountedRef.current || listRequestIdRef.current !== requestId) {
          return;
        }
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        setPostings((current) => {
          const fetchedIds = new Set(result.postings.map((posting) => posting.id));
          return [
            ...current.filter((posting) => !fetchedIds.has(posting.id)),
            ...result.postings,
          ];
        });
      } catch {
        if (isCancelled() || !mountedRef.current || listRequestIdRef.current !== requestId) {
          return;
        }
        setListError("Could not load saved postings.");
      } finally {
        if (!isCancelled() && mountedRef.current && listRequestIdRef.current === requestId) {
          setListLoading(false);
        }
      }
    },
    [onSessionExpired],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void fetchPostingsList(() => cancelled);
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [fetchPostingsList]);

  async function handleSavePosting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = validatePostingDraft(originalText, sourceUrl);
    if (!draft.ok) {
      setFieldErrors(draft.fieldErrors);
      setSaveError(true);
      setSaveStatus(draft.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setSaveError(false);
    setSaveStatus("Saving posting…");

    try {
      const result = await createPosting({
        originalText: draft.originalText,
        sourceUrl: draft.sourceUrl,
      });
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        setSaveError(true);
        setSaveStatus(result.message);
        return;
      }

      setOriginalText("");
      setSourceUrl("");
      setFieldErrors({});
      setPostings((current) => [
        result.posting,
        ...current.filter((posting) => posting.id !== result.posting.id),
      ]);
      setListError("");
      openRequestIdRef.current += 1;
      setSelectedPostingId(result.posting.id);
      setReopenedPosting(result.posting);
      setDetailLoading(false);
      setDetailError("");
      setSaveError(false);
      setSaveStatus("Posting saved.");
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setSaveError(true);
      setSaveStatus("Could not save posting.");
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  async function handleOpenPosting(id: number) {
    const requestId = openRequestIdRef.current + 1;
    openRequestIdRef.current = requestId;
    setSelectedPostingId(id);
    setDetailLoading(true);
    setDetailError("");

    try {
      const result = await getPosting(id);
      if (!mountedRef.current || openRequestIdRef.current !== requestId) {
        return;
      }
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        setReopenedPosting(null);
        setDetailError("That posting could not be found.");
        return;
      }
      setReopenedPosting(result.posting);
    } catch {
      if (!mountedRef.current || openRequestIdRef.current !== requestId) {
        return;
      }
      setDetailError("Could not load that posting.");
    } finally {
      if (mountedRef.current && openRequestIdRef.current === requestId) {
        setDetailLoading(false);
      }
    }
  }

  const safeSourceUrl = reopenedPosting
    ? parseSafeSourceUrl(reopenedPosting.sourceUrl)
    : null;

  return (
    <section className="workspace" aria-labelledby="saved-postings-section-heading">
      <div className="workspace-header">
        <div>
          <h2 id="saved-postings-section-heading">Saved job postings</h2>
          <p className="section-subtitle">
            Paste job postings to save them with an optional source link.
          </p>
        </div>
      </div>

      <form
        className="posting-form"
        noValidate
        onSubmit={(event) => void handleSavePosting(event)}
      >
        <div className="field">
          <label htmlFor="posting-text">Job posting text</label>
          <textarea
            id="posting-text"
            name="originalText"
            rows={8}
            value={originalText}
            aria-invalid={fieldErrors.originalText ? "true" : undefined}
            aria-describedby={fieldErrors.originalText ? "posting-text-error" : undefined}
            onChange={(event) => {
              setOriginalText(event.target.value);
              if (fieldErrors.originalText) {
                setFieldErrors((current) => ({ ...current, originalText: undefined }));
              }
            }}
            required
          />
          {fieldErrors.originalText && (
            <p id="posting-text-error" className="field-error" role="alert">
              {fieldErrors.originalText}
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor="posting-source-url">Source URL (optional)</label>
          <input
            id="posting-source-url"
            name="sourceUrl"
            type="url"
            inputMode="url"
            placeholder="https://jobs.example.test/roles/1"
            value={sourceUrl}
            aria-invalid={fieldErrors.sourceUrl ? "true" : undefined}
            aria-describedby={fieldErrors.sourceUrl ? "posting-source-url-error" : undefined}
            onChange={(event) => {
              setSourceUrl(event.target.value);
              if (fieldErrors.sourceUrl) {
                setFieldErrors((current) => ({ ...current, sourceUrl: undefined }));
              }
            }}
          />
          {fieldErrors.sourceUrl && (
            <p id="posting-source-url-error" className="field-error" role="alert">
              {fieldErrors.sourceUrl}
            </p>
          )}
        </div>
        <div className="form-actions">
          <button type="submit" className="primary-button" disabled={saving || busy}>
            {saving ? "Saving…" : "Save posting"}
          </button>
          <p
            role="status"
            aria-live="polite"
            className={saveError ? "status-message status-error" : "status-message"}
          >
            {saveStatus}
          </p>
        </div>
      </form>

      <div className="workspace-grid">
        <section className="posting-list-panel" aria-labelledby="saved-postings-heading">
          <h3 id="saved-postings-heading">Your saved postings</h3>
          <p
            role="status"
            aria-live="polite"
            className={listError ? "status-message status-error" : "status-message"}
          >
            {listLoading ? "Loading saved postings…" : listError}
          </p>
          {listError !== "" && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => void fetchPostingsList(() => false)}
            >
              Try again
            </button>
          )}
          {!listLoading && listError === "" && postings.length === 0 && (
            <p className="empty-state">
              No saved postings yet. Paste a job posting above to save your first one.
            </p>
          )}
          {postings.length > 0 && (
            <ul className="posting-list">
              {postings.map((posting) => {
                const isSelected = selectedPostingId === posting.id;
                return (
                  <li key={posting.id}>
                    <button
                      type="button"
                      className={
                        isSelected ? "posting-item posting-item-selected" : "posting-item"
                      }
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => void handleOpenPosting(posting.id)}
                    >
                      <span className="posting-preview">
                        {formatPostingPreview(posting.originalText)}
                      </span>
                      <span className="posting-meta">
                        <time dateTime={posting.createdAt}>
                          {formatPostingTimestamp(posting.createdAt)}
                        </time>
                        {posting.sourceUrl !== null && <span> · Link saved</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="posting-detail-panel" aria-labelledby="reopened-posting-heading">
          <h3 id="reopened-posting-heading">Selected posting</h3>
          <p
            role="status"
            aria-live="polite"
            className={detailError ? "status-message status-error" : "status-message"}
          >
            {detailLoading ? "Loading posting…" : detailError}
          </p>
          {selectedPostingId === null && !detailLoading && !reopenedPosting && (
            <p className="empty-state">Select a saved posting to view its full text.</p>
          )}
          {reopenedPosting !== null && (
            <article className="posting-detail">
              <div className="posting-detail-meta">
                <p>
                  <strong>Saved:</strong>{" "}
                  <time dateTime={reopenedPosting.createdAt}>
                    {formatPostingTimestamp(reopenedPosting.createdAt)}
                  </time>
                </p>
                <p>
                  <strong>Source link:</strong>{" "}
                  {reopenedPosting.sourceUrl === null ? (
                    <span>No source link saved</span>
                  ) : safeSourceUrl !== null ? (
                    <a
                      href={safeSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="posting-link"
                    >
                      {reopenedPosting.sourceUrl}
                    </a>
                  ) : (
                    <span className="posting-link-inert">
                      {reopenedPosting.sourceUrl} (link disabled)
                    </span>
                  )}
                </p>
              </div>
              <div className="posting-body">{reopenedPosting.originalText}</div>
            </article>
          )}
        </section>
      </div>
    </section>
  );
}
