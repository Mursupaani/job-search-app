import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { GitMerge, Plus, Sparkles } from "lucide-react";
import {
  createCompany,
  fetchCompanies,
  fetchCompanyDetail,
  generateCompanySummary,
  mergeCompanies,
  updateCompany,
  type CompanyDetail,
  type CompanyRecord,
} from "./companies-api.ts";
import { Button } from "./components/ui/Button.tsx";
import { JobApprovalCard } from "./components/JobApprovalCard.tsx";
import { formatPostingTimestamp } from "./postings.ts";

export interface CompaniesWorkspaceProps {
  selectedCompanyId?: number;
  onSelectCompany: (companyId?: number) => void;
  onOpenApplication: (applicationId: number) => void;
  onSessionExpired: () => void;
}

export function CompaniesWorkspace({
  selectedCompanyId,
  onSelectCompany,
  onOpenApplication,
  onSessionExpired,
}: CompaniesWorkspaceProps) {
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [newCompanyName, setNewCompanyName] = useState("");
  const [creating, setCreating] = useState(false);

  const [editName, setEditName] = useState("");
  const [extraNotes, setExtraNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [merging, setMerging] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setError("");
    const res = await fetchCompanies();
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
    } else {
      setCompanies(res.companies);
      if (selectedCompanyId === undefined && res.companies.length > 0) {
        onSelectCompany(res.companies[0]!.id);
      }
    }
    setLoadingList(false);
  }, [onSessionExpired, onSelectCompany, selectedCompanyId]);

  const loadDetail = useCallback(
    async (id: number) => {
      setLoadingDetail(true);
      setError("");
      const res = await fetchCompanyDetail(id);
      if (res.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (res.status === "error") {
        setDetail(null);
        setError(res.message);
      } else {
        setDetail(res.detail);
        setEditName(res.detail.company.name);
        setExtraNotes(res.detail.company.extraNotes ?? "");
      }
      setLoadingDetail(false);
    },
    [onSessionExpired],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedCompanyId !== undefined) {
      void loadDetail(selectedCompanyId);
    } else {
      setDetail(null);
    }
  }, [selectedCompanyId, loadDetail]);

  async function handleCreateCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newCompanyName.trim();
    if (!trimmed) return;
    setCreating(true);
    setError("");
    const res = await createCompany({ name: trimmed });
    setCreating(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setNewCompanyName("");
    setStatus(res.created ? `Created "${res.company.name}".` : `Selected existing "${res.company.name}".`);
    await loadList();
    onSelectCompany(res.company.id);
  }

  async function handleSaveCompanyMeta(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setSavingNotes(true);
    setError("");
    setStatus("");
    const res = await updateCompany(detail.company.id, {
      name: editName.trim(),
      extraNotes: extraNotes.trim() || null,
    });
    setSavingNotes(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setDetail(res.detail);
    setStatus("Company updated.");
    await loadList();
  }

  async function handleGenerateSummary() {
    if (!detail) return;
    setGeneratingSummary(true);
    setError("");
    setStatus("");
    const res = await generateCompanySummary(detail.company.id, extraNotes.trim() || null);
    setGeneratingSummary(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setStatus("Company summary job queued. Refresh shortly (or confirm preview in AI settings if enabled).");
    await loadDetail(detail.company.id);
  }

  async function handleMerge(targetId: number) {
    if (!detail || !targetId || targetId === detail.company.id) return;
    setMerging(true);
    setError("");
    setStatus("");
    const res = await mergeCompanies(detail.company.id, targetId);
    setMerging(false);
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status === "error") {
      setError(res.message);
      return;
    }
    setMergeTargetId("");
    setStatus(`Merged into "${res.detail.company.name}".`);
    await loadList();
    onSelectCompany(res.detail.company.id);
  }

  const otherCompanies = companies.filter((c) => c.id !== detail?.company.id);
  const summaryJob = detail?.activeSummaryJob;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink-primary">Companies</h1>
        <p className="text-sm text-ink-secondary">
          Track saved postings, applications, reply history, duplicate merges, and on-demand company summaries.
        </p>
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
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
          <form onSubmit={(e) => void handleCreateCompany(e)} className="flex gap-2">
            <input
              type="text"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              placeholder="Add company name…"
              aria-label="New company name"
              className="min-w-0 flex-1 rounded-lg border border-border-default bg-surface-input px-2.5 py-1.5 text-sm text-ink-primary"
            />
            <Button type="submit" size="sm" disabled={creating || !newCompanyName.trim()}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </Button>
          </form>

          {loadingList ? (
            <p className="text-sm text-ink-secondary">Loading companies…</p>
          ) : companies.length === 0 ? (
            <p className="text-sm text-ink-secondary">
              No companies yet. Companies are created automatically when postings are saved or assessed.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {companies.map((c) => {
                const active = selectedCompanyId === c.id;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onSelectCompany(c.id)}
                      className={[
                        "w-full rounded-md px-3 py-2.5 text-left transition-colors",
                        active ? "bg-accent-soft" : "hover:bg-surface-subtle",
                      ].join(" ")}
                    >
                      <p className="truncate text-sm font-semibold text-ink-primary">{c.name}</p>
                      <p className="text-xs text-ink-muted">
                        {c.postingsCount} {c.postingsCount === 1 ? "posting" : "postings"} · {c.applicationsCount}{" "}
                        {c.applicationsCount === 1 ? "application" : "applications"}
                      </p>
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
              <p className="text-sm text-ink-secondary">Loading company…</p>
            </div>
          ) : !detail ? (
            <div className="rounded-xl border border-border-subtle bg-surface-card p-6 shadow-xs">
              <p className="text-sm text-ink-secondary">Select a company to view its postings, applications, and summary.</p>
            </div>
          ) : (
            <>
              {detail.closeMatches.length > 0 && (
                <div className="rounded-lg border border-warning-border bg-warning-soft p-3.5 text-sm text-warning-ink">
                  <p className="font-medium">Possible duplicate company found:</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {detail.closeMatches.map((m) => (
                      <Button
                        key={m.id}
                        variant="secondary"
                        size="sm"
                        disabled={merging}
                        onClick={() => void handleMerge(m.id)}
                      >
                        <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                        Merge into &ldquo;{m.name}&rdquo;
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <form onSubmit={(e) => void handleSaveCompanyMeta(e)} className="space-y-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[220px] flex-1">
                      <label htmlFor="company-edit-name" className="block text-xs font-medium text-ink-secondary">
                        Company name
                      </label>
                      <input
                        id="company-edit-name"
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-1.5 text-sm text-ink-primary"
                      />
                    </div>
                    <Button type="submit" variant="secondary" size="sm" disabled={savingNotes || !editName.trim()}>
                      Save changes
                    </Button>
                  </div>

                  <div>
                    <label htmlFor="company-extra-notes" className="block text-xs font-medium text-ink-secondary">
                      Extra company notes (used as a source for summary generation)
                    </label>
                    <textarea
                      id="company-extra-notes"
                      rows={3}
                      value={extraNotes}
                      onChange={(e) => setExtraNotes(e.target.value)}
                      placeholder="Add notes about what this company builds, customers, or domain…"
                      className="mt-1 w-full rounded-lg border border-border-default bg-surface-input px-3 py-2 text-sm text-ink-primary"
                    />
                  </div>
                </form>

                {otherCompanies.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                    <select
                      aria-label="Select target company to merge into"
                      value={mergeTargetId}
                      onChange={(e) => setMergeTargetId(e.target.value)}
                      className="rounded-lg border border-border-default bg-surface-input px-2.5 py-1.5 text-xs text-ink-primary"
                    >
                      <option value="">Merge duplicate into…</option>
                      {otherCompanies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={merging || !mergeTargetId}
                      onClick={() => void handleMerge(Number(mergeTargetId))}
                    >
                      <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                      {merging ? "Merging…" : "Merge"}
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink-primary">Company summary</h2>
                  <Button
                    size="sm"
                    disabled={generatingSummary}
                    onClick={() => void handleGenerateSummary()}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {generatingSummary ? "Queueing…" : "Generate company summary"}
                  </Button>
                </div>

                {summaryJob && summaryJob.status !== "succeeded" && (
                  <JobApprovalCard
                    job={summaryJob}
                    onJobUpdated={(updatedJob) => {
                      setDetail((prev) => (prev ? { ...prev, activeSummaryJob: updatedJob } : prev));
                    }}
                    onCompleted={() => {
                      if (detail) void loadDetail(detail.company.id);
                    }}
                    onSessionExpired={onSessionExpired}
                  />
                )}

                {detail.company.summaryStatus === "ready" && detail.company.summary ? (
                  <div className="space-y-2">
                    <p className="text-sm leading-relaxed text-ink-primary">{detail.company.summary}</p>
                    <p className="text-xs text-ink-muted">
                      {detail.company.summaryGeneratedAt
                        ? `Generated ${formatPostingTimestamp(detail.company.summaryGeneratedAt)}`
                        : ""}
                      {detail.company.summarySources.length > 0
                        ? ` · Sources: ${detail.company.summarySources.map((s) => s.label).join(", ")}`
                        : ""}
                    </p>
                  </div>
                ) : detail.company.summaryStatus === "needs_more_info" ? (
                  <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-ink">
                    More information is needed to write a factual summary. Add details in{" "}
                    <strong>Extra company notes</strong> above and click <strong>Generate company summary</strong> again.
                  </p>
                ) : (
                  <p className="text-sm text-ink-secondary">
                    No summary generated yet. Summaries run on demand from your saved postings and extra notes.
                  </p>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <h2 className="text-sm font-semibold text-ink-primary">
                  Saved postings ({detail.postings.length})
                </h2>
                {detail.postings.length === 0 ? (
                  <p className="text-sm text-ink-secondary">No postings linked to this company yet.</p>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {detail.postings.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <p className="text-sm font-medium text-ink-primary">
                            {p.positionTitle || `Posting #${p.id}`}
                          </p>
                          <p className="text-xs text-ink-muted">
                            Added {formatPostingTimestamp(p.createdAt)}
                            {p.outcome ? ` · ${p.outcome.replaceAll("_", " ")}` : ""}
                            {p.appliedAt ? " · Applied" : p.passedAt ? " · Passed" : ""}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
                <h2 className="text-sm font-semibold text-ink-primary">
                  Applications &amp; replies ({detail.applications.length})
                </h2>
                {detail.applications.length === 0 ? (
                  <p className="text-sm text-ink-secondary">No submitted applications for this company yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {detail.applications.map((a) => (
                      <li key={a.id} className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-ink-primary">{a.positionTitle}</p>
                            <p className="text-xs text-ink-muted">
                              Applied {formatPostingTimestamp(a.appliedAt)} · {a.replies.length}{" "}
                              {a.replies.length === 1 ? "reply" : "replies"}
                            </p>
                          </div>
                          <Button variant="secondary" size="sm" onClick={() => onOpenApplication(a.id)}>
                            Open application
                          </Button>
                        </div>
                        {a.replies.length > 0 && (
                          <ul className="mt-2 space-y-1 border-t border-border-subtle pt-2 text-xs text-ink-secondary">
                            {a.replies.map((r) => (
                              <li key={r.id}>
                                <span className="font-medium text-ink-muted">
                                  {formatPostingTimestamp(r.receivedAt)}:
                                </span>{" "}
                                {r.content}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
