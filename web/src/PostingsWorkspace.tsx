import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Building2,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  createPosting,
  getPosting,
  importPostingFromUrl,
  listPostings,
  reassessStalePostings,
  updatePosting,
} from "./api.ts";
import { PostingAssessmentPanel } from "./PostingAssessmentPanel.tsx";
import { PostingDraftsPanel } from "./PostingDraftsPanel.tsx";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Drawer } from "./components/ui/Drawer.tsx";
import { EmptyState } from "./components/ui/EmptyState.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import {
  computePostingViewCounts,
  countPostingStats,
  filterPostings,
  filterPostingsByView,
  formatOutcomeLabel,
  formatPostingHeading,
  formatPostingListSnippet,
  formatPostingTimestamp,
  formatRelativePostingDate,
  formatScoreSummary,
  formatSourceHostname,
  maxPostingMetadataLength,
  parseSafeSourceUrl,
  validatePostingDraft,
  validatePostingMetadata,
  type PostingFieldErrors,
  type PostingMetadataFieldErrors,
  type PostingViewFilter,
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
  const [positionTitle, setPositionTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [originalText, setOriginalText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<PostingFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveErrorMessage, setSaveErrorMessage] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importWarning, setImportWarning] = useState("");
  const [importNotice, setImportNotice] = useState("");

  const [postings, setPostings] = useState<SavedPosting[]>([]);
  const [viewFilter, setViewFilter] = useState<PostingViewFilter>("all");
  const [reassessingStale, setReassessingStale] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedPostingId, setSelectedPostingId] = useState<number | null>(null);
  const [reopenedPosting, setReopenedPosting] = useState<SavedPosting | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const [editingDetails, setEditingDetails] = useState(false);
  const [editPositionTitle, setEditPositionTitle] = useState("");
  const [editCompanyName, setEditCompanyName] = useState("");
  const [editFieldErrors, setEditFieldErrors] = useState<PostingMetadataFieldErrors>({});
  const [editErrorMessage, setEditErrorMessage] = useState("");
  const [editSaving, setEditSaving] = useState(false);

  const mountedRef = useRef(true);
  const openRequestIdRef = useRef(0);
  const listRequestIdRef = useRef(0);
  const editRequestIdRef = useRef(0);
  const selectedPostingIdRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  selectedPostingIdRef.current = selectedPostingId;

  const resetDetailEdit = useCallback(() => {
    editRequestIdRef.current += 1;
    setEditingDetails(false);
    setEditPositionTitle("");
    setEditCompanyName("");
    setEditFieldErrors({});
    setEditErrorMessage("");
    setEditSaving(false);
  }, []);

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

  const viewCounts = useMemo(() => computePostingViewCounts(postings), [postings]);
  const visiblePostings = useMemo(
    () => filterPostings(filterPostingsByView(postings, viewFilter), searchQuery),
    [postings, viewFilter, searchQuery],
  );
  const draftStats = useMemo(() => countPostingStats(originalText), [originalText]);

  function handlePostingUpdated(updated: SavedPosting) {
    setReopenedPosting(updated);
    setPostings((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  async function handleReloadPosting(postingId: number) {
    const res = await getPosting(postingId);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "ok") {
      handlePostingUpdated(res.posting);
    }
  }

  async function handleReassessStale() {
    setReassessingStale(true);
    try {
      const res = await reassessStalePostings();
      if (res.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (res.status === "ok") {
        setNotice(`Queued reassessment for ${res.count} stale posting${res.count === 1 ? "" : "s"}.`);
        void fetchPostingsList(() => false);
      } else {
        setListError(res.message);
      }
    } finally {
      setReassessingStale(false);
    }
  }

  function openAddDrawer() {
    setFieldErrors({});
    setSaveErrorMessage("");
    setImportError("");
    setImportWarning("");
    setImportNotice("");
    setDrawerOpen(true);
  }

  function closeAddDrawer() {
    if (saving || importing) return;
    setDrawerOpen(false);
    setFieldErrors({});
    setSaveErrorMessage("");
    setImportError("");
    setImportWarning("");
    setImportNotice("");
  }

  async function handleFetchFromUrl() {
    const trimmedUrl = sourceUrl.trim();
    if (trimmedUrl === "" || importing || saving || busy) return;

    setFieldErrors((current) => ({ ...current, sourceUrl: undefined }));
    setSaveErrorMessage("");
    setImportError("");
    setImportWarning("");
    setImportNotice("");
    setImporting(true);

    try {
      const result = await importPostingFromUrl(trimmedUrl);
      if (!mountedRef.current) return;
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "import-error") {
        setImportError(`${result.message} ${result.fallbackHint}`);
        return;
      }

      const { draft } = result;
      setSourceUrl(draft.sourceUrl);
      if (draft.positionTitle !== null) {
        setPositionTitle(draft.positionTitle);
      }
      if (draft.companyName !== null) {
        setCompanyName(draft.companyName);
      }
      setOriginalText(draft.originalText);
      setFieldErrors({});

      if (draft.partialWarning) {
        setImportWarning(draft.partialWarning);
      } else {
        setImportNotice(
          draft.method === "json_ld"
            ? "Imported structured job details. Review below before saving."
            : "Imported readable page text. Review below before saving.",
        );
      }
    } catch {
      if (!mountedRef.current) return;
      setImportError(
        "Could not fetch posting details from this URL. Paste the job posting text directly below or use the employer's direct career-page link.",
      );
    } finally {
      if (mountedRef.current) {
        setImporting(false);
      }
    }
  }

  function handleCloseDetail() {
    openRequestIdRef.current += 1;
    selectedPostingIdRef.current = null;
    resetDetailEdit();
    setSelectedPostingId(null);
    setReopenedPosting(null);
    setDetailLoading(false);
    setDetailError("");
  }

  function handleStartEditDetails(posting: SavedPosting) {
    editRequestIdRef.current += 1;
    setEditPositionTitle(posting.positionTitle ?? "");
    setEditCompanyName(posting.companyName ?? "");
    setEditFieldErrors({});
    setEditErrorMessage("");
    setEditSaving(false);
    setEditingDetails(true);
  }

  async function handleSavePostingDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reopenedPosting || editSaving) return;

    const validated = validatePostingMetadata(editPositionTitle, editCompanyName);
    if (!validated.ok) {
      setEditFieldErrors(validated.fieldErrors);
      setEditErrorMessage(validated.error);
      return;
    }

    const postingId = reopenedPosting.id;
    const requestId = editRequestIdRef.current + 1;
    editRequestIdRef.current = requestId;
    setEditFieldErrors({});
    setEditErrorMessage("");
    setEditSaving(true);

    try {
      const result = await updatePosting(postingId, {
        positionTitle: validated.positionTitle,
        companyName: validated.companyName,
      });
      if (!mountedRef.current || editRequestIdRef.current !== requestId) {
        return;
      }
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        resetDetailEdit();
        if (selectedPostingIdRef.current === postingId) {
          setReopenedPosting(null);
          setDetailError("That posting could not be found.");
        }
        return;
      }
      if (result.status === "validation-error") {
        setEditErrorMessage(result.message);
        return;
      }

      setPostings((current) =>
        current.map((posting) => (posting.id === result.posting.id ? result.posting : posting)),
      );
      if (selectedPostingIdRef.current === result.posting.id) {
        setReopenedPosting(result.posting);
        resetDetailEdit();
      }
      setNotice("Posting details updated.");
    } catch {
      if (!mountedRef.current || editRequestIdRef.current !== requestId) {
        return;
      }
      setEditErrorMessage("Could not update posting details.");
    } finally {
      if (mountedRef.current && editRequestIdRef.current === requestId) {
        setEditSaving(false);
      }
    }
  }

  async function handleSavePosting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = validatePostingDraft(originalText, sourceUrl, positionTitle, companyName);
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
        positionTitle: draft.positionTitle,
        companyName: draft.companyName,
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

      setPositionTitle("");
      setCompanyName("");
      setOriginalText("");
      setSourceUrl("");
      setFieldErrors({});
      setSaveErrorMessage("");
      setImportError("");
      setImportWarning("");
      setImportNotice("");
      setDrawerOpen(false);
      setPostings((current) => [
        result.posting,
        ...current.filter((posting) => posting.id !== result.posting.id),
      ]);
      setListError("");
      openRequestIdRef.current += 1;
      selectedPostingIdRef.current = result.posting.id;
      resetDetailEdit();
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
    selectedPostingIdRef.current = id;
    resetDetailEdit();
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Posting views">
              {(
                [
                  { id: "matches", label: "Matches", count: viewCounts.matches },
                  { id: "needs_review", label: "Needs review", count: viewCounts.needsReview },
                  { id: "incomplete", label: "Incomplete", count: viewCounts.incomplete },
                  { id: "below_minimums", label: "Below minimums", count: viewCounts.belowMinimums },
                  { id: "all", label: "All", count: viewCounts.all },
                ] as const
              ).map((tab) => {
                const active = viewFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setViewFilter(tab.id)}
                    className={[
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      active
                        ? "border-accent-border bg-accent-soft text-accent-ink"
                        : "border-border-subtle bg-surface-card text-ink-secondary hover:border-border-strong",
                    ].join(" ")}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums text-[11px] opacity-80">{tab.count}</span>
                  </button>
                );
              })}
            </div>

            {viewCounts.staleCount > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={reassessingStale}
                onClick={() => void handleReassessStale()}
              >
                {reassessingStale ? "Queuing…" : `Reassess stale (${viewCounts.staleCount})`}
              </Button>
            )}
          </div>

          <div className="relative max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by title, company, text, or URL…"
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
                    const snippet = formatPostingListSnippet(posting);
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
                              {formatPostingHeading(posting)}
                            </span>
                            <time
                              dateTime={posting.createdAt}
                              title={fullDate}
                              className="tabular-nums shrink-0 text-[11px] text-ink-muted"
                            >
                              {formatRelativePostingDate(posting.createdAt)}
                            </time>
                          </div>

                          {posting.companyName !== null && (
                            <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-secondary">
                              <Building2 className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                              <span className="truncate">{posting.companyName}</span>
                            </p>
                          )}

                          {snippet !== "" && (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-secondary">
                              {snippet}
                            </p>
                          )}

                          {(posting.assessment || posting.appliedAt || posting.passedAt) && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {posting.assessment && (
                                <Badge
                                  variant={
                                    posting.assessment.outcome === "match"
                                      ? "positive"
                                      : posting.assessment.outcome === "below_minimums"
                                        ? "danger"
                                        : "warning"
                                  }
                                >
                                  {formatOutcomeLabel(posting.assessment.outcome)}
                                </Badge>
                              )}
                              {posting.assessment && (
                                <span className="tabular-nums text-[10px] text-ink-secondary">
                                  S {formatScoreSummary(posting.assessment.skills)} · I {formatScoreSummary(posting.assessment.interests)} · P {formatScoreSummary(posting.assessment.practicalFit)}
                                </span>
                              )}
                              {posting.assessment?.isStale && !posting.appliedAt && !posting.passedAt && (
                                <Badge variant="warning">Stale</Badge>
                              )}
                              {posting.appliedAt && <Badge variant="positive">Applied</Badge>}
                              {posting.passedAt && <Badge variant="neutral">Passed</Badge>}
                            </div>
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
                  <header className="space-y-4 border-b border-border-subtle p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-2">
                        <h4 className="text-base font-semibold leading-snug text-ink-primary">
                          {formatPostingHeading(reopenedPosting, 120)}
                        </h4>
                        {reopenedPosting.companyName !== null && (
                          <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink-secondary">
                            <Building2 className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                            <span className="truncate">{reopenedPosting.companyName}</span>
                          </p>
                        )}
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
                        {!editingDetails && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleStartEditDetails(reopenedPosting)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            {reopenedPosting.positionTitle !== null || reopenedPosting.companyName !== null
                              ? "Edit details"
                              : "Add details"}
                          </Button>
                        )}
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
                    </div>

                    {editingDetails && (
                      <form
                        className="space-y-3 rounded-lg border border-border-subtle bg-surface-subtle/60 p-4"
                        noValidate
                        onSubmit={(event) => void handleSavePostingDetails(event)}
                      >
                        {editErrorMessage !== "" && (
                          <AlertBanner variant="error">{editErrorMessage}</AlertBanner>
                        )}

                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field
                            htmlFor="edit-posting-position-title"
                            label="Position title"
                            error={editFieldErrors.positionTitle}
                            errorId="edit-posting-position-title-error"
                          >
                            <input
                              id="edit-posting-position-title"
                              name="positionTitle"
                              type="text"
                              maxLength={maxPostingMetadataLength}
                              placeholder="e.g. Senior Backend Engineer"
                              value={editPositionTitle}
                              aria-invalid={editFieldErrors.positionTitle ? "true" : undefined}
                              aria-describedby={
                                editFieldErrors.positionTitle
                                  ? "edit-posting-position-title-error"
                                  : undefined
                              }
                              onChange={(event) => {
                                setEditPositionTitle(event.target.value);
                                if (editFieldErrors.positionTitle) {
                                  setEditFieldErrors((current) => ({
                                    ...current,
                                    positionTitle: undefined,
                                  }));
                                }
                              }}
                              className={inputClassName(Boolean(editFieldErrors.positionTitle))}
                            />
                          </Field>

                          <Field
                            htmlFor="edit-posting-company-name"
                            label="Company name"
                            error={editFieldErrors.companyName}
                            errorId="edit-posting-company-name-error"
                          >
                            <input
                              id="edit-posting-company-name"
                              name="companyName"
                              type="text"
                              maxLength={maxPostingMetadataLength}
                              placeholder="e.g. Northwind Example Oy"
                              value={editCompanyName}
                              aria-invalid={editFieldErrors.companyName ? "true" : undefined}
                              aria-describedby={
                                editFieldErrors.companyName
                                  ? "edit-posting-company-name-error"
                                  : undefined
                              }
                              onChange={(event) => {
                                setEditCompanyName(event.target.value);
                                if (editFieldErrors.companyName) {
                                  setEditFieldErrors((current) => ({
                                    ...current,
                                    companyName: undefined,
                                  }));
                                }
                              }}
                              className={inputClassName(Boolean(editFieldErrors.companyName))}
                            />
                          </Field>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-ink-muted">
                            Leave a field blank to clear it.
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={editSaving}
                              onClick={resetDetailEdit}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              variant="primary"
                              size="sm"
                              loading={editSaving}
                              disabled={busy}
                            >
                              {editSaving ? "Saving…" : "Save details"}
                            </Button>
                          </div>
                        </div>
                      </form>
                    )}
                  </header>

                  <PostingAssessmentPanel
                    posting={reopenedPosting}
                    onPostingUpdated={handlePostingUpdated}
                    onReloadPosting={(id) => void handleReloadPosting(id)}
                    onSessionExpired={onSessionExpired}
                  />

                  <div className="border-t border-border-subtle p-5">
                    <PostingDraftsPanel
                      key={reopenedPosting.id}
                      posting={reopenedPosting}
                      onSessionExpired={onSessionExpired}
                    />
                  </div>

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
        subtitle="Paste an HTTPS posting link to prefill details, or paste the full posting text directly."
        onClose={closeAddDrawer}
        footer={
          <>
            <span className="tabular-nums text-xs text-ink-muted">
              {draftStats.words} {draftStats.words === 1 ? "word" : "words"} · {draftStats.chars} chars
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" disabled={saving || importing} onClick={closeAddDrawer}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="add-posting-form"
                variant="primary"
                loading={saving}
                disabled={busy || importing}
              >
                {saving ? "Saving…" : "Save & assess"}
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
          {importError !== "" && (
            <AlertBanner variant="error">{importError}</AlertBanner>
          )}
          {importWarning !== "" && (
            <AlertBanner variant="warning">{importWarning}</AlertBanner>
          )}
          {importNotice !== "" && (
            <AlertBanner variant="success">{importNotice}</AlertBanner>
          )}

          <Field
            htmlFor="posting-source-url"
            label="Source URL (optional)"
            hint="Paste a public HTTPS career-page link to prefill, or leave blank and paste text below."
            error={fieldErrors.sourceUrl}
            errorId="posting-source-url-error"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="posting-source-url"
                name="sourceUrl"
                type="url"
                inputMode="url"
                placeholder="https://careers.example.test/roles/1"
                value={sourceUrl}
                aria-invalid={fieldErrors.sourceUrl ? "true" : undefined}
                aria-describedby={fieldErrors.sourceUrl ? "posting-source-url-error" : undefined}
                onChange={(event) => {
                  setSourceUrl(event.target.value);
                  if (fieldErrors.sourceUrl) {
                    setFieldErrors((current) => ({ ...current, sourceUrl: undefined }));
                  }
                  if (importError) setImportError("");
                }}
                className={inputClassName(Boolean(fieldErrors.sourceUrl), "flex-1")}
              />
              <Button
                type="button"
                variant="secondary"
                loading={importing}
                disabled={busy || saving || importing || sourceUrl.trim() === ""}
                onClick={() => void handleFetchFromUrl()}
                className="shrink-0"
              >
                {importing ? "Fetching…" : "Fetch details"}
              </Button>
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="posting-position-title"
              label="Position title (optional)"
              error={fieldErrors.positionTitle}
              errorId="posting-position-title-error"
            >
              <input
                id="posting-position-title"
                name="positionTitle"
                type="text"
                maxLength={maxPostingMetadataLength}
                placeholder="e.g. Senior Backend Engineer"
                value={positionTitle}
                aria-invalid={fieldErrors.positionTitle ? "true" : undefined}
                aria-describedby={
                  fieldErrors.positionTitle ? "posting-position-title-error" : undefined
                }
                onChange={(event) => {
                  setPositionTitle(event.target.value);
                  if (fieldErrors.positionTitle) {
                    setFieldErrors((current) => ({ ...current, positionTitle: undefined }));
                  }
                }}
                className={inputClassName(Boolean(fieldErrors.positionTitle))}
              />
            </Field>

            <Field
              htmlFor="posting-company-name"
              label="Company name (optional)"
              error={fieldErrors.companyName}
              errorId="posting-company-name-error"
            >
              <input
                id="posting-company-name"
                name="companyName"
                type="text"
                maxLength={maxPostingMetadataLength}
                placeholder="e.g. Northwind Example Oy"
                value={companyName}
                aria-invalid={fieldErrors.companyName ? "true" : undefined}
                aria-describedby={
                  fieldErrors.companyName ? "posting-company-name-error" : undefined
                }
                onChange={(event) => {
                  setCompanyName(event.target.value);
                  if (fieldErrors.companyName) {
                    setFieldErrors((current) => ({ ...current, companyName: undefined }));
                  }
                }}
                className={inputClassName(Boolean(fieldErrors.companyName))}
              />
            </Field>
          </div>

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
        </form>
      </Drawer>
    </section>
  );
}
