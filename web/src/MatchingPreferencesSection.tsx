import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  HelpCircle,
  Minus,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge, type BadgeVariant } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { CollapsibleGroup } from "./components/ui/CollapsibleGroup.tsx";
import { Drawer } from "./components/ui/Drawer.tsx";
import { EmptyState } from "./components/ui/EmptyState.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import {
  POOL_META,
  PREFERENCE_SCALE_OPTIONS,
  SCORING_POOLS,
  createDefaultPreferenceDraft,
  formatDecimalValue,
  formatWeightConflictMessage,
  preferenceToDraft,
  summarizePreferenceInput,
  validatePreferenceDraft,
  type PreferenceDraft,
  type PreferenceDraftField,
  type PreferenceRecord,
  type ScoringPool,
  type WeightConflict,
} from "./matching.ts";
import {
  createMatchingPreference,
  deleteMatchingPreference,
  updateMatchingPreference,
} from "./matching-api.ts";

interface MatchingPreferencesSectionProps {
  preferences: PreferenceRecord[];
  busy: boolean;
  onPreferenceCreated: (created: PreferenceRecord) => void;
  onPreferenceUpdated: (updated: PreferenceRecord) => void;
  onPreferenceDeleted: (id: number) => void;
  onSessionExpired: () => void;
}

const sourceLabels: Record<PreferenceRecord["source"], string> = {
  manual: "Manual",
  interview: "Interview",
  posting_followup: "Posting follow-up",
};

function getDirectionBadge(pref: PreferenceRecord): {
  label: string;
  variant: BadgeVariant;
  icon: "plus" | "minus" | "unsure" | "neutral";
} {
  if (pref.status === "unsure") {
    return { label: "Unsure", variant: "warning", icon: "unsure" };
  }
  const value = pref.preferenceValue ?? 0;
  if (value === 1) return { label: "Strongly prefer", variant: "positive", icon: "plus" };
  if (value === 0.5) return { label: "Prefer", variant: "positive", icon: "plus" };
  if (value === -0.5) return { label: "Avoid", variant: "danger", icon: "minus" };
  if (value === -1) return { label: "Strongly avoid", variant: "danger", icon: "minus" };
  return { label: "Neutral", variant: "neutral", icon: "neutral" };
}

function computeEffectiveWeightLabel(draft: PreferenceDraft): string {
  if (draft.status === "unsure") {
    return "Excluded from decided weight sum until clarified (marked Unknown).";
  }
  const scale = Number(draft.preferenceValue);
  const mult = Number(draft.multiplier);
  if (!Number.isFinite(scale) || !Number.isFinite(mult) || scale === 0 || mult === 0) {
    return "Excluded from scoring (0 weight).";
  }
  const effective = Math.round(scale * mult * 10_000) / 10_000;
  return `Effective signed weight: ${effective > 0 ? `+${effective}` : String(effective)}`;
}

