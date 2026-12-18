import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  FIT_PRESETS,
  applyEssentialBonusRatio,
  computeEssentialBonusRatio,
  formatDecimalValue,
  parseDecimalInput,
  settingsToDraft,
  validateSettingsDraft,
  type MatchingSettings,
  type MatchingSettingsDraft,
  type MatchingSettingsEditableField,
} from "./matching.ts";
import { saveMatchingSettings } from "./matching-api.ts";

interface MatchingSettingsSectionProps {
  settings: MatchingSettings;
  busy: boolean;
  onSettingsSaved: (settings: MatchingSettings) => void;
  onSessionExpired: () => void;
}

function joinDescribedBy(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
}

export function MatchingSettingsSection({
  settings,
  busy,
  onSettingsSaved,
  onSessionExpired,
}: MatchingSettingsSectionProps) {
  const [draft, setDraft] = useState<MatchingSettingsDraft>(() => settingsToDraft(settings));
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<MatchingSettingsEditableField, string>>
  >({});
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  useEffect(() => {
    setDraft(settingsToDraft(settings));
    setFieldErrors({});
  }, [settings]);

  const parsedEssential = Number(draft.essentialSkillWeight);
  const parsedBonus = Number(draft.bonusSkillWeight);
  const currentRatio = computeEssentialBonusRatio(parsedEssential, parsedBonus);
  const sliderRatio =
    currentRatio !== null ? Math.max(0.5, Math.min(5, currentRatio)) : 2;

  function updateField(field: MatchingSettingsEditableField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((current) => ({ ...current, [field]: undefined }));
    }
  }

  function handleRatioSliderChange(rawRatio: string) {
    const ratioNum = Number(rawRatio);
    if (!Number.isFinite(ratioNum)) return;
    const bonusBase = Number.isFinite(parsedBonus) && parsedBonus > 0 ? parsedBonus : 1;
    const updated = applyEssentialBonusRatio(ratioNum, bonusBase);
    setDraft((current) => ({
      ...current,
      essentialSkillWeight: formatDecimalValue(updated.essentialSkillWeight),
      bonusSkillWeight: formatDecimalValue(updated.bonusSkillWeight),
    }));
    setFieldErrors((current) => ({
      ...current,
      essentialSkillWeight: undefined,
      bonusSkillWeight: undefined,
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateSettingsDraft(draft);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setStatusError(false);
    setStatusMessage("Saving matching settings…");

    try {
      const result = await saveMatchingSettings(validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onSettingsSaved(result.settings);
      setStatusError(false);
      setStatusMessage("Matching settings saved.");
    } catch {
      setStatusError(true);
      setStatusMessage("Could not save matching settings.");
    } finally {
      setSaving(false);
    }
  }

  const disabled = busy || saving;

  return (
    <section
      id="matching-settings-section"
      className="profile-section"
      aria-labelledby="matching-settings-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="matching-settings-heading">Scoring settings</h3>
          <p className="section-subtitle">
            Adjust category minimums, skill weights and credits, interest dimension weights, and practical fit rules.
          </p>
        </div>
      </div>

      <form className="profile-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <fieldset className="toggle-fieldset">
          <legend>Category score minimums (0.0 to 1.0)</legend>
          <p className="field-hint">
            Postings meeting all applicable category minimums qualify automatically when no review rule triggers.
          </p>
          <div className="field-grid matching-three-col">
            {(
              [
                { field: "skillsMinimum", id: "ms-skills-min", label: "Skills minimum" },
                { field: "interestsMinimum", id: "ms-interests-min", label: "Interests minimum" },
                { field: "practicalFitMinimum", id: "ms-practical-min", label: "Practical fit minimum" },
              ] as const
            ).map((item) => {
              const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
              const hintId = `${item.id}-presets`;
              return (
                <div className="field" key={item.field}>
                  <label htmlFor={item.id}>{item.label}</label>
                  <input
                    id={item.id}
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={draft[item.field]}
                    aria-invalid={fieldErrors[item.field] ? "true" : undefined}
                    aria-describedby={joinDescribedBy(hintId, errId)}
                    onChange={(event) => updateField(item.field, event.target.value)}
                    disabled={disabled}
                  />
                  <div id={hintId} className="preset-pill-row" role="group" aria-label={`${item.label} presets`}>
                    {FIT_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        className="filter-button small-button"
                        disabled={disabled}
                        onClick={() => updateField(item.field, formatDecimalValue(preset.minimum))}
                      >
                        {preset.label} ({formatDecimalValue(preset.minimum)})
                      </button>
                    ))}
                  </div>
                  {fieldErrors[item.field] && (
                    <p id={errId} className="field-error" role="alert">
                      {fieldErrors[item.field]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="toggle-fieldset">
          <legend>Skills weights and match credits</legend>
          <div className="slider-control-card">
            <div className="slider-header">
              <label htmlFor="ms-skill-ratio-slider">
                Essential-to-bonus weight ratio
              </label>
              <span className="badge">
                {currentRatio !== null ? `${formatDecimalValue(currentRatio)} : 1` : "Custom (bonus 0)"}
              </span>
            </div>
            <input
              id="ms-skill-ratio-slider"
              className="range-slider"
              type="range"
              min="0.5"
              max="5"
              step="0.1"
              value={sliderRatio}
              aria-valuetext={`${formatDecimalValue(sliderRatio)} to 1 essential to bonus weight ratio`}
              aria-describedby="ms-skill-ratio-hint"
              onChange={(event) => handleRatioSliderChange(event.target.value)}
              disabled={disabled}
            />
            <p id="ms-skill-ratio-hint" className="field-hint">
              Starts at 2.0 (essential requirements count twice as much as bonus skills). Adjust the slider or edit exact weights below.
            </p>
          </div>

          <div className="field-grid">
            <div className="field">
              <label htmlFor="ms-essential-weight">Essential skill weight</label>
              <input
                id="ms-essential-weight"
                type="number"
                min="0"
                max="1000"
                step="0.1"
                value={draft.essentialSkillWeight}
                aria-invalid={fieldErrors.essentialSkillWeight ? "true" : undefined}
                aria-describedby={fieldErrors.essentialSkillWeight ? "ms-essential-weight-error" : undefined}
                onChange={(event) => updateField("essentialSkillWeight", event.target.value)}
                disabled={disabled}
              />
              {fieldErrors.essentialSkillWeight && (
                <p id="ms-essential-weight-error" className="field-error" role="alert">
                  {fieldErrors.essentialSkillWeight}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="ms-bonus-weight">Bonus skill weight</label>
              <input
                id="ms-bonus-weight"
                type="number"
                min="0"
                max="1000"
                step="0.1"
                value={draft.bonusSkillWeight}
                aria-invalid={fieldErrors.bonusSkillWeight ? "true" : undefined}
                aria-describedby={fieldErrors.bonusSkillWeight ? "ms-bonus-weight-error" : undefined}
                onChange={(event) => updateField("bonusSkillWeight", event.target.value)}
                disabled={disabled}
              />
              {fieldErrors.bonusSkillWeight && (
                <p id="ms-bonus-weight-error" className="field-error" role="alert">
                  {fieldErrors.bonusSkillWeight}
                </p>
              )}
            </div>
          </div>

          <div className="field-grid matching-three-col">
            {(
              [
                { field: "skillFullCredit", id: "ms-full-credit", label: "Full match credit" },
                { field: "skillPartialCredit", id: "ms-partial-credit", label: "Partial match credit" },
                { field: "skillGapCredit", id: "ms-gap-credit", label: "Clear gap credit" },
              ] as const
            ).map((item) => {
              const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
              return (
                <div className="field" key={item.field}>
                  <label htmlFor={item.id}>{item.label}</label>
                  <input
                    id={item.id}
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={draft[item.field]}
                    aria-invalid={fieldErrors[item.field] ? "true" : undefined}
                    aria-describedby={errId}
                    onChange={(event) => updateField(item.field, event.target.value)}
                    disabled={disabled}
                  />
                  {fieldErrors[item.field] && (
                    <p id={errId} className="field-error" role="alert">
                      {fieldErrors[item.field]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="toggle-fieldset">
          <legend>Interests dimension weights and fit ratings</legend>
          <p className="field-hint">
            Dimension weights control how strongly each of the 4 interest pools contributes to the overall Interests score (0 excludes a dimension).
          </p>
          <div className="field-grid">
            {(
              [
                { field: "interestDayToDayWeight", id: "ms-dim-day", label: "Day-to-day work weight" },
                { field: "interestRoleWeight", id: "ms-dim-role", label: "Role weight" },
                { field: "interestCompanyAndTeamWeight", id: "ms-dim-company", label: "Company & team weight" },
                { field: "interestIndustryWeight", id: "ms-dim-industry", label: "Industry weight" },
              ] as const
            ).map((item) => {
              const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
              return (
                <div className="field" key={item.field}>
                  <label htmlFor={item.id}>{item.label}</label>
                  <input
                    id={item.id}
                    type="number"
                    min="0"
                    max="1000"
                    step="0.1"
                    value={draft[item.field]}
                    aria-invalid={fieldErrors[item.field] ? "true" : undefined}
                    aria-describedby={errId}
                    onChange={(event) => updateField(item.field, event.target.value)}
                    disabled={disabled}
                  />
                  {fieldErrors[item.field] && (
                    <p id={errId} className="field-error" role="alert">
                      {fieldErrors[item.field]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="field-grid matching-three-col">
            {(
              [
                { field: "interestClearFitRating", id: "ms-clear-fit", label: "Clear fit rating" },
                { field: "interestPartialFitRating", id: "ms-partial-fit", label: "Partial fit rating" },
                { field: "interestMismatchRating", id: "ms-mismatch-fit", label: "Clear mismatch rating" },
              ] as const
            ).map((item) => {
              const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
              return (
                <div className="field" key={item.field}>
                  <label htmlFor={item.id}>{item.label}</label>
                  <input
                    id={item.id}
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={draft[item.field]}
                    aria-invalid={fieldErrors[item.field] ? "true" : undefined}
                    aria-describedby={errId}
                    onChange={(event) => updateField(item.field, event.target.value)}
                    disabled={disabled}
                  />
                  {fieldErrors[item.field] && (
                    <p id={errId} className="field-error" role="alert">
                      {fieldErrors[item.field]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="toggle-fieldset">
          <legend>Practical fit: Benefits mode and hybrid office-access policy</legend>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="ms-benefits-mode">Benefits mode</label>
              <select
                id="ms-benefits-mode"
                value={draft.benefitsMode}
                onChange={(event) => {
                  const nextMode = event.target.value === "weighted" ? "weighted" : "capped_bonus";
                  setDraft((current) => ({
                    ...current,
                    benefitsMode: nextMode,
                    benefitsMaxBonus:
                      nextMode === "weighted" &&
                      !parseDecimalInput(current.benefitsMaxBonus, {
                        min: 0,
                        max: 0.5,
                        fieldLabel: "Benefits max bonus",
                      }).ok
                        ? formatDecimalValue(settings.benefitsMaxBonus)
                        : current.benefitsMaxBonus,
                    practicalCoreWeight:
                      nextMode === "capped_bonus" &&
                      !parseDecimalInput(current.practicalCoreWeight, {
                        min: 0,
                        max: 1000,
                        fieldLabel: "Core practical weight",
                      }).ok
                        ? formatDecimalValue(settings.practicalCoreWeight)
                        : current.practicalCoreWeight,
                    practicalBenefitsWeight:
                      nextMode === "capped_bonus" &&
                      !parseDecimalInput(current.practicalBenefitsWeight, {
                        min: 0,
                        max: 1000,
                        fieldLabel: "Benefits weight",
                      }).ok
                        ? formatDecimalValue(settings.practicalBenefitsWeight)
                        : current.practicalBenefitsWeight,
                  }));
                  setFieldErrors((current) => ({
                    ...current,
                    benefitsMaxBonus: nextMode === "weighted" ? undefined : current.benefitsMaxBonus,
                    practicalCoreWeight: nextMode === "capped_bonus" ? undefined : current.practicalCoreWeight,
                    practicalBenefitsWeight:
                      nextMode === "capped_bonus" ? undefined : current.practicalBenefitsWeight,
                  }));
                }}
                disabled={disabled}
              >
                <option value="capped_bonus">Capped bonus (adds optional bonus up to max)</option>
                <option value="weighted">Weighted sub-dimension (core + benefits weights)</option>
              </select>
              <p className="field-hint">
                {draft.benefitsMode === "capped_bonus"
                  ? "Unmentioned perks contribute 0 bonus and never trigger Needs review."
                  : "Unmentioned perks rate 0.0 unless a posting hints at unstated perks (marked Unknown)."}
              </p>
            </div>

            {draft.benefitsMode === "capped_bonus" ? (
              <div className="field">
                <label htmlFor="ms-benefits-max-bonus">Benefits max bonus (0.0 to 0.5)</label>
                <input
                  id="ms-benefits-max-bonus"
                  type="number"
                  min="0"
                  max="0.5"
                  step="0.05"
                  value={draft.benefitsMaxBonus}
                  aria-invalid={fieldErrors.benefitsMaxBonus ? "true" : undefined}
                  aria-describedby={fieldErrors.benefitsMaxBonus ? "ms-benefits-max-bonus-error" : undefined}
                  onChange={(event) => updateField("benefitsMaxBonus", event.target.value)}
                  disabled={disabled}
                />
                {fieldErrors.benefitsMaxBonus && (
                  <p id="ms-benefits-max-bonus-error" className="field-error" role="alert">
                    {fieldErrors.benefitsMaxBonus}
                  </p>
                )}
              </div>
            ) : (
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="ms-practical-core-weight">Core practical weight</label>
                  <input
                    id="ms-practical-core-weight"
                    type="number"
                    min="0"
                    max="1000"
                    step="0.05"
                    value={draft.practicalCoreWeight}
                    aria-invalid={fieldErrors.practicalCoreWeight ? "true" : undefined}
                    aria-describedby={fieldErrors.practicalCoreWeight ? "ms-practical-core-weight-error" : undefined}
                    onChange={(event) => updateField("practicalCoreWeight", event.target.value)}
                    disabled={disabled}
                  />
                  {fieldErrors.practicalCoreWeight && (
                    <p id="ms-practical-core-weight-error" className="field-error" role="alert">
                      {fieldErrors.practicalCoreWeight}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="ms-practical-benefits-weight">Benefits weight</label>
                  <input
                    id="ms-practical-benefits-weight"
                    type="number"
                    min="0"
                    max="1000"
                    step="0.05"
                    value={draft.practicalBenefitsWeight}
                    aria-invalid={fieldErrors.practicalBenefitsWeight ? "true" : undefined}
                    aria-describedby={fieldErrors.practicalBenefitsWeight ? "ms-practical-benefits-weight-error" : undefined}
                    onChange={(event) => updateField("practicalBenefitsWeight", event.target.value)}
                    disabled={disabled}
                  />
                  {fieldErrors.practicalBenefitsWeight && (
                    <p id="ms-practical-benefits-weight-error" className="field-error" role="alert">
                      {fieldErrors.practicalBenefitsWeight}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="ms-hybrid-policy">
              When you prefer on-site work and a hybrid posting leaves daily office access unclear
            </label>
            <select
              id="ms-hybrid-policy"
              value={draft.unclearHybridOfficePolicy}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  unclearHybridOfficePolicy: event.target.value === "pass" ? "pass" : "needs_review",
                }))
              }
              disabled={disabled}
            >
              <option value="needs_review">Needs review — flag posting to confirm daily office access</option>
              <option value="pass">Pass — score work arrangement 1.0 and explain the assumption</option>
            </select>
          </div>
        </fieldset>

        <div className="form-actions">
          <div className="button-row">
            <button type="submit" className="primary-button" disabled={disabled}>
              {saving ? "Saving…" : "Save matching settings"}
            </button>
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
        </div>
      </form>
    </section>
  );
}
