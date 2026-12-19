import { useMemo, useState } from "react";
import type { FormEvent } from "react";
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
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<PreferenceDraft>(() => createDefaultPreferenceDraft("day_to_day"));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PreferenceDraftField, string>>>({});
  const [weightConflicts, setWeightConflicts] = useState<WeightConflict[]>([]);
  const [saving, setSaving] = useState(false);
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

  const visiblePreferences = useMemo(
    () =>
      poolFilter === "all"
        ? preferences
        : preferences.filter((pref) => pref.pool === poolFilter),
    [poolFilter, preferences],
  );

  const isPracticalPool = draft.pool === "core_practical" || draft.pool === "benefits";
  const disabled = busy || saving || deletingId !== null;

  function resetForm(nextPool: ScoringPool = poolFilter === "all" ? "day_to_day" : poolFilter) {
    setEditingId(null);
    setDraft(createDefaultPreferenceDraft(nextPool));
    setFieldErrors({});
    setWeightConflicts([]);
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

  function handleEdit(pref: PreferenceRecord) {
    setEditingId(pref.id);
    setDraft(preferenceToDraft(pref));
    setFieldErrors({});
    setWeightConflicts([]);
    setStatusMessage("");
    setStatusError(false);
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
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setStatusError(false);
    setStatusMessage(editingId === null ? "Adding preference…" : "Saving preference…");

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
        setStatusError(true);
        setStatusMessage("That preference no longer exists.");
        resetForm();
        return;
      }
      if (result.status === "duplicate-conflict") {
        setFieldErrors((current) => ({ ...current, label: result.message }));
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      if (result.status === "weight-conflict") {
        setWeightConflicts(result.conflicts);
        setFieldErrors((current) => ({
          ...current,
          multiplier: "Adjust multiplier to resolve the pool weight conflict below.",
        }));
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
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
      resetForm(result.preference.pool);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not save preference.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(pref: PreferenceRecord) {
    setDeletingId(pref.id);
    setStatusError(false);
    setStatusMessage(`Removing "${pref.label}"…`);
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
        resetForm();
      }
      setStatusMessage(`Removed "${pref.label}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not remove preference.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section
      id="matching-preferences-section"
      className="profile-section"
      aria-labelledby="matching-preferences-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="matching-preferences-heading">Custom preferences across all 6 scoring pools</h3>
          <p className="section-subtitle">
            Add unlimited preferences across the four Interests pools and two Practical fit pools. Mild preferences (0.5 / -0.5) cannot outweigh strong preferences (1.0 / -1.0) in the same pool and direction.
          </p>
        </div>
      </div>

      <div className="filter-group" role="group" aria-label="Filter preferences by scoring pool">
        <button
          type="button"
          className={poolFilter === "all" ? "filter-button filter-button-active" : "filter-button"}
          onClick={() => setPoolFilter("all")}
        >
          All pools ({preferences.length})
        </button>
        {SCORING_POOLS.map((pool) => (
          <button
            key={pool}
            type="button"
            className={poolFilter === pool ? "filter-button filter-button-active" : "filter-button"}
            onClick={() => setPoolFilter(pool)}
          >
            {POOL_META[pool].label} ({poolCounts[pool]})
          </button>
        ))}
      </div>

      {poolFilter !== "all" && (
        <p className="field-hint">
          <strong>{POOL_META[poolFilter].label}:</strong> {POOL_META[poolFilter].description}{" "}
          Examples: {POOL_META[poolFilter].examples}.
        </p>
      )}

      <form className="inline-card-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <h4>{editingId === null ? "Add custom preference" : "Edit preference"}</h4>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="pref-pool">Scoring pool</label>
            <select
              id="pref-pool"
              value={draft.pool}
              onChange={(event) => handlePoolChange(event.target.value as ScoringPool)}
              disabled={disabled}
            >
              {SCORING_POOLS.map((pool) => (
                <option key={pool} value={pool}>
                  {POOL_META[pool].label} ({POOL_META[pool].category === "interests" ? "Interests" : "Practical fit"})
                </option>
              ))}
            </select>
            <p className="field-hint">{POOL_META[draft.pool].description}</p>
          </div>

          <div className="field">
            <label htmlFor="pref-label">Preference label</label>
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
            />
            {fieldErrors.label && (
              <p id="pref-label-error" className="field-error" role="alert">
                {fieldErrors.label}
              </p>
            )}
          </div>
        </div>

        <fieldset className="checkbox-group">
          <legend>Preference level</legend>
          <div className="scale-option-grid">
            {PREFERENCE_SCALE_OPTIONS.map((opt) => {
              const checked =
                draft.status === "decided" && Number(draft.preferenceValue) === opt.value;
              return (
                <label
                  key={opt.value}
                  className={checked ? "scale-choice scale-choice-selected" : "scale-choice"}
                >
                  <input
                    type="radio"
                    name="pref-scale"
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
                    <strong>{opt.label}</strong> ({formatDecimalValue(opt.value)})
                  </span>
                </label>
              );
            })}
            <label
              className={
                draft.status === "unsure"
                  ? "scale-choice scale-choice-selected"
                  : "scale-choice"
              }
            >
              <input
                type="radio"
                name="pref-scale"
                checked={draft.status === "unsure"}
                disabled={disabled}
                onChange={() => {
                  setDraft((current) => ({ ...current, status: "unsure" }));
                  setFieldErrors((current) => ({ ...current, preferenceValue: undefined }));
                }}
              />
              <span>
                <strong>I&apos;m not sure yet</strong> (flag for review if decisive)
              </span>
            </label>
          </div>
          {fieldErrors.preferenceValue && (
            <p className="field-error" role="alert">
              {fieldErrors.preferenceValue}
            </p>
          )}
        </fieldset>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="pref-multiplier">Weight multiplier (0 to 1000)</label>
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
            />
            <p id="pref-multiplier-hint" className="field-hint">
              {computeEffectiveWeightLabel(draft)}
            </p>
            {fieldErrors.multiplier && (
              <p id="pref-multiplier-error" className="field-error" role="alert">
                {fieldErrors.multiplier}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="pref-value-type">Evaluation type</label>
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
            >
              <option value="qualitative">Qualitative (Clear / Partial / Mismatch)</option>
              {isPracticalPool && (
                <option value="numeric_range">Numeric target &amp; zero-score cutoff</option>
              )}
              {isPracticalPool && (
                <option value="categorical">Categorical option ratings (0.0 to 1.0)</option>
              )}
            </select>
            {!isPracticalPool && (
              <p className="field-hint">Interests pools use qualitative ratings.</p>
            )}
            {fieldErrors.valueType && (
              <p id="pref-value-type-error" className="field-error" role="alert">
                {fieldErrors.valueType}
              </p>
            )}
          </div>
        </div>

        {draft.valueType === "numeric_range" && isPracticalPool && (
          <div className="field-grid matching-three-col">
            <div className="field">
              <label htmlFor="pref-target-value">Preferred target (scores 1.0)</label>
              <input
                id="pref-target-value"
                type="number"
                min="0"
                step="any"
                value={draft.targetValue}
                aria-invalid={fieldErrors.targetValue ? "true" : undefined}
                aria-describedby={fieldErrors.targetValue ? "pref-target-error" : undefined}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, targetValue: event.target.value }));
                  if (fieldErrors.targetValue) {
                    setFieldErrors((current) => ({ ...current, targetValue: undefined }));
                  }
                }}
                disabled={disabled}
              />
              {fieldErrors.targetValue && (
                <p id="pref-target-error" className="field-error" role="alert">
                  {fieldErrors.targetValue}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="pref-zero-value">Zero-score cutoff (scores 0.0)</label>
              <input
                id="pref-zero-value"
                type="number"
                min="0"
                step="any"
                value={draft.zeroScoreValue}
                aria-invalid={fieldErrors.zeroScoreValue ? "true" : undefined}
                aria-describedby={fieldErrors.zeroScoreValue ? "pref-zero-error" : undefined}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, zeroScoreValue: event.target.value }));
                  if (fieldErrors.zeroScoreValue) {
                    setFieldErrors((current) => ({ ...current, zeroScoreValue: undefined }));
                  }
                }}
                disabled={disabled}
              />
              {fieldErrors.zeroScoreValue && (
                <p id="pref-zero-error" className="field-error" role="alert">
                  {fieldErrors.zeroScoreValue}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="pref-numeric-unit">Unit (optional)</label>
              <input
                id="pref-numeric-unit"
                type="text"
                maxLength={40}
                placeholder="e.g. EUR/month or minutes"
                value={draft.numericUnit}
                aria-invalid={fieldErrors.numericUnit ? "true" : undefined}
                aria-describedby={fieldErrors.numericUnit ? "pref-unit-error" : undefined}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, numericUnit: event.target.value }))
                }
                disabled={disabled}
              />
              {fieldErrors.numericUnit && (
                <p id="pref-unit-error" className="field-error" role="alert">
                  {fieldErrors.numericUnit}
                </p>
              )}
            </div>
          </div>
        )}

        {draft.valueType === "categorical" && isPracticalPool && (
          <fieldset className="toggle-fieldset">
            <legend>Categorical option ratings (0.0 to 1.0)</legend>
            {draft.categoryRatingRows.map((row, idx) => (
              <div className="categorical-row" key={idx}>
                <div className="field">
                  <label htmlFor={`cat-key-${idx}`}>Option key</label>
                  <input
                    id={`cat-key-${idx}`}
                    type="text"
                    placeholder="e.g. remote, hybrid, on_site"
                    value={row.key}
                    onChange={(event) => updateCategoryRow(idx, "key", event.target.value)}
                    disabled={disabled}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`cat-rating-${idx}`}>Rating (0.0–1.0)</label>
                  <input
                    id={`cat-rating-${idx}`}
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={row.rating}
                    onChange={(event) => updateCategoryRow(idx, "rating", event.target.value)}
                    disabled={disabled}
                  />
                </div>
                <button
                  type="button"
                  className="secondary-button small-button danger-button"
                  disabled={disabled || draft.categoryRatingRows.length <= 1}
                  onClick={() => removeCategoryRow(idx)}
                >
                  Remove
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="secondary-button small-button"
                disabled={disabled || draft.categoryRatingRows.length >= 32}
                onClick={addCategoryRow}
              >
                Add option
              </button>
            </div>
            {fieldErrors.categoryRatings && (
              <p className="field-error" role="alert">
                {fieldErrors.categoryRatings}
              </p>
            )}
          </fieldset>
        )}

        <div className="field">
          <label htmlFor="pref-notes">Notes (optional)</label>
          <textarea
            id="pref-notes"
            maxLength={500}
            value={draft.notes}
            aria-invalid={fieldErrors.notes ? "true" : undefined}
            aria-describedby={fieldErrors.notes ? "pref-notes-error" : undefined}
            onChange={(event) =>
              setDraft((current) => ({ ...current, notes: event.target.value }))
            }
            disabled={disabled}
          />
          {fieldErrors.notes && (
            <p id="pref-notes-error" className="field-error" role="alert">
              {fieldErrors.notes}
            </p>
          )}
        </div>

        {weightConflicts.length > 0 && (
          <div className="conflict-alert-box" role="alert">
            <h5>Pool weight rule conflict (409)</h5>
            <ul className="conflict-list">
              {weightConflicts.map((conflict, index) => (
                <li key={`${conflict.pool}-${conflict.direction}-${index}`}>
                  <p>{formatWeightConflictMessage(conflict)}</p>
                  <button
                    type="button"
                    className="secondary-button small-button"
                    onClick={() => {
                      setDraft((current) => ({
                        ...current,
                        multiplier: formatDecimalValue(conflict.maxAllowedMultiplier),
                      }));
                      setWeightConflicts([]);
                      setFieldErrors((current) => ({ ...current, multiplier: undefined }));
                    }}
                  >
                    Use max allowed multiplier ({formatDecimalValue(conflict.maxAllowedMultiplier)})
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="button-row">
          <button type="submit" className="primary-button" disabled={disabled}>
            {saving ? "Saving…" : editingId === null ? "Add preference" : "Update preference"}
          </button>
          {editingId !== null && (
            <button
              type="button"
              className="secondary-button"
              disabled={disabled}
              onClick={() => resetForm()}
            >
              Cancel edit
            </button>
          )}
        </div>

        {statusMessage !== "" && (
          <p
            role={statusError ? "alert" : "status"}
            aria-live="polite"
            className={statusError ? "status-message status-error" : "status-message"}
          >
            {statusMessage}
          </p>
        )}
      </form>

      {visiblePreferences.length === 0 ? (
        <p className="empty-state">
          No preferences saved in this view yet. Add one above or run the guided setup interview.
        </p>
      ) : (
        <ul className="profile-list">
          {visiblePreferences.map((pref) => (
            <li key={pref.id} className="profile-item">
              <div className="profile-item-row">
                <div className="profile-item-main">
                  <div className="profile-item-title-row">
                    <strong>{pref.label}</strong>
                    <span className="badge">{POOL_META[pref.pool].label}</span>
                    <span
                      className={
                        pref.status === "unsure"
                          ? "badge badge-unconfirmed"
                          : "badge badge-confirmed"
                      }
                    >
                      {pref.status === "unsure" ? "Unsure" : "Decided"}
                    </span>
                    <span className="badge">{sourceLabels[pref.source]}</span>
                  </div>
                  <p className="profile-item-meta">{summarizePreferenceInput(pref)}</p>
                  {pref.notes && <p className="profile-item-body">{pref.notes}</p>}
                </div>
                <div className="button-row">
                  <button
                    type="button"
                    className="secondary-button small-button"
                    disabled={disabled}
                    onClick={() => handleEdit(pref)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="secondary-button small-button danger-button"
                    disabled={disabled}
                    onClick={() => void handleDelete(pref)}
                  >
                    {deletingId === pref.id ? "Removing…" : "Delete"}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