export function MatchingPreferencesSection({
  preferences,
  busy,
  onPreferenceCreated,
  onPreferenceUpdated,
  onPreferenceDeleted,
  onSessionExpired,
}: MatchingPreferencesSectionProps) {
  const [poolFilter, setPoolFilter] = useState<ScoringPool | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<PreferenceDraft>(() =>
    createDefaultPreferenceDraft("day_to_day"),
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PreferenceDraftField, string>>>({});
  const [weightConflicts, setWeightConflicts] = useState<WeightConflict[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  const poolCounts = useMemo(() => {
    const counts: Record<ScoringPool, number> = {
      day_to_day: 0,
      role: 0,
      company_and_team: 0,
      industry: 0,
      core_practical: 0,
      benefits: 0,
    };
    for (const pref of preferences) {
      counts[pref.pool] += 1;
    }
    return counts;
  }, [preferences]);

  const visiblePreferences = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return preferences.filter((pref) => {
      if (poolFilter !== "all" && pref.pool !== poolFilter) return false;
      if (needle !== "") {
        const hay = `${pref.label} ${pref.notes ?? ""} ${POOL_META[pref.pool].label}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [poolFilter, preferences, searchQuery]);

  const groupedPreferences = useMemo(() => {
    const byPool = new Map<ScoringPool, PreferenceRecord[]>();
    for (const pref of visiblePreferences) {
      const list = byPool.get(pref.pool);
      if (list) list.push(pref);
      else byPool.set(pref.pool, [pref]);
    }
    return SCORING_POOLS.map((pool) => ({
      pool,
      meta: POOL_META[pool],
      items: byPool.get(pool) ?? [],
    })).filter((group) => group.items.length > 0);
  }, [visiblePreferences]);

  const isPracticalPool = draft.pool === "core_practical" || draft.pool === "benefits";
  const disabled = busy || saving || deletingId !== null;

  function openAddDrawer() {
    setEditingId(null);
    setDraft(createDefaultPreferenceDraft(poolFilter === "all" ? "day_to_day" : poolFilter));
    setFieldErrors({});
    setWeightConflicts([]);
    setFormError("");
    setDrawerOpen(true);
  }

  function openEditDrawer(pref: PreferenceRecord) {
    setEditingId(pref.id);
    setDraft(preferenceToDraft(pref));
    setFieldErrors({});
    setWeightConflicts([]);
    setFormError("");
    setDrawerOpen(true);
  }

  function closeDrawer() {
    if (saving) return;
    setDrawerOpen(false);
    setEditingId(null);
    setFieldErrors({});
    setWeightConflicts([]);
    setFormError("");
  }

  function handlePoolChange(nextPool: ScoringPool) {
    setDraft((current) => ({
      ...current,
      pool: nextPool,
      valueType:
        nextPool === "core_practical" || nextPool === "benefits"
          ? current.valueType
          : "qualitative",
    }));
    setFieldErrors((current) => ({ ...current, pool: undefined, valueType: undefined }));
    setWeightConflicts([]);
  }

  function updateCategoryRow(index: number, field: "key" | "rating", value: string) {
    setDraft((current) => ({
      ...current,
      categoryRatingRows: current.categoryRatingRows.map((row, idx) =>
        idx === index ? { ...row, [field]: value } : row,
      ),
    }));
    if (fieldErrors.categoryRatings) {
      setFieldErrors((current) => ({ ...current, categoryRatings: undefined }));
    }
  }

  function addCategoryRow() {
    setDraft((current) => ({
      ...current,
      categoryRatingRows: [...current.categoryRatingRows, { key: "", rating: "0.5" }],
    }));
  }

  function removeCategoryRow(index: number) {
    setDraft((current) => ({
      ...current,
      categoryRatingRows: current.categoryRatingRows.filter((_, idx) => idx !== index),
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWeightConflicts([]);

    const validation = validatePreferenceDraft(draft);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      setFormError(validation.error);
      return;
    }

    setFieldErrors({});
    setFormError("");
    setSaving(true);

    try {
      const result =
        editingId === null
          ? await createMatchingPreference(validation.value)
          : await updateMatchingPreference(editingId, validation.value);

      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        setDrawerOpen(false);
        setEditingId(null);
        setStatusError(true);
        setStatusMessage("That preference no longer exists.");
        return;
      }
      if (result.status === "duplicate-conflict") {
        setFieldErrors((current) => ({ ...current, label: result.message }));
        setFormError(result.message);
        return;
      }
      if (result.status === "weight-conflict") {
        setWeightConflicts(result.conflicts);
        setFieldErrors((current) => ({
          ...current,
          multiplier: "Adjust multiplier to resolve the pool weight conflict below.",
        }));
        setFormError(result.message);
        return;
      }
      if (result.status === "validation-error") {
        setFormError(result.message);
        return;
      }

      if (result.status === "created") {
        onPreferenceCreated(result.preference);
        setStatusMessage(`Added "${result.preference.label}".`);
      } else {
        onPreferenceUpdated(result.preference);
        setStatusMessage(`Updated "${result.preference.label}".`);
      }
      setStatusError(false);
      setDrawerOpen(false);
      setEditingId(null);
    } catch {
      setFormError("Could not save preference.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(pref: PreferenceRecord) {
    setDeletingId(pref.id);
    setStatusError(false);
    try {
      const result = await deleteMatchingPreference(pref.id);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onPreferenceDeleted(pref.id);
        setStatusMessage("Preference was already removed.");
        return;
      }
      onPreferenceDeleted(pref.id);
      if (editingId === pref.id) {
        setDrawerOpen(false);
        setEditingId(null);
      }
      setStatusMessage(`Removed "${pref.label}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not remove preference.");
    } finally {
      setDeletingId(null);
    }
  }

  const formId = "preference-drawer-form";

  return (
    <div id="matching-preferences-section" className="space-y-4">
      {statusMessage !== "" && (
        <AlertBanner
          variant={statusError ? "error" : "success"}
          actions={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dismiss message"
              onClick={() => setStatusMessage("")}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          }
        >
          {statusMessage}
        </AlertBanner>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search preferences…"
            aria-label="Search preferences"
            className="h-8 w-56 rounded-lg border border-border-strong bg-surface-card pl-8 pr-3 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
          />
        </div>
        <Button variant="primary" size="sm" disabled={disabled} onClick={openAddDrawer}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add preference
        </Button>
      </div>

      {/* Pool filter chips */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter preferences by scoring pool">
        <button
          type="button"
          onClick={() => setPoolFilter("all")}
          className={[
            "tabular-nums rounded-full border px-3 py-1 text-xs font-medium transition-colors",
            poolFilter === "all"
              ? "border-accent-border bg-accent-soft text-accent-ink"
              : "border-border-subtle bg-surface-card text-ink-secondary hover:border-border-strong hover:text-ink-primary",
          ].join(" ")}
        >
          All pools ({preferences.length})
        </button>
        {SCORING_POOLS.map((pool) => (
          <button
            key={pool}
            type="button"
            onClick={() => setPoolFilter(pool)}
            className={[
              "tabular-nums rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              poolFilter === pool
                ? "border-accent-border bg-accent-soft text-accent-ink"
                : "border-border-subtle bg-surface-card text-ink-secondary hover:border-border-strong hover:text-ink-primary",
            ].join(" ")}
          >
            {POOL_META[pool].label} ({poolCounts[pool]})
          </button>
        ))}
      </div>

      {poolFilter !== "all" && (
        <p className="text-xs text-ink-secondary">
          <span className="font-medium text-ink-primary">{POOL_META[poolFilter].label}:</span>{" "}
          {POOL_META[poolFilter].description} Examples: {POOL_META[poolFilter].examples}.
        </p>
      )}

      {/* Preferences grouped by scoring pool */}
      {visiblePreferences.length === 0 ? (
        <EmptyState
          icon={<SlidersHorizontal className="h-5 w-5" aria-hidden="true" />}
          title={
            preferences.length === 0
              ? "No custom preferences saved yet"
              : "No matching preferences"
          }
          description={
            preferences.length === 0
              ? "Add preferences manually or run the Guided interview to populate your scoring pools."
              : "Try another pool filter or search term."
          }
          action={
            preferences.length === 0 ? (
              <Button variant="primary" size="sm" disabled={disabled} onClick={openAddDrawer}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add your first preference
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {groupedPreferences.map((group) => (
            <CollapsibleGroup
              key={group.pool}
              title={group.meta.label}
              subtitle={group.meta.description}
              count={group.items.length}
              categoryBadge={{
                label: group.meta.category === "interests" ? "Interests" : "Practical fit",
                variant: group.meta.category === "interests" ? "accent" : "neutral",
              }}
              defaultExpanded
            >
              <ul className="space-y-2.5">
                {group.items.map((pref) => {
                  const dir = getDirectionBadge(pref);
                  return (
                    <li
                      key={pref.id}
                      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm font-semibold text-ink-primary">
                            {pref.label}
                          </strong>
                          <Badge variant={dir.variant}>
                            {dir.icon === "plus" && <Plus className="h-3 w-3" aria-hidden="true" />}
                            {dir.icon === "minus" && (
                              <Minus className="h-3 w-3" aria-hidden="true" />
                            )}
                            {dir.icon === "unsure" && (
                              <HelpCircle className="h-3 w-3" aria-hidden="true" />
                            )}
                            {dir.label}
                          </Badge>
                          <Badge variant="neutral">{sourceLabels[pref.source]}</Badge>
                        </div>
                        <p className="tabular-nums text-xs text-ink-secondary">
                          {summarizePreferenceInput(pref)}
                        </p>
                        {pref.notes && (
                          <p className="text-xs leading-relaxed text-ink-muted">{pref.notes}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${pref.label}`}
                          title="Edit"
                          disabled={disabled}
                          onClick={() => openEditDrawer(pref)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${pref.label}`}
                          title="Delete"
                          disabled={disabled}
                          onClick={() => void handleDelete(pref)}
                          className="text-danger-ink hover:bg-danger-soft"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CollapsibleGroup>
          ))}
        </div>
      )}

      {/* Add / Edit Preference Drawer */}
      <Drawer
        open={drawerOpen}
        title={editingId === null ? "Add custom preference" : "Edit preference"}
        subtitle="Mild preferences (0.5 / -0.5) cannot outweigh strong preferences (1.0 / -1.0) in the same pool and direction."
        onClose={closeDrawer}
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" disabled={saving} onClick={closeDrawer}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={saving}
              disabled={busy}
            >
              {saving
                ? "Saving…"
                : editingId === null
                  ? "Add preference"
                  : "Update preference"}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
        >
          {formError !== "" && <AlertBanner variant="error">{formError}</AlertBanner>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="pref-pool"
              label="Scoring pool"
              hint={POOL_META[draft.pool].description}
            >
              <select
                id="pref-pool"
                value={draft.pool}
                onChange={(event) => handlePoolChange(event.target.value as ScoringPool)}
                disabled={disabled}
                className={inputClassName(Boolean(fieldErrors.pool))}
              >
                {SCORING_POOLS.map((pool) => (
                  <option key={pool} value={pool}>
                    {POOL_META[pool].label} (
                    {POOL_META[pool].category === "interests" ? "Interests" : "Practical fit"})
                  </option>
                ))}
              </select>
            </Field>

            <Field
              htmlFor="pref-label"
              label="Preference label"
              error={fieldErrors.label}
              errorId="pref-label-error"
            >
              <input
                id="pref-label"
                type="text"
                value={draft.label}
                maxLength={160}
                placeholder={`e.g. ${POOL_META[draft.pool].examples.split(",")[0]}`}
                aria-invalid={fieldErrors.label ? "true" : undefined}
                aria-describedby={fieldErrors.label ? "pref-label-error" : undefined}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, label: event.target.value }));
                  if (fieldErrors.label) {
                    setFieldErrors((current) => ({ ...current, label: undefined }));
                  }
                }}
                disabled={disabled}
                required
                className={inputClassName(Boolean(fieldErrors.label))}
              />
            </Field>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-ink-primary">Preference level</legend>
            <div className="flex flex-wrap gap-1.5">
              {PREFERENCE_SCALE_OPTIONS.map((opt) => {
                const checked =
                  draft.status === "decided" && Number(draft.preferenceValue) === opt.value;
                const activeStyle =
                  opt.value > 0
                    ? "border-positive-border bg-positive-soft text-positive-ink"
                    : opt.value < 0
                      ? "border-danger-border bg-danger-soft text-danger-ink"
                      : "border-accent-border bg-accent-soft text-accent-ink";
                return (
                  <label
                    key={opt.value}
                    className={[
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
                      checked
                        ? activeStyle
                        : "border-border-strong bg-surface-card text-ink-secondary hover:text-ink-primary",
                    ].join(" ")}
                  >
                    <input
                      type="radio"
                      name="pref-scale"
                      className="sr-only"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => {
                        setDraft((current) => ({
                          ...current,
                          status: "decided",
                          preferenceValue: String(opt.value),
                        }));
                        setFieldErrors((current) => ({ ...current, preferenceValue: undefined }));
                      }}
                    />
                    <span>
                      {opt.label}{" "}
                      <span className="tabular-nums opacity-75">
                        ({formatDecimalValue(opt.value)})
                      </span>
                    </span>
                  </label>
                );
              })}

              <label
                className={[
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
                  draft.status === "unsure"
                    ? "border-warning-border bg-warning-soft text-warning-ink"
                    : "border-border-strong bg-surface-card text-ink-secondary hover:text-ink-primary",
                ].join(" ")}
              >
                <input
                  type="radio"
                  name="pref-scale"
                  className="sr-only"
                  checked={draft.status === "unsure"}
                  disabled={disabled}
                  onChange={() => {
                    setDraft((current) => ({ ...current, status: "unsure" }));
                    setFieldErrors((current) => ({ ...current, preferenceValue: undefined }));
                  }}
                />
                <span>I&apos;m not sure yet</span>
              </label>
            </div>
            {fieldErrors.preferenceValue && (
              <p className="text-xs font-medium text-danger-ink" role="alert">
                {fieldErrors.preferenceValue}
              </p>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="pref-multiplier"
              label="Weight multiplier (0 to 1000)"
              hint={computeEffectiveWeightLabel(draft)}
              hintId="pref-multiplier-hint"
              error={fieldErrors.multiplier}
              errorId="pref-multiplier-error"
            >
              <input
                id="pref-multiplier"
                type="number"
                min="0"
                max="1000"
                step="0.1"
                value={draft.multiplier}
                aria-invalid={fieldErrors.multiplier ? "true" : undefined}
                aria-describedby={
                  fieldErrors.multiplier
                    ? "pref-multiplier-hint pref-multiplier-error"
                    : "pref-multiplier-hint"
                }
                onChange={(event) => {
                  setDraft((current) => ({ ...current, multiplier: event.target.value }));
                  setWeightConflicts([]);
                  if (fieldErrors.multiplier) {
                    setFieldErrors((current) => ({ ...current, multiplier: undefined }));
                  }
                }}
                disabled={disabled}
                className={inputClassName(Boolean(fieldErrors.multiplier), "tabular-nums")}
              />
            </Field>

            <Field
              htmlFor="pref-value-type"
              label="Evaluation type"
              hint={!isPracticalPool ? "Interests pools use qualitative ratings." : undefined}
              error={fieldErrors.valueType}
              errorId="pref-value-type-error"
            >
              <select
                id="pref-value-type"
                value={draft.valueType}
                disabled={disabled || !isPracticalPool}
                aria-invalid={fieldErrors.valueType ? "true" : undefined}
                aria-describedby={fieldErrors.valueType ? "pref-value-type-error" : undefined}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    valueType: event.target.value as PreferenceDraft["valueType"],
                  }))
                }
                className={inputClassName(Boolean(fieldErrors.valueType))}
              >
                <option value="qualitative">Qualitative (Clear / Partial / Mismatch)</option>
                {isPracticalPool && (
                  <option value="numeric_range">Numeric target &amp; zero-score cutoff</option>
                )}
                {isPracticalPool && (
                  <option value="categorical">Categorical option ratings (0.0 to 1.0)</option>
                )}
              </select>
            </Field>
          </div>

          {draft.valueType === "numeric_range" && isPracticalPool && (
            <div className="grid gap-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4 sm:grid-cols-3">
              <Field htmlFor="pref-target-value" label="Target (1.0)" error={fieldErrors.targetValue}>
                <input
                  id="pref-target-value"
                  type="number"
                  min="0"
                  step="any"
                  value={draft.targetValue}
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, targetValue: event.target.value }));
                    if (fieldErrors.targetValue) {
                      setFieldErrors((current) => ({ ...current, targetValue: undefined }));
                    }
                  }}
                  disabled={disabled}
                  className={inputClassName(Boolean(fieldErrors.targetValue), "tabular-nums")}
                />
              </Field>
              <Field htmlFor="pref-zero-value" label="Zero cutoff (0.0)" error={fieldErrors.zeroScoreValue}>
                <input
                  id="pref-zero-value"
                  type="number"
                  min="0"
                  step="any"
                  value={draft.zeroScoreValue}
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, zeroScoreValue: event.target.value }));
                    if (fieldErrors.zeroScoreValue) {
                      setFieldErrors((current) => ({ ...current, zeroScoreValue: undefined }));
                    }
                  }}
                  disabled={disabled}
                  className={inputClassName(Boolean(fieldErrors.zeroScoreValue), "tabular-nums")}
                />
              </Field>
              <Field htmlFor="pref-numeric-unit" label="Unit (optional)" error={fieldErrors.numericUnit}>
                <input
                  id="pref-numeric-unit"
                  type="text"
                  maxLength={40}
                  placeholder="EUR/month"
                  value={draft.numericUnit}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, numericUnit: event.target.value }))
                  }
                  disabled={disabled}
                  className={inputClassName(Boolean(fieldErrors.numericUnit))}
                />
              </Field>
            </div>
          )}

          {draft.valueType === "categorical" && isPracticalPool && (
            <fieldset className="space-y-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
              <legend className="px-1 text-sm font-medium text-ink-primary">
                Categorical option ratings (0.0 to 1.0)
              </legend>
              {draft.categoryRatingRows.map((row, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-end">
                  <Field htmlFor={`cat-key-${idx}`} label="Option key">
                    <input
                      id={`cat-key-${idx}`}
                      type="text"
                      placeholder="remote, hybrid, on_site"
                      value={row.key}
                      onChange={(event) => updateCategoryRow(idx, "key", event.target.value)}
                      disabled={disabled}
                      className={inputClassName(false)}
                    />
                  </Field>
                  <Field htmlFor={`cat-rating-${idx}`} label="Rating (0.0–1.0)">
                    <input
                      id={`cat-rating-${idx}`}
                      type="number"
                      min="0"
                      max="1"
                      step="0.05"
                      value={row.rating}
                      onChange={(event) => updateCategoryRow(idx, "rating", event.target.value)}
                      disabled={disabled}
                      className={inputClassName(false, "tabular-nums")}
                    />
                  </Field>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={disabled || draft.categoryRatingRows.length <= 1}
                    onClick={() => removeCategoryRow(idx)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button
                variant="secondary"
                size="sm"
                disabled={disabled || draft.categoryRatingRows.length >= 32}
                onClick={addCategoryRow}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add option
              </Button>
              {fieldErrors.categoryRatings && (
                <p className="text-xs font-medium text-danger-ink" role="alert">
                  {fieldErrors.categoryRatings}
                </p>
              )}
            </fieldset>
          )}

          <Field
            htmlFor="pref-notes"
            label="Notes (optional)"
            error={fieldErrors.notes}
            errorId="pref-notes-error"
          >
            <textarea
              id="pref-notes"
              rows={3}
              maxLength={500}
              value={draft.notes}
              aria-invalid={fieldErrors.notes ? "true" : undefined}
              aria-describedby={fieldErrors.notes ? "pref-notes-error" : undefined}
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
              disabled={disabled}
              className={inputClassName(Boolean(fieldErrors.notes), "resize-y")}
            />
          </Field>

          {weightConflicts.length > 0 && (
            <AlertBanner variant="error" title="Pool weight rule conflict (409)">
              <ul className="mt-2 space-y-2">
                {weightConflicts.map((conflict, index) => (
                  <li key={`${conflict.pool}-${conflict.direction}-${index}`} className="space-y-1.5">
                    <p>{formatWeightConflictMessage(conflict)}</p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setDraft((current) => ({
                          ...current,
                          multiplier: formatDecimalValue(conflict.maxAllowedMultiplier),
                        }));
                        setWeightConflicts([]);
                        setFieldErrors((current) => ({ ...current, multiplier: undefined }));
                      }}
                    >
                      Use max allowed multiplier (
                      {formatDecimalValue(conflict.maxAllowedMultiplier)})
                    </Button>
                  </li>
                ))}
              </ul>
            </AlertBanner>
          )}
        </form>
      </Drawer>
    </div>
  );
}
