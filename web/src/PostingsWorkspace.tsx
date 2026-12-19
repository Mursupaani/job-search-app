import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import { createPosting, getPosting, listPostings } from "./api.ts";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Drawer } from "./components/ui/Drawer.tsx";
import { EmptyState } from "./components/ui/EmptyState.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import {
  countPostingStats,
  filterPostings,
  formatPostingPreview,
  formatPostingSnippet,
  formatPostingTimestamp,
  formatRelativePostingDate,
  formatSourceHostname,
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [originalText, setOriginalText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<PostingFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveErrorMessage, setSaveErrorMessage] = useState("");

  const [postings, setPostings] = useState<SavedPosting[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedPostingId, setSelectedPostingId] = useState<number | null>(null);
  const [reopenedPosting, setReopenedPosting] = useState<SavedPosting | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const openRequestIdRef = useRef(0);
  const listRequestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [fetchPostingsList]);

  const visiblePostings = useMemo(
    () => filterPostings(postings, searchQuery),
    [postings, searchQuery],
  );
  const draftStats = useMemo(() => countPostingStats(originalText), [originalText]);

  function openAddDrawer() {
    setFieldErrors({});
    setSaveErrorMessage("");
    setDrawerOpen(true);
  }

  function closeAddDrawer() {
    if (saving) return;
    setDrawerOpen(false);
    setFieldErrors({});
    setSaveErrorMessage("");
  }

  function handleCloseDetail() {
    openRequestIdRef.current += 1;
    setSelectedPostingId(null);
    setReopenedPosting(null);
    setDetailLoading(false);
    setDetailError("");
  }

  async function handleSavePosting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = validatePostingDraft(originalText, sourceUrl);
    if (!draft.ok) {
      setFieldErrors(draft.fieldErrors);
      setSaveErrorMessage(draft.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setSaveErrorMessage("");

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
        setSaveErrorMessage(result.message);
        return;
      }

      setOriginalText("");
      setSourceUrl("");
      setFieldErrors({});
      setSaveErrorMessage("");
      setDrawerOpen(false);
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
      setNotice("Posting saved.");
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setSaveErrorMessage("Could not save posting.");
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  async function handleTogglePosting(id: number) {
    if (selectedPostingId === id && !detailLoading) {
      handleCloseDetail();
      return;
    }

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

  async function handleCopyPosting(posting: SavedPosting) {
    try {
      await navigator.clipboard.writeText(posting.originalText);
      setCopiedId(posting.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
      }, 2000);
    } catch {
      setNotice("Could not copy text to clipboard.");
    }
  }

  const safeSourceUrl = reopenedPosting
    ? parseSafeSourceUrl(reopenedPosting.sourceUrl)
    : null;
  const sourceHost = reopenedPosting
    ? formatSourceHostname(reopenedPosting.sourceUrl)
    : null;

  return (
    <section className="space-y-5" aria-labelledby="saved-postings-section-heading">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2
              id="saved-postings-section-heading"
              className="text-xl font-semibold tracking-tight text-ink-primary"
            >
              Saved postings
            </h2>
            {!listLoading && listError === "" && (
              <Badge variant="neutral" className="tabular-nums">
                {postings.length}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Paste job descriptions with an optional source link. Click any posting to inspect or collapse it.
          </p>
        </div>

        <Button
          variant="primary"
          disabled={busy}
          onClick={openAddDrawer}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add posting
        </Button>
      </div>

      {notice !== "" && (
        <AlertBanner
          variant="success"
          actions={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dismiss message"
              onClick={() => setNotice("")}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          }
        >
          {notice}
        </AlertBanner>
      )}

      {listError !== "" && (
        <AlertBanner
          variant="error"
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchPostingsList(() => false)}
            >
              Try again
            </Button>
          }
        >
          {listError}
        </AlertBanner>
      )}

      {listLoading && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 py-8 text-sm text-ink-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>Loading saved postings…</span>
        </div>
      )}

      {!listLoading && listError === "" && postings.length === 0 && (
        <EmptyState
          icon={<FileText className="h-5 w-5" aria-hidden="true" />}
          title="No saved postings yet"
          description="Paste a job posting to keep its full text and optional source link organized here."
          action={
            <Button variant="primary" disabled={busy} onClick={openAddDrawer}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add your first posting
            </Button>
          }
        />
      )}

      {!listLoading && listError === "" && postings.length > 0 && (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search postings by text or URL…"
              aria-label="Search saved postings"
              className={inputClassName(false, "pl-9 pr-9")}
            />
            {searchQuery !== "" && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] lg:items-start">
            <section
              aria-labelledby="saved-postings-heading"
              className="lg:max-h-[calc(100vh-14.5rem)] lg:overflow-y-auto lg:pr-1"
            >
              <h3 id="saved-postings-heading" className="sr-only">
                Your saved postings
              </h3>

              {visiblePostings.length === 0 ? (
                <div className="rounded-xl border border-border-subtle bg-surface-card p-5 text-center text-sm text-ink-secondary">
                  No postings match &ldquo;{searchQuery.trim()}&rdquo;.
                </div>
              ) : (
                <ul className="space-y-2">
                  {visiblePostings.map((posting) => {
                    const isSelected = selectedPostingId === posting.id;
                    const snippet = formatPostingSnippet(posting.originalText);
                    const hostname = formatSourceHostname(posting.sourceUrl);
                    const fullDate = formatPostingTimestamp(posting.createdAt);
                    return (
                      <li key={posting.id}>
                        <button
                          type="button"
                          aria-expanded={isSelected}
                          aria-current={isSelected ? "true" : undefined}
                          onClick={() => void handleTogglePosting(posting.id)}
                          className={[
                            "w-full rounded-xl border p-3.5 text-left transition-colors",
                            isSelected
                              ? "border-accent-border bg-accent-soft/70 ring-1 ring-accent/20"
                              : "border-border-subtle bg-surface-card hover:border-border-strong hover:bg-surface-subtle/50",
                          ].join(" ")}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="line-clamp-1 text-sm font-semibold text-ink-primary">
                              {formatPostingPreview(posting.originalText)}
                            </span>
                            <time
                              dateTime={posting.createdAt}
                              title={fullDate}
                              className="tabular-nums shrink-0 text-[11px] text-ink-muted"
                            >
                              {formatRelativePostingDate(posting.createdAt)}
                            </time>
                          </div>

                          {snippet !== "" && (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-secondary">
                              {snippet}
                            </p>
                          )}

                          <div className="mt-2 flex items-center justify-between gap-2">
                            {posting.sourceUrl !== null ? (
                              <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-ink-muted">
                                <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="truncate">{hostname ?? "Link saved"}</span>
                              </span>
                            ) : (
                              <span className="text-[11px] text-ink-muted">No link</span>
                            )}
                            <span className="text-[11px] font-medium text-accent-ink">
                              {isSelected ? "Close" : "Open"}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="reopened-posting-heading"
              className="lg:max-h-[calc(100vh-14.5rem)] lg:overflow-y-auto"
            >
              <h3 id="reopened-posting-heading" className="sr-only">
                Selected posting
              </h3>

              {selectedPostingId === null && !detailLoading && !reopenedPosting && (
                <div className="flex min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-surface-card p-8 text-center">
                  <FileText className="mb-2.5 h-6 w-6 text-ink-muted" aria-hidden="true" />
                  <p className="text-sm font-medium text-ink-primary">No posting open</p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Select a posting from the list to read its full description.
                  </p>
                </div>
              )}

              {detailLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex min-h-[220px] items-center justify-center gap-2 rounded-xl border border-border-subtle bg-surface-card p-8 text-sm text-ink-secondary"
                >
                  <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                  <span>Loading posting…</span>
                </div>
              )}

              {!detailLoading && detailError !== "" && (
                <AlertBanner
                  variant="error"
                  actions={
                    <Button variant="secondary" size="sm" onClick={handleCloseDetail}>
                      Close
                    </Button>
                  }
                >
                  {detailError}
                </AlertBanner>
              )}

              {!detailLoading && reopenedPosting !== null && (
                <article className="rounded-xl border border-border-subtle bg-surface-card shadow-xs">
                  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle p-5">
                    <div className="min-w-0 flex-1 space-y-2">
                      <h4 className="text-base font-semibold leading-snug text-ink-primary">
                        {formatPostingPreview(reopenedPosting.originalText, 120)}
                      </h4>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                        <Badge variant="neutral" className="tabular-nums">
                          <time dateTime={reopenedPosting.createdAt}>
                            Saved {formatPostingTimestamp(reopenedPosting.createdAt)}
                          </time>
                        </Badge>

                        {reopenedPosting.sourceUrl === null ? (
                          <span className="text-ink-muted">No source link saved</span>
                        ) : safeSourceUrl !== null ? (
                          <a
                            href={safeSourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-border/50"
                          >
                            <span>{sourceHost ?? "Source link"}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          <Badge variant="warning" className="break-all">
                            {reopenedPosting.sourceUrl} (link disabled)
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCopyPosting(reopenedPosting)}
                      >
                        {copiedId === reopenedPosting.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-positive" aria-hidden="true" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            Copy text
                          </>
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Close posting"
                        title="Close posting"
                        onClick={handleCloseDetail}
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </header>

                  <div className="p-5">
                    <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-primary">
                      {reopenedPosting.originalText}
                    </div>
                  </div>
                </article>
              )}
            </section>
          </div>
        </div>
      )}

      <Drawer
        open={drawerOpen}
        title="Add job posting"
        subtitle="Paste the full posting text verbatim and optionally include the original link."
        onClose={closeAddDrawer}
        footer={
          <>
            <span className="tabular-nums text-xs text-ink-muted">
              {draftStats.words} {draftStats.words === 1 ? "word" : "words"} · {draftStats.chars} chars
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" disabled={saving} onClick={closeAddDrawer}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="add-posting-form"
                variant="primary"
                loading={saving}
                disabled={busy}
              >
                {saving ? "Saving…" : "Save posting"}
              </Button>
            </div>
          </>
        }
      >
        <form
          id="add-posting-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => void handleSavePosting(event)}
        >
          {saveErrorMessage !== "" && (
            <AlertBanner variant="error">{saveErrorMessage}</AlertBanner>
          )}

          <Field
            htmlFor="posting-text"
            label="Job posting text"
            error={fieldErrors.originalText}
            errorId="posting-text-error"
          >
            <textarea
              id="posting-text"
              name="originalText"
              rows={12}
              placeholder="Paste the full job description here…"
              value={originalText}
              aria-invalid={fieldErrors.originalText ? "true" : undefined}
              aria-describedby={fieldErrors.originalText ? "posting-text-error" : undefined}
              onChange={(event) => {
                setOriginalText(event.target.value);
                if (fieldErrors.originalText) {
                  setFieldErrors((current) => ({ ...current, originalText: undefined }));
                }
              }}
              className={inputClassName(Boolean(fieldErrors.originalText), "resize-y min-h-[14rem]")}
              required
            />
          </Field>

          <Field
            htmlFor="posting-source-url"
            label="Source URL (optional)"
            hint="Only http:// and https:// URLs are made clickable."
            error={fieldErrors.sourceUrl}
            errorId="posting-source-url-error"
          >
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
              className={inputClassName(Boolean(fieldErrors.sourceUrl))}
            />
          </Field>
        </form>
      </Drawer>
    </section>
  );
}
