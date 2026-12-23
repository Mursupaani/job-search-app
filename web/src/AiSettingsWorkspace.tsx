import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  cancelAiRequestApi,
  confirmAiRequestDispatch,
  createGatewayTestRequest,
  fetchAiLogs,
  fetchAiRequest,
  fetchAiSettings,
  resolveAiRequestSpansApi,
  saveAiSettings,
  sendAiRequestPreview,
  updateAiPreviewPrompt,
  type AiRequestState,
  type AiSettingsResponse,
  type CurrencyCode,
} from "./ai-api.ts";
import type { AiTab } from "./hash-nav.ts";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import { Tabs } from "./components/ui/Tabs.tsx";

const ACTIVE_ATTEMPT_STORAGE_KEY = "job-search-active-ai-attempt";

export interface AiSettingsWorkspaceProps {
  activeTab: AiTab;
  busy: boolean;
  onSelectTab: (tab: AiTab) => void;
  onSessionExpired: () => void;
}

function readSavedAttemptId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_ATTEMPT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSavedAttemptId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ATTEMPT_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_ATTEMPT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function formatHelsinkiTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Helsinki",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AiSettingsWorkspace({
  activeTab,
  busy,
  onSelectTab,
  onSessionExpired,
}: AiSettingsWorkspaceProps) {
  const [data, setData] = useState<AiSettingsResponse | null>(null);
  const [logs, setLogs] = useState<AiRequestState[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  // Editable settings form state
  const [assessmentModel, setAssessmentModel] = useState("");
  const [draftingModel, setDraftingModel] = useState("");
  const [previewBeforeSend, setPreviewBeforeSend] = useState(false);
  const [autoReassessOnProfileChange, setAutoReassessOnProfileChange] = useState(false);
  const [monthlyTokenLimit, setMonthlyTokenLimit] = useState("");
  const [capEnabled, setCapEnabled] = useState(false);
  const [capAmount, setCapAmount] = useState("");
  const [capCurrency, setCapCurrency] = useState<CurrencyCode>("EUR");

  // Gateway test state
  const [testModel, setTestModel] = useState("");
  const [testPrompt, setTestPrompt] = useState("Reply with one short sentence confirming the connection works.");
  const [testMaxTokens, setTestMaxTokens] = useState("32");
  const [includeProfile, setIncludeProfile] = useState(false);
  const [activeRequest, setActiveRequest] = useState<AiRequestState | null>(null);
  const [editPreviewDraft, setEditPreviewDraft] = useState("");
  const [editingPreview, setEditingPreview] = useState(false);
  const [spanEditText, setSpanEditText] = useState("");
  const [confirmNonce, setConfirmNonce] = useState<string | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    const result = await fetchAiSettings();
    if (result.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (result.status !== "ok") {
      setIsError(true);
      setMessage(result.status === "error" ? result.message : "Could not load AI settings.");
      setLoading(false);
      return;
    }
    const payload = result.data;
    setData(payload);
    setAssessmentModel(payload.settings.assessmentModel ?? "");
    setDraftingModel(payload.settings.draftingModel ?? "");
    setPreviewBeforeSend(payload.settings.previewBeforeSend);
    setAutoReassessOnProfileChange(payload.settings.autoReassessOnProfileChange === true);
    setMonthlyTokenLimit(payload.settings.monthlyTokenLimit ?? "");
    setCapEnabled(payload.settings.monthlySpendingCapAmount !== null);
    setCapAmount(payload.settings.monthlySpendingCapAmount ?? "");
    setCapCurrency(payload.settings.monthlySpendingCapCurrency ?? "EUR");
    setTestModel((current) => current || payload.settings.assessmentModel || payload.models[0]?.modelId || "");
    setLoading(false);
  }, [onSessionExpired]);

  const loadLogs = useCallback(async () => {
    const result = await fetchAiLogs();
    if (result.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (result.status === "ok") {
      setLogs(result.data.logs);
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (activeTab === "logs") {
      void loadLogs();
    }
  }, [activeTab, loadLogs]);

  // Reload any pending attempt across browser/server restarts
  useEffect(() => {
    const savedId = readSavedAttemptId();
    if (!savedId) return;
    void fetchAiRequest(savedId).then((res) => {
      if (res.status === "ok") {
        setActiveRequest(res.data.request);
        setEditPreviewDraft(res.data.request.redactedPreview?.promptText ?? "");
      } else if (res.status === "error" && res.httpStatus === 404) {
        writeSavedAttemptId(null);
      }
    });
  }, []);

  const pricedIds = new Set(data?.models.map((m) => m.modelId) ?? []);
  const selectedModels = [assessmentModel, draftingModel].filter((m) => m.trim() !== "");
  const missingPricingModels = [...new Set(selectedModels.filter((m) => !pricedIds.has(m)))];
  const canEnableCap = missingPricingModels.length === 0;

  async function handleSaveSettings(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setIsError(false);

    const outcome = await saveAiSettings({
      assessmentModel: assessmentModel.trim() || null,
      draftingModel: draftingModel.trim() || null,
      previewBeforeSend,
      autoReassessOnProfileChange,
      monthlyTokenLimit: monthlyTokenLimit.trim() || null,
      monthlySpendingCapAmount: capEnabled ? capAmount.trim() || null : null,
      monthlySpendingCapCurrency: capEnabled ? capCurrency : null,
    });
    setSaving(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not save AI settings.");
      return;
    }
    setMessage("AI settings saved.");
    setIsError(false);
    await loadSettings();
  }

  function syncActiveRequest(next: AiRequestState) {
    setActiveRequest(next);
    setEditPreviewDraft(next.redactedPreview?.promptText ?? "");
    const pending =
      next.status === "needs_clean_excerpt" ||
      next.status === "awaiting_preview" ||
      next.status === "awaiting_confirm" ||
      next.status === "confirmed" ||
      next.status === "queued_budget" ||
      next.status === "queued_pricing" ||
      next.status === "queued_fx";
    writeSavedAttemptId(pending ? next.attemptId : null);
    if (next.confirmNonce) {
      setConfirmNonce(next.confirmNonce);
    }
    const firstSpan = next.uncertainSpans?.[0];
    setSpanEditText(firstSpan ? firstSpan.suggestedReplacement : "");
  }

  async function handleStartTest(event: FormEvent) {
    event.preventDefault();
    setGatewayBusy(true);
    setMessage("");
    setIsError(false);
    setConfirmNonce(null);
    setEditingPreview(false);

    const outcome = await createGatewayTestRequest({
      modelId: testModel.trim(),
      promptText: testPrompt,
      maxOutputTokens: Number(testMaxTokens) || 32,
      includeConfirmedProfile: includeProfile,
    });
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not start gateway test.");
      return;
    }
    syncActiveRequest(outcome.data.request);
    void loadSettings();
  }

  async function handleResolveSpan(action: "edit" | "remove" | "keep_safe") {
    const span = activeRequest?.uncertainSpans?.[0];
    if (!activeRequest || !span) return;
    setGatewayBusy(true);
    setMessage("");
    setIsError(false);
    const outcome = await resolveAiRequestSpansApi(activeRequest.attemptId, [
      {
        spanId: span.id,
        action,
        replacement: action === "edit" ? spanEditText : undefined,
      },
    ]);
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not resolve span.");
      return;
    }
    syncActiveRequest(outcome.data.request);
    void loadSettings();
  }

  async function handleSavePreviewEdit() {
    if (!activeRequest) return;
    setGatewayBusy(true);
    setMessage("");
    setIsError(false);
    const outcome = await updateAiPreviewPrompt(activeRequest.attemptId, editPreviewDraft);
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not update preview.");
      return;
    }
    setConfirmNonce(null);
    setEditingPreview(false);
    syncActiveRequest(outcome.data.request);
  }

  async function handleSendStep() {
    if (!activeRequest) return;
    setGatewayBusy(true);
    setMessage("");
    setIsError(false);
    const outcome = await sendAiRequestPreview(activeRequest.attemptId);
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not initiate confirmation.");
      return;
    }
    syncActiveRequest(outcome.data.request);
  }

  async function handleConfirmDispatch() {
    if (!activeRequest || !activeRequest.payloadHashHex || !confirmNonce) return;
    setGatewayBusy(true);
    setMessage("");
    setIsError(false);
    const outcome = await confirmAiRequestDispatch(
      activeRequest.attemptId,
      activeRequest.payloadHashHex,
      confirmNonce,
    );
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status !== "ok") {
      setIsError(true);
      setMessage(outcome.status === "error" ? outcome.message : "Could not confirm request.");
      return;
    }
    setConfirmNonce(null);
    syncActiveRequest(outcome.data.request);
    void loadSettings();
  }

  async function handleCancelAttempt() {
    if (!activeRequest) return;
    setGatewayBusy(true);
    const outcome = await cancelAiRequestApi(activeRequest.attemptId);
    setGatewayBusy(false);
    if (outcome.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (outcome.status === "ok") {
      setConfirmNonce(null);
      setEditingPreview(false);
      syncActiveRequest(outcome.data.request);
      void loadSettings();
    }
  }

  const currentSpan = activeRequest?.uncertainSpans?.[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">AI settings</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage Gemini models, request preview &amp; redaction, and monthly limits.
          </p>
        </div>
        {data && (
          <Badge variant={data.appStatus.geminiKeyConfigured ? "positive" : "warning"}>
            {data.appStatus.geminiKeyConfigured ? "Gemini key configured" : "Gemini key not set"}
          </Badge>
        )}
      </div>

      <AlertBanner variant="info" title="Google Gemini Paid Tier privacy">
        Requests are sent with <code>store: false</code> and project request logging disabled.
        Under Paid Services terms, data is not used for model training; separate abuse-monitoring
        logs can retain content for up to 55 days. Never use the Free Tier with real personal data.
      </AlertBanner>

      {message !== "" && (
        <AlertBanner variant={isError ? "error" : "success"}>{message}</AlertBanner>
      )}

      <Tabs
        ariaLabel="AI settings sections"
        idPrefix="ai"
        activeTab={activeTab}
        onSelect={onSelectTab}
        tabs={[
          { id: "settings", label: "Settings & limits" },
          { id: "gateway", label: "Test gateway" },
          { id: "logs", label: "Usage log (30 days)" },
        ]}
      />

      {loading && <p className="text-sm text-ink-secondary">Loading AI settings…</p>}

      {!loading && data && activeTab === "settings" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5 rounded-xl border border-border-subtle bg-surface-card p-5 lg:col-span-2">
            <h2 className="text-base font-semibold text-ink-primary">Models &amp; safeguards</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field htmlFor="ai-assessment-model" label="Assessment model">
                <select
                  id="ai-assessment-model"
                  value={assessmentModel}
                  onChange={(e) => setAssessmentModel(e.target.value)}
                  className={inputClassName()}
                >
                  <option value="">Not selected</option>
                  {data.models.map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {m.displayName} ({m.modelId})
                    </option>
                  ))}
                </select>
                {assessmentModel && pricedIds.has(assessmentModel) && (
                  <p className="mt-1 text-xs text-ink-muted">
                    Prices verified {formatHelsinkiTime(data.models.find((m) => m.modelId === assessmentModel)!.verifiedAt)}
                  </p>
                )}
              </Field>

              <Field htmlFor="ai-drafting-model" label="Drafting & cross-check model">
                <select
                  id="ai-drafting-model"
                  value={draftingModel}
                  onChange={(e) => setDraftingModel(e.target.value)}
                  className={inputClassName()}
                >
                  <option value="">Not selected</option>
                  {data.models.map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {m.displayName} ({m.modelId})
                    </option>
                  ))}
                </select>
                {draftingModel && pricedIds.has(draftingModel) && (
                  <p className="mt-1 text-xs text-ink-muted">
                    Prices verified {formatHelsinkiTime(data.models.find((m) => m.modelId === draftingModel)!.verifiedAt)}
                  </p>
                )}
              </Field>
            </div>

            <label className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-subtle p-3.5 text-sm">
              <input
                type="checkbox"
                checked={previewBeforeSend}
                onChange={(e) => setPreviewBeforeSend(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                <span className="font-medium text-ink-primary">Preview AI requests before sending</span>
                <span className="mt-0.5 block text-xs text-ink-secondary">
                  Pauses every request after redaction so you can inspect the exact payload and complete Send → Confirm.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-subtle p-3.5 text-sm">
              <input
                type="checkbox"
                checked={autoReassessOnProfileChange}
                onChange={(e) => setAutoReassessOnProfileChange(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                <span className="font-medium text-ink-primary">Auto-reassess unapplied postings on profile change</span>
                <span className="mt-0.5 block text-xs text-ink-secondary">
                  Off by default. When off, confirmed profile/skill edits mark unapplied postings stale for manual reassessment. When on, edits coalesce into one AI reassessment per unapplied posting after a 15-second debounce.
                </span>
              </span>
            </label>

            <div className="space-y-4 border-t border-border-subtle pt-4">
              <h3 className="text-sm font-semibold text-ink-primary">Personal monthly limits</h3>
              <Field
                htmlFor="ai-monthly-token-limit"
                label="Monthly token limit"
                hint="Optional. Resets at midnight on the 1st of each month (Europe/Helsinki)."
              >
                <input
                  id="ai-monthly-token-limit"
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 500000"
                  value={monthlyTokenLimit}
                  onChange={(e) => setMonthlyTokenLimit(e.target.value)}
                  className={inputClassName()}
                />
              </Field>

              <div className="space-y-3 rounded-lg border border-border-subtle p-3.5">
                <label className="flex items-center gap-2.5 text-sm font-medium text-ink-primary">
                  <input
                    type="checkbox"
                    checked={capEnabled}
                    disabled={!canEnableCap && !capEnabled}
                    onChange={(e) => setCapEnabled(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  Enable monthly spending cap
                </label>

                {!canEnableCap && (
                  <AlertBanner variant="warning">
                    Spending cap disabled: pricing is missing for {missingPricingModels.join(", ")}.
                  </AlertBanner>
                )}

                {capEnabled && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field htmlFor="ai-cap-amount" label="Cap amount">
                      <input
                        id="ai-cap-amount"
                        type="text"
                        inputMode="decimal"
                        placeholder="e.g. 5.00"
                        value={capAmount}
                        onChange={(e) => setCapAmount(e.target.value)}
                        className={inputClassName()}
                      />
                    </Field>
                    <Field htmlFor="ai-cap-currency" label="Currency">
                      <select
                        id="ai-cap-currency"
                        value={capCurrency}
                        onChange={(e) => setCapCurrency(e.target.value as CurrencyCode)}
                        className={inputClassName()}
                      >
                        <option value="EUR">EUR</option>
                        <option value="USD">USD</option>
                      </select>
                    </Field>
                  </div>
                )}

                {capEnabled && capCurrency === "EUR" && !data.exchangeRate && (
                  <AlertBanner variant="warning">
                    Waiting for an exchange rate — EUR-capped requests will pause until the first ECB rate is fetched.
                  </AlertBanner>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving || busy}>
                {saving ? "Saving…" : "Save AI settings"}
              </Button>
            </div>
          </form>

          <aside className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5">
            <div>
              <h2 className="text-base font-semibold text-ink-primary">This month ({data.usage.billingMonth})</h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                Resets {formatHelsinkiTime(data.usage.nextResetIso)} (Europe/Helsinki)
              </p>
            </div>

            {data.usage.tokenUsageWarning90 && (
              <AlertBanner variant="warning">
                You have reached at least 90% of your monthly token limit.
              </AlertBanner>
            )}

            {data.usage.hasUnpricedRequests && (
              <AlertBanner variant="warning">
                Earlier requests this month did not have verified model prices recorded; estimated spending reflects priced requests only.
              </AlertBanner>
            )}

            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-ink-secondary">Confirmed tokens</dt>
                <dd className="font-medium text-ink-primary">{data.usage.confirmedTokens}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-secondary">Reserved / unconfirmed</dt>
                <dd className="font-medium text-ink-primary">{data.usage.reservedAndUnconfirmedTokens}</dd>
              </div>
              {data.usage.tokensRemaining !== null && (
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-secondary">Tokens remaining</dt>
                  <dd className="font-medium text-ink-primary">{data.usage.tokensRemaining}</dd>
                </div>
              )}
              <div className="flex justify-between gap-2 border-t border-border-subtle pt-2.5">
                <dt className="text-ink-secondary">Confirmed est. spend</dt>
                <dd className="font-medium text-ink-primary">
                  ${data.usage.confirmedUsd} / €{data.usage.confirmedEur}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-secondary">Reserved / unconfirmed</dt>
                <dd className="font-medium text-ink-primary">
                  ${data.usage.reservedAndUnconfirmedUsd} / €{data.usage.reservedAndUnconfirmedEur}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-secondary">Unconfirmed attempts</dt>
                <dd className="font-medium text-ink-primary">{data.usage.unconfirmedCount}</dd>
              </div>
            </dl>

            <div className="border-t border-border-subtle pt-3 text-xs text-ink-muted">
              {data.exchangeRate ? (
                <p>
                  ECB rate: 1 EUR = {data.exchangeRate.usdPerEur} USD (published {data.exchangeRate.rateDate})
                </p>
              ) : (
                <p>ECB USD/EUR rate: waiting for first fetch.</p>
              )}
              {data.appStatus.appMonthlySpendingCapAmount && (
                <p className="mt-1">
                  Shared app cap: {data.appStatus.appMonthlySpendingCapAmount} {data.appStatus.appMonthlySpendingCapCurrency}
                </p>
              )}
              <p className="mt-2">
                App limits are separate from Google AI Studio / Cloud billing limits.
              </p>
            </div>
          </aside>
        </div>
      )}

      {!loading && data && activeTab === "gateway" && (
        <div className="space-y-5">
          <form onSubmit={(e) => void handleStartTest(e)} className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5">
            <div>
              <h2 className="text-base font-semibold text-ink-primary">Bounded gateway test</h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Verifies redaction, the uncertain-span stepper, restart-safe Preview → Send → Confirm, <code>store: false</code>, and token accounting (max 64 output tokens).
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field htmlFor="gw-model" label="Model ID">
                <input
                  id="gw-model"
                  type="text"
                  list="gw-models-list"
                  value={testModel}
                  onChange={(e) => setTestModel(e.target.value)}
                  placeholder="gemini-2.5-flash"
                  className={inputClassName()}
                />
                <datalist id="gw-models-list">
                  {data.models.map((m) => (
                    <option key={m.modelId} value={m.modelId} />
                  ))}
                </datalist>
              </Field>
              <Field htmlFor="gw-max-tokens" label="Max output tokens (1–64)">
                <input
                  id="gw-max-tokens"
                  type="number"
                  min={1}
                  max={64}
                  value={testMaxTokens}
                  onChange={(e) => setTestMaxTokens(e.target.value)}
                  className={inputClassName()}
                />
              </Field>
            </div>

            <Field htmlFor="gw-prompt" label="Test prompt">
              <textarea
                id="gw-prompt"
                rows={4}
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
                className={inputClassName(false, "font-mono text-xs")}
              />
            </Field>

            <label className="flex items-center gap-2.5 text-sm text-ink-primary">
              <input
                type="checkbox"
                checked={includeProfile}
                onChange={(e) => setIncludeProfile(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Include confirmed career profile (allowlisted &amp; redacted — omits PII, employers, and project titles)
            </label>

            <div className="flex justify-end">
              <Button type="submit" disabled={gatewayBusy || !testModel.trim()}>
                {gatewayBusy ? "Preparing…" : "Prepare request"}
              </Button>
            </div>
          </form>

          {activeRequest && (
            <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-base font-semibold text-ink-primary">Request {activeRequest.attemptId.slice(0, 8)}</h3>
                  <Badge variant={activeRequest.status === "succeeded" ? "positive" : activeRequest.status === "unconfirmed" || activeRequest.status.startsWith("failed") ? "danger" : "warning"}>
                    {activeRequest.status}
                  </Badge>
                </div>
                <span className="text-xs text-ink-muted">Model: {activeRequest.modelId}</span>
              </div>

              {activeRequest.status === "needs_clean_excerpt" && currentSpan && (
                <div className="space-y-3 rounded-lg border border-warning-border bg-warning-soft p-4">
                  <p className="text-sm font-medium text-ink-primary">
                    Uncertain detail flagged ({activeRequest.uncertainSpans?.length ?? 1} remaining): {currentSpan.reason}
                  </p>
                  <p className="rounded bg-surface-card p-2.5 font-mono text-xs text-ink-primary">
                    {currentSpan.snippet}
                  </p>
                  <Field htmlFor="span-replacement" label={`Replacement text for "${currentSpan.text}"`}>
                    <input
                      id="span-replacement"
                      type="text"
                      value={spanEditText}
                      onChange={(e) => setSpanEditText(e.target.value)}
                      className={inputClassName()}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={gatewayBusy} onClick={() => void handleResolveSpan("edit")}>
                      Edit / replace
                    </Button>
                    <Button size="sm" variant="secondary" disabled={gatewayBusy} onClick={() => void handleResolveSpan("remove")}>
                      Remove
                    </Button>
                    <Button size="sm" variant="ghost" disabled={gatewayBusy} onClick={() => void handleResolveSpan("keep_safe")}>
                      Keep as safe
                    </Button>
                    <Button size="sm" variant="danger" disabled={gatewayBusy} onClick={() => void handleCancelAttempt()}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {(activeRequest.status === "awaiting_preview" || activeRequest.status === "awaiting_confirm") &&
                activeRequest.redactedPreview && (
                  <div className="space-y-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">
                      Exact redacted content to send (SHA-256: {activeRequest.payloadHashHex?.slice(0, 16)}…)
                    </p>
                    {editingPreview ? (
                      <div className="space-y-2">
                        <textarea
                          rows={6}
                          value={editPreviewDraft}
                          onChange={(e) => setEditPreviewDraft(e.target.value)}
                          className={inputClassName(false, "font-mono text-xs")}
                        />
                        <div className="flex gap-2">
                          <Button size="sm" disabled={gatewayBusy} onClick={() => void handleSavePreviewEdit()}>
                            Save updated preview
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditingPreview(false)}>
                            Cancel edit
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-subtle p-3.5 text-xs text-ink-primary">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-muted">
                          <span>Model: {activeRequest.redactedPreview.modelId}</span>
                          <span>Max output tokens: {activeRequest.redactedPreview.maxOutputTokens}</span>
                        </div>
                        {activeRequest.redactedPreview.systemInstruction && (
                          <div>
                            <p className="font-medium text-ink-secondary">System instruction</p>
                            <pre className="mt-0.5 whitespace-pre-wrap font-mono">
                              {activeRequest.redactedPreview.systemInstruction}
                            </pre>
                          </div>
                        )}
                        <div>
                          <p className="font-medium text-ink-secondary">Prompt</p>
                          <pre className="mt-0.5 max-h-72 overflow-auto whitespace-pre-wrap font-mono">
                            {activeRequest.redactedPreview.promptText}
                          </pre>
                        </div>
                      </div>
                    )}

                    {activeRequest.status === "awaiting_confirm" && !confirmNonce && (
                      <AlertBanner variant="warning">
                        Confirmation was interrupted (for example, by a reload or restart). Press Send again to authorize this exact preview.
                      </AlertBanner>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {activeRequest.status === "awaiting_preview" && (
                        <Button disabled={gatewayBusy} onClick={() => void handleSendStep()}>
                          Send
                        </Button>
                      )}
                      {activeRequest.status === "awaiting_confirm" && confirmNonce && (
                        <Button disabled={gatewayBusy} onClick={() => void handleConfirmDispatch()}>
                          Confirm
                        </Button>
                      )}
                      {activeRequest.status === "awaiting_confirm" && !confirmNonce && (
                        <Button disabled={gatewayBusy} onClick={() => void handleSendStep()}>
                          Send again
                        </Button>
                      )}
                      {!editingPreview && (
                        <Button variant="secondary" disabled={gatewayBusy} onClick={() => setEditingPreview(true)}>
                          Edit text
                        </Button>
                      )}
                      <Button variant="danger" disabled={gatewayBusy} onClick={() => void handleCancelAttempt()}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

              {activeRequest.status === "unconfirmed" && (
                <AlertBanner variant="error" title="Couldn't confirm completion">
                  This request may have been processed by Gemini, so its reservation remains counted against your limits until reset. Error code: {activeRequest.errorCode ?? "UNKNOWN"}.
                </AlertBanner>
              )}

              {activeRequest.status.startsWith("queued_") && (
                <AlertBanner variant="warning">
                  {activeRequest.blockReason === "missing_exchange_rate"
                    ? "Waiting for an exchange rate — EUR-capped requests pause until an ECB USD/EUR rate is cached."
                    : `Queued (${activeRequest.blockReason ?? activeRequest.status}). Raise the limit, configure pricing/rate, or wait for monthly reset.`}
                </AlertBanner>
              )}

              {activeRequest.status === "succeeded" && (
                <div className="space-y-2 rounded-lg border border-positive-border bg-positive-soft p-4 text-sm">
                  {activeRequest.responseText && (
                    <p className="font-medium text-ink-primary">{activeRequest.responseText}</p>
                  )}
                  <p className="text-xs text-ink-secondary">
                    Tokens: {activeRequest.totalTokens} total (prompt {activeRequest.promptTokens}, cached {activeRequest.cachedInputTokens}, output {activeRequest.outputTokens}, thinking {activeRequest.thinkingTokens}). Estimated cost: ${activeRequest.estimatedCostUsd ?? "unpriced"} / €{activeRequest.estimatedCostEur ?? "—"}.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {!loading && activeTab === "logs" && (
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-card">
          <table className="min-w-full divide-y divide-border-subtle text-sm">
            <thead className="bg-surface-subtle text-left text-xs uppercase text-ink-muted">
              <tr>
                <th className="px-4 py-2.5">Attempt</th>
                <th className="px-4 py-2.5">Task</th>
                <th className="px-4 py-2.5">Model</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Tokens</th>
                <th className="px-4 py-2.5">Est. USD / EUR</th>
                <th className="px-4 py-2.5">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-ink-secondary">
                    No AI requests logged yet. Logs contain operational metadata only and expire after 30 days.
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.attemptId}>
                    <td className="px-4 py-2.5 font-mono text-xs">{entry.attemptId.slice(0, 8)}</td>
                    <td className="px-4 py-2.5">{entry.taskType}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{entry.modelId}</td>
                    <td className="px-4 py-2.5">{entry.status}</td>
                    <td className="px-4 py-2.5">{entry.totalTokens ?? `${entry.reservedTokens} (res.)`}</td>
                    <td className="px-4 py-2.5">
                      {entry.estimatedCostUsd ? `$${entry.estimatedCostUsd}` : "—"} / {entry.estimatedCostEur ? `€${entry.estimatedCostEur}` : "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{entry.errorCode ?? entry.blockReason ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
