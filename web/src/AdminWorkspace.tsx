import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  clearAdminGeminiKey,
  deleteAdminModelPrice,
  fetchAdminAiOverview,
  fetchAdminAvailableModels,
  refreshAdminExchangeRate,
  saveAdminAppCap,
  saveAdminGeminiKey,
  saveAdminModelPrice,
  type AdminOverviewResponse,
  type CurrencyCode,
} from "./ai-api.ts";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";

export interface AdminWorkspaceProps {
  onSessionExpired: () => void;
}

export function AdminWorkspace({ onSessionExpired }: AdminWorkspaceProps) {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  // Key form
  const [newApiKey, setNewApiKey] = useState("");
  const [availableModels, setAvailableModels] = useState<Array<{ modelId: string; displayName: string }>>([]);

  // App cap form
  const [capEnabled, setCapEnabled] = useState(false);
  const [capAmount, setCapAmount] = useState("");
  const [capCurrency, setCapCurrency] = useState<CurrencyCode>("EUR");

  // Price form
  const [priceModelId, setPriceModelId] = useState("");
  const [priceDisplayName, setPriceDisplayName] = useState("");
  const [priceInput, setPriceInput] = useState("0.30");
  const [priceCached, setPriceCached] = useState("0.03");
  const [priceOutput, setPriceOutput] = useState("2.50");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminAiOverview();
    if (res.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (res.status !== "ok") {
      setIsError(true);
      setMessage(res.status === "forbidden" ? "Administrator access required." : res.message);
      setLoading(false);
      return;
    }
    setOverview(res.data);
    setCapEnabled(res.data.appStatus.appMonthlySpendingCapAmount !== null);
    setCapAmount(res.data.appStatus.appMonthlySpendingCapAmount ?? "");
    setCapCurrency(res.data.appStatus.appMonthlySpendingCapCurrency ?? "EUR");
    setLoading(false);
  }, [onSessionExpired]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleSaveKey(event: FormEvent) {
    event.preventDefault();
    const res = await saveAdminGeminiKey(newApiKey);
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status !== "ok") {
      setIsError(true);
      setMessage(res.status === "error" ? res.message : "Could not save Gemini API key.");
      return;
    }
    setNewApiKey("");
    setIsError(false);
    setMessage("Gemini API key encrypted and saved.");
    await loadOverview();
  }

  async function handleClearKey() {
    const res = await clearAdminGeminiKey();
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status === "ok") {
      setIsError(false);
      setMessage("Gemini API key removed from server.");
      await loadOverview();
    }
  }

  async function handleSaveCap(event: FormEvent) {
    event.preventDefault();
    const res = await saveAdminAppCap(
      capEnabled ? capAmount.trim() || null : null,
      capEnabled ? capCurrency : null,
    );
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status !== "ok") {
      setIsError(true);
      setMessage(res.status === "error" ? res.message : "Could not save app cap.");
      return;
    }
    setIsError(false);
    setMessage("App-wide spending cap updated.");
    await loadOverview();
  }

  async function handleFetchAvailableModels() {
    const res = await fetchAdminAvailableModels();
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status !== "ok") {
      setIsError(true);
      setMessage(res.status === "error" ? res.message : "Could not fetch Gemini models.");
      return;
    }
    setAvailableModels(res.data.models);
    setIsError(false);
    setMessage(`Loaded ${res.data.models.length} supported models from Gemini.`);
  }

  async function handleSavePrice(event: FormEvent) {
    event.preventDefault();
    const res = await saveAdminModelPrice(priceModelId.trim(), {
      displayName: priceDisplayName.trim() || priceModelId.trim(),
      inputUsdPerMillion: priceInput.trim(),
      cachedInputUsdPerMillion: priceCached.trim(),
      outputUsdPerMillion: priceOutput.trim(),
      supportsAssessment: true,
      supportsDrafting: true,
    });
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status !== "ok") {
      setIsError(true);
      setMessage(res.status === "error" ? res.message : "Could not save model price.");
      return;
    }
    setIsError(false);
    setMessage(`Saved pricing for ${priceModelId.trim()}.`);
    await loadOverview();
  }

  async function handleDeletePrice(modelId: string) {
    const res = await deleteAdminModelPrice(modelId);
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status === "ok") {
      await loadOverview();
    }
  }

  async function handleRefreshEcb() {
    const res = await refreshAdminExchangeRate();
    if (res.status === "unauthenticated") return onSessionExpired();
    if (res.status === "ok") {
      setIsError(res.data.status === "unavailable");
      setMessage(
        res.data.status === "updated"
          ? `ECB rate updated (${res.data.rate?.usdPerEur} USD/EUR).`
          : res.data.status === "fresh"
            ? "Cached ECB rate is already fresh."
            : "ECB API unavailable; keeping cached rate.",
      );
      await loadOverview();
    }
  }

  async function handleCopySettlement() {
    if (!overview) return;
    const lines = [
      `Month: ${overview.breakdown.billingMonth} (Europe/Helsinki)`,
      ...overview.breakdown.accounts.map(
        (a) =>
          `- ${a.username ?? `account-${a.accountId}`}: ${a.confirmedTokens} tokens, $${a.confirmedUsd} / €${a.confirmedEur} (unconfirmed: ${a.unconfirmedCount})`,
      ),
      `- Deleted accounts carryover: $${overview.breakdown.deletedAccountCarryover.confirmedUsd} / €${overview.breakdown.deletedAccountCarryover.confirmedEur} (reserved: $${overview.breakdown.deletedAccountCarryover.reservedUsd} / €${overview.breakdown.deletedAccountCarryover.reservedEur})`,
      `Totals: $${overview.breakdown.totals.confirmedUsd} / €${overview.breakdown.totals.confirmedEur}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setIsError(false);
      setMessage("Copied settlement summary to clipboard.");
    } catch {
      setIsError(true);
      setMessage("Could not copy summary to clipboard.");
    }
  }

  if (loading) {
    return <p className="text-sm text-ink-secondary">Loading admin settings…</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">Admin</h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Shared Gemini Paid Tier configuration, model pricing, app-wide spending cap, and monthly usage settlement.
        </p>
      </div>

      {message !== "" && (
        <AlertBanner variant={isError ? "error" : "success"}>{message}</AlertBanner>
      )}

      {overview && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink-primary">Gemini API key</h2>
              <Badge variant={overview.appStatus.geminiKeyConfigured ? "positive" : "warning"}>
                {overview.appStatus.geminiKeyConfigured ? "Encrypted & stored" : "Not configured"}
              </Badge>
            </div>
            {!overview.appStatus.encryptionKeyConfigured && (
              <AlertBanner variant="error">
                {overview.appStatus.encryptionKeyError ?? "AI_KEY_ENCRYPTION_KEY is not set in the server environment."}
              </AlertBanner>
            )}
            <p className="text-xs text-ink-secondary">
              Use a billing-enabled <strong>Paid Tier</strong> key only. Never use the Free Tier with real user data.
            </p>
            <form onSubmit={(e) => void handleSaveKey(e)} className="space-y-3">
              <Field htmlFor="admin-gemini-key" label="Rotate or set key">
                <input
                  id="admin-gemini-key"
                  type="password"
                  autoComplete="off"
                  placeholder="Paste Paid Tier Gemini API key"
                  value={newApiKey}
                  onChange={(e) => setNewApiKey(e.target.value)}
                  className={inputClassName()}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={!newApiKey.trim() || !overview.appStatus.encryptionKeyConfigured}>
                  Save encrypted key
                </Button>
                {overview.appStatus.geminiKeyConfigured && (
                  <Button type="button" variant="danger" onClick={() => void handleClearKey()}>
                    Clear key
                  </Button>
                )}
              </div>
            </form>
          </section>

          <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5">
            <h2 className="text-base font-semibold text-ink-primary">App-wide cap &amp; ECB rate</h2>
            <form onSubmit={(e) => void handleSaveCap(e)} className="space-y-3">
              <label className="flex items-center gap-2.5 text-sm font-medium text-ink-primary">
                <input
                  type="checkbox"
                  checked={capEnabled}
                  onChange={(e) => setCapEnabled(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                Enable shared monthly spending cap
              </label>
              {capEnabled && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field htmlFor="admin-cap-amount" label="Amount">
                    <input
                      id="admin-cap-amount"
                      type="text"
                      inputMode="decimal"
                      value={capAmount}
                      onChange={(e) => setCapAmount(e.target.value)}
                      className={inputClassName()}
                    />
                  </Field>
                  <Field htmlFor="admin-cap-currency" label="Currency">
                    <select
                      id="admin-cap-currency"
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
              <Button type="submit" size="sm">Save app cap</Button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4 text-sm">
              <div>
                <p className="font-medium text-ink-primary">ECB USD/EUR reference rate</p>
                <p className="text-xs text-ink-secondary">
                  {overview.exchangeRate
                    ? `1 EUR = ${overview.exchangeRate.usdPerEur} USD (published ${overview.exchangeRate.rateDate})`
                    : "No cached exchange rate yet."}
                </p>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleRefreshEcb()}>
                Refresh ECB rate
              </Button>
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink-primary">Model price table (USD per 1M tokens)</h2>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleFetchAvailableModels()}>
                Check live Gemini models
              </Button>
            </div>

            {availableModels.length > 0 && (
              <div className="flex flex-wrap gap-1.5 text-xs">
                {availableModels.slice(0, 16).map((m) => (
                  <button
                    key={m.modelId}
                    type="button"
                    onClick={() => {
                      setPriceModelId(m.modelId);
                      setPriceDisplayName(m.displayName);
                    }}
                    className="rounded-md border border-border-subtle bg-surface-subtle px-2 py-1 hover:bg-surface-card"
                  >
                    {m.modelId}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={(e) => void handleSavePrice(e)} className="grid gap-3 sm:grid-cols-6">
              <input
                type="text"
                placeholder="model-id"
                value={priceModelId}
                onChange={(e) => setPriceModelId(e.target.value)}
                className={inputClassName(false, "sm:col-span-2")}
              />
              <input
                type="text"
                placeholder="Display name"
                value={priceDisplayName}
                onChange={(e) => setPriceDisplayName(e.target.value)}
                className={inputClassName()}
              />
              <input
                type="text"
                placeholder="Input $"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                className={inputClassName()}
              />
              <input
                type="text"
                placeholder="Cached $"
                value={priceCached}
                onChange={(e) => setPriceCached(e.target.value)}
                className={inputClassName()}
              />
              <input
                type="text"
                placeholder="Output $"
                value={priceOutput}
                onChange={(e) => setPriceOutput(e.target.value)}
                className={inputClassName()}
              />
              <Button type="submit" size="sm" disabled={!priceModelId.trim()}>
                Save model price
              </Button>
            </form>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border-subtle text-sm">
                <thead className="text-left text-xs uppercase text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4">Model</th>
                    <th className="py-2 pr-4">Input</th>
                    <th className="py-2 pr-4">Cached</th>
                    <th className="py-2 pr-4">Output (incl. thinking)</th>
                    <th className="py-2 pr-4">Verified</th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {overview.models.map((m) => (
                    <tr key={m.modelId}>
                      <td className="py-2 pr-4 font-mono text-xs">{m.modelId}</td>
                      <td className="py-2 pr-4">${m.inputUsdPerMillion}</td>
                      <td className="py-2 pr-4">${m.cachedInputUsdPerMillion}</td>
                      <td className="py-2 pr-4">${m.outputUsdPerMillion}</td>
                      <td className="py-2 pr-4 text-xs text-ink-muted">{m.verifiedAt.slice(0, 10)}</td>
                      <td className="py-2 text-right">
                        <Button size="sm" variant="ghost" onClick={() => void handleDeletePrice(m.modelId)}>
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink-primary">
                Monthly usage breakdown ({overview.breakdown.billingMonth})
              </h2>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopySettlement()}>
                Copy settlement summary
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border-subtle text-sm">
                <thead className="text-left text-xs uppercase text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4">Account</th>
                    <th className="py-2 pr-4">Confirmed tokens</th>
                    <th className="py-2 pr-4">Confirmed USD / EUR</th>
                    <th className="py-2 pr-4">Reserved / unconfirmed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {overview.breakdown.accounts.map((a) => (
                    <tr key={a.accountId}>
                      <td className="py-2 pr-4">{a.username ?? `account-${a.accountId}`} ({a.role})</td>
                      <td className="py-2 pr-4">{a.confirmedTokens}</td>
                      <td className="py-2 pr-4">${a.confirmedUsd} / €{a.confirmedEur}</td>
                      <td className="py-2 pr-4">{a.reservedAndUnconfirmedTokens} ({a.unconfirmedCount} unc.)</td>
                    </tr>
                  ))}
                  <tr className="bg-surface-subtle/60">
                    <td className="py-2 pr-4 text-ink-secondary">Deleted accounts carryover</td>
                    <td className="py-2 pr-4">—</td>
                    <td className="py-2 pr-4">
                      ${overview.breakdown.deletedAccountCarryover.confirmedUsd} / €{overview.breakdown.deletedAccountCarryover.confirmedEur}
                    </td>
                    <td className="py-2 pr-4">
                      ${overview.breakdown.deletedAccountCarryover.reservedUsd} / €{overview.breakdown.deletedAccountCarryover.reservedEur}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
