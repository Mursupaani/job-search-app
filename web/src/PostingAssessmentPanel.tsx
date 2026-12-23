import { useEffect, useState } from "react";
import { Building2, CheckCircle2, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { passPosting, reassessPosting, reopenPosting, updatePosting } from "./api.ts";
import { fetchCompanies, relinkPostingCompany, type CompanyRecord } from "./companies-api.ts";
import { JobApprovalCard } from "./components/JobApprovalCard.tsx";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { MarkAppliedModal } from "./MarkAppliedModal.tsx";
import {
  formatOutcomeLabel,
  formatScoreSummary,
  type BackgroundJobView,
  type SavedPosting,
} from "./postings.ts";

interface PostingAssessmentPanelProps {
  posting: SavedPosting;
  onPostingUpdated: (posting: SavedPosting) => void;
  onReloadPosting: (postingId: number) => void;
  onSessionExpired: () => void;
}

export function PostingAssessmentPanel({
  posting,
  onPostingUpdated,
  onReloadPosting,
  onSessionExpired,
}: PostingAssessmentPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showCriteria, setShowCriteria] = useState(true);
  const [repairOpen, setRepairOpen] = useState(false);
  const [repairText, setRepairText] = useState(posting.originalText);
  const [markAppliedOpen, setMarkAppliedOpen] = useState(false);
  const [dismissedCloseMatch, setDismissedCloseMatch] = useState(false);
  const [companyOptions, setCompanyOptions] = useState<CompanyRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchCompanies().then((res) => {
      if (!cancelled && res.status === "ok") {
        setCompanyOptions(res.companies);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [posting.id, posting.companyId]);

  const confirmed = posting.userConfirmedDetails ?? {};
  const [salaryConfirm, setSalaryConfirm] = useState(
    typeof confirmed.salary_value === "number" ? String(confirmed.salary_value) : "",
  );
  const [officeAccessConfirm, setOfficeAccessConfirm] = useState(
    typeof confirmed.daily_office_access === "string" ? confirmed.daily_office_access : "",
  );
  const [workArrangementConfirm, setWorkArrangementConfirm] = useState(
    typeof confirmed.work_arrangement === "string" ? confirmed.work_arrangement : "",
  );

  const assessment = posting.assessment ?? null;
  const activeJob = posting.activeJob ?? null;
  const isApplied = Boolean(posting.appliedAt);
  const isPassed = Boolean(posting.passedAt);
  const isIncomplete = assessment?.outcome === "incomplete";
  const incompletenessReason =
    typeof assessment?.scoreBreakdown?.incompletenessReason === "string" &&
    assessment.scoreBreakdown.incompletenessReason.trim() !== ""
      ? assessment.scoreBreakdown.incompletenessReason.trim()
      : null;

  const outcomeVariant =
    assessment?.outcome === "match"
      ? "positive"
      : assessment?.outcome === "needs_review" || assessment?.outcome === "incomplete"
        ? "warning"
        : assessment?.outcome === "below_minimums"
          ? "danger"
          : "neutral";

  async function handleLinkExistingCompany(companyId: number) {
    setBusy(true);
    setError("");
    try {
      const res = await relinkPostingCompany(posting.id, companyId);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else onReloadPosting(posting.id);
    } finally {
      setBusy(false);
    }
  }

  async function handlePass() {
    setBusy(true);
    setError("");
    try {
      const res = await passPosting(posting.id);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "updated") onPostingUpdated(res.posting);
      else if (res.status === "validation-error") setError(res.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReopen() {
    setBusy(true);
    setError("");
    try {
      const res = await reopenPosting(posting.id);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "updated") onPostingUpdated(res.posting);
      else if (res.status === "validation-error") setError(res.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReassess() {
    setBusy(true);
    setError("");
    try {
      const res = await reassessPosting(posting.id);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else if (res.job) {
        onPostingUpdated({ ...posting, activeJob: res.job });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmComplete() {
    setBusy(true);
    setError("");
    try {
      const res = await updatePosting(posting.id, { isCompleteOverride: true });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "updated") onPostingUpdated(res.posting);
      else if (res.status === "validation-error") setError(res.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRepair() {
    if (!repairText.trim()) {
      setError("Posting text cannot be empty.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await updatePosting(posting.id, { originalText: repairText });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "updated") {
        setRepairOpen(false);
        onPostingUpdated(res.posting);
      } else if (res.status === "validation-error") setError(res.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfirmedDetails() {
    const next: Record<string, unknown> = { ...confirmed };
    const trimmedSalary = salaryConfirm.trim();
    if (trimmedSalary === "") {
      delete next.salary_value;
    } else {
      const num = Number(trimmedSalary);
      if (!Number.isFinite(num) || num < 0) {
        setError("Salary must be a non-negative number.");
        return;
      }
      next.salary_value = num;
    }
    if (officeAccessConfirm === "") delete next.daily_office_access;
    else next.daily_office_access = officeAccessConfirm;
    if (workArrangementConfirm === "") delete next.work_arrangement;
    else next.work_arrangement = workArrangementConfirm;

    setBusy(true);
    setError("");
    try {
      const res = await updatePosting(posting.id, { userConfirmedDetails: next });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "updated") onPostingUpdated(res.posting);
      else if (res.status === "validation-error") setError(res.message);
    } finally {
      setBusy(false);
    }
  }

  function handleJobUpdated(job: BackgroundJobView) {
    onPostingUpdated({ ...posting, activeJob: job });
  }

  const benefits = posting.extractedBenefits ?? [];
  const hasMetadata =
    Boolean(posting.location) ||
    Boolean(posting.workArrangement) ||
    Boolean(posting.salaryRange) ||
    Boolean(posting.contractType) ||
    Boolean(posting.publicationDate) ||
    Boolean(posting.applicationDeadlineDate);

  return (
    <div className="space-y-4 border-b border-border-subtle p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {assessment && (
            <Badge variant={outcomeVariant}>{formatOutcomeLabel(assessment.outcome)}</Badge>
          )}
          {assessment?.isStale && !isApplied && !isPassed && <Badge variant="warning">Stale</Badge>}
          {isApplied && <Badge variant="positive">Applied · score frozen</Badge>}
          {isPassed && <Badge variant="neutral">Passed</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isApplied && !isPassed && (
            <>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleReassess()}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {assessment ? "Reassess" : "Assess now"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void handlePass()}>
                <XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Pass on role
              </Button>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => setMarkAppliedOpen(true)}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Mark as applied
              </Button>
            </>
          )}
          {isApplied && (
            <a
              href={posting.applicationId ? `#applications/${posting.applicationId}` : "#applications"}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-2.5 text-xs font-medium text-accent-ink hover:bg-surface-subtle"
            >
              View application
            </a>
          )}
          {posting.companyId && (
            <a
              href={`#companies/${posting.companyId}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
            >
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              Company
            </a>
          )}
          {companyOptions.length > 0 && (
            <select
              aria-label="Link posting to company"
              value={posting.companyId ? String(posting.companyId) : ""}
              disabled={busy}
              onChange={(e) => {
                const val = e.target.value;
                if (val) void handleLinkExistingCompany(Number(val));
              }}
              className="h-8 max-w-[180px] rounded-lg border border-border-default bg-surface-input px-2 text-xs text-ink-primary"
            >
              <option value="">Link company…</option>
              {companyOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {isPassed && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleReopen()}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Reopen posting
            </Button>
          )}
        </div>
      </div>

      {!dismissedCloseMatch && posting.companyCloseMatches && posting.companyCloseMatches.length > 0 && (
        <div className="rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2.5 text-xs text-warning-ink">
          <p className="font-medium">
            A similar company already exists: <strong>{posting.companyCloseMatches[0]!.name}</strong>.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleLinkExistingCompany(posting.companyCloseMatches![0]!.id)}
            >
              Link to &ldquo;{posting.companyCloseMatches[0]!.name}&rdquo;
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDismissedCloseMatch(true)}>
              Keep &ldquo;{posting.companyName ?? "new name"}&rdquo;
            </Button>
          </div>
        </div>
      )}

      {markAppliedOpen && (
        <MarkAppliedModal
          posting={posting}
          onClose={() => setMarkAppliedOpen(false)}
          onApplied={() => {
            setMarkAppliedOpen(false);
            onReloadPosting(posting.id);
          }}
          onSessionExpired={onSessionExpired}
        />
      )}

      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      {activeJob && (activeJob.status !== "succeeded" || !assessment) && (
        <JobApprovalCard
          job={activeJob}
          onJobUpdated={handleJobUpdated}
          onCompleted={() => onReloadPosting(posting.id)}
          onSessionExpired={onSessionExpired}
        />
      )}

      {isIncomplete && !isApplied && !isPassed && (
        <div className="rounded-lg border border-warning-border bg-warning-soft p-3.5 space-y-2.5 text-xs text-warning-ink">
          <p className="font-medium">This posting appears incomplete.</p>
          {(incompletenessReason || assessment?.reviewSummary) && (
            <p className="rounded border border-warning-border/70 bg-surface-default/70 px-2.5 py-1.5 text-ink-primary">
              <strong>Why:</strong> {incompletenessReason ?? assessment?.reviewSummary}
            </p>
          )}
          <p>Add the missing text below or confirm this is the full posting to score it normally.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRepairOpen((v) => !v)}>
              {repairOpen ? "Cancel text edit" : "Add missing text"}
            </Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleConfirmComplete()}>
              This is the full posting
            </Button>
          </div>
          {repairOpen && (
            <div className="space-y-2 pt-2">
              <textarea
                rows={6}
                className="w-full rounded border border-border-default bg-surface-default p-2 text-xs text-ink-primary"
                value={repairText}
                onChange={(e) => setRepairText(e.target.value)}
              />
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleSaveRepair()}>
                Save &amp; reassess
              </Button>
            </div>
          )}
        </div>
      )}

      {assessment && (
        <div className="space-y-3">
          {assessment.reviewSummary && (
            <p className="rounded-lg border border-border-subtle bg-surface-subtle p-3 text-xs text-ink-primary">
              {assessment.reviewSummary}
            </p>
          )}

          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">Skills</div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-ink-primary">
                {formatScoreSummary(assessment.skills)}
              </div>
              <div className="text-[11px] text-ink-muted capitalize">{assessment.skills.status.replace("_", " ")}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">Interests</div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-ink-primary">
                {formatScoreSummary(assessment.interests)}
              </div>
              <div className="text-[11px] text-ink-muted capitalize">{assessment.interests.status.replace("_", " ")}</div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">Practical fit</div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-ink-primary">
                {formatScoreSummary(assessment.practicalFit)}
              </div>
              <div className="text-[11px] text-ink-muted capitalize">{assessment.practicalFit.status.replace("_", " ")}</div>
            </div>
          </div>

          {posting.summary && (
            <p className="text-xs leading-relaxed text-ink-secondary">{posting.summary}</p>
          )}

          {hasMetadata && (
            <dl className="grid gap-x-4 gap-y-2 rounded-lg border border-border-subtle bg-surface-subtle/50 p-3 text-xs sm:grid-cols-2">
              {posting.location && (
                <div><dt className="text-ink-muted">Location</dt><dd className="font-medium text-ink-primary">{posting.location}</dd></div>
              )}
              {posting.workArrangement && (
                <div><dt className="text-ink-muted">Work arrangement</dt><dd className="font-medium text-ink-primary">{posting.workArrangement}</dd></div>
              )}
              {posting.salaryRange && (
                <div><dt className="text-ink-muted">Salary</dt><dd className="font-medium text-ink-primary">{posting.salaryRange}</dd></div>
              )}
              {posting.contractType && (
                <div><dt className="text-ink-muted">Contract</dt><dd className="font-medium text-ink-primary">{posting.contractType}</dd></div>
              )}
              {posting.publicationDate && (
                <div><dt className="text-ink-muted">Published</dt><dd className="font-medium tabular-nums text-ink-primary">{posting.publicationDate}</dd></div>
              )}
              {posting.applicationDeadlineDate && (
                <div><dt className="text-ink-muted">Application deadline</dt><dd className="font-medium tabular-nums text-ink-primary">{posting.applicationDeadlineDate}</dd></div>
              )}
            </dl>
          )}

          {benefits.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-ink-primary">Stated benefits</h4>
              <ul className="space-y-1 text-xs text-ink-secondary">
                {benefits.map((b, idx) => (
                  <li key={`${b.name}-${idx}`}>
                    <span className="font-medium text-ink-primary">{b.name}</span>
                    {b.condition ? ` — ${b.condition}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!isApplied && (
            <details className="rounded-lg border border-border-subtle bg-surface-subtle/40 p-3 text-xs">
              <summary className="cursor-pointer font-medium text-ink-primary">
                Confirm missing details (instant local rescore)
              </summary>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="block text-ink-secondary">Confirmed salary</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 4500"
                    className="w-full rounded border border-border-default bg-surface-default px-2 py-1 text-xs text-ink-primary"
                    value={salaryConfirm}
                    onChange={(e) => setSalaryConfirm(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-ink-secondary">Work arrangement</span>
                  <select
                    className="w-full rounded border border-border-default bg-surface-default px-2 py-1 text-xs text-ink-primary"
                    value={workArrangementConfirm}
                    onChange={(e) => setWorkArrangementConfirm(e.target.value)}
                  >
                    <option value="">Use extracted</option>
                    <option value="on_site">On-site</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="remote">Remote</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-ink-secondary">Daily office access</span>
                  <select
                    className="w-full rounded border border-border-default bg-surface-default px-2 py-1 text-xs text-ink-primary"
                    value={officeAccessConfirm}
                    onChange={(e) => setOfficeAccessConfirm(e.target.value)}
                  >
                    <option value="">Use extracted</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="unclear">Unclear</option>
                    <option value="not_applicable">N/A</option>
                  </select>
                </label>
              </div>
              <div className="mt-2.5">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleSaveConfirmedDetails()}>
                  Save &amp; recalculate
                </Button>
              </div>
            </details>
          )}

          {assessment.criteria && assessment.criteria.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                className="text-xs font-medium text-accent-ink hover:underline"
                onClick={() => setShowCriteria((v) => !v)}
              >
                {showCriteria ? "Hide" : "Show"} criterion evidence ({assessment.criteria.length})
              </button>
              {showCriteria && (
                <ul className="space-y-2">
                  {assessment.criteria.map((c) => (
                    <li key={c.id} className="rounded-md border border-border-subtle bg-surface-default p-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ink-primary">{c.name}</span>
                        <span className="text-[11px] text-ink-secondary">
                          {c.criterionType === "skill"
                            ? `${c.skillImportance ?? ""} · ${c.skillMatch ?? ""}`
                            : c.qualitativeFit ?? c.selectedOption ?? (c.numericValue !== null ? `${c.numericValue} ${c.numericUnit ?? ""}` : c.numericLow !== null && c.numericHigh !== null ? `${c.numericLow}–${c.numericHigh} ${c.numericUnit ?? ""}` : "evaluated")}
                        </span>
                      </div>
                      {c.postingEvidence && (
                        <p className="text-ink-secondary"><strong>Posting:</strong> {c.postingEvidence}</p>
                      )}
                      {c.profileEvidence && (
                        <p className="text-ink-muted"><strong>Profile:</strong> {c.profileEvidence}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
