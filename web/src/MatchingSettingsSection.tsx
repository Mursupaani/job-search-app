import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import { InfoPopover } from "./components/ui/InfoPopover.tsx";
import {
  FIT_PRESETS,
  WEIGHT_HELP,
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

const advancedFields: readonly MatchingSettingsEditableField[] = [
  "essentialSkillWeight",
  "bonusSkillWeight",
  "skillFullCredit",
  "skillPartialCredit",
  "skillGapCredit",
  "interestDayToDayWeight",
  "interestRoleWeight",
  "interestCompanyAndTeamWeight",
  "interestIndustryWeight",
  "interestClearFitRating",
  "interestPartialFitRating",
  "interestMismatchRating",
];

function joinDescribedBy(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
}

function settingsDraftsEqual(a: MatchingSettingsDraft, b: MatchingSettingsDraft): boolean {
  const keys = Object.keys(a) as Array<keyof MatchingSettingsDraft>;
  return keys.every((key) => a[key] === b[key]);
}

export function MatchingSettingsSection({
  settings,
  busy,
  onSettingsSaved,
  onSessionExpired,
}: MatchingSettingsSectionProps) {
  const baseline = useMemo(() => settingsToDraft(settings), [settings]);
  const [draft, setDraft] = useState<MatchingSettingsDraft>(baseline);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<MatchingSettingsEditableField, string>>
  >({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  useEffect(() => {
    setDraft(baseline);
    setFieldErrors({});
  }, [baseline]);

  const isDirty = !settingsDraftsEqual(draft, baseline);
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

  function handleReset() {
    setDraft(baseline);
    setFieldErrors({});
    setStatusMessage("");
    setStatusError(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateSettingsDraft(draft);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      if (advancedFields.some((field) => Boolean(validation.fieldErrors[field]))) {
        setAdvancedOpen(true);
      }
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    setStatusError(false);
    setStatusMessage("");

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
    <form
      id="matching-settings-section"
      className="space-y-5"
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
    >
      {statusMessage !== "" && (
        <AlertBanner variant={statusError ? "error" : "success"}>{statusMessage}</AlertBanner>
      )}

      {/* Category Minimums */}
      <section
        aria-labelledby="ms-minimums-heading"
        className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="ms-minimums-heading" className="text-base font-semibold text-ink-primary">
              Category score minimums
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Postings meeting all applicable minimums qualify automatically when no review rule triggers.
            </p>
          </div>
          {isDirty && <Badge variant="warning">Unsaved changes</Badge>}
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {(
            [
              { field: "skillsMinimum", id: "ms-skills-min", label: "Skills minimum" },
              { field: "interestsMinimum", id: "ms-interests-min", label: "Interests minimum" },
              {
                field: "practicalFitMinimum",
                id: "ms-practical-min",
                label: "Practical fit minimum",
              },
            ] as const
          ).map((item) => {
            const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
            const hintId = `${item.id}-presets`;
            const help = WEIGHT_HELP[item.field];
            const numericVal = Number(draft[item.field]);
            const sliderVal = Number.isFinite(numericVal)
              ? Math.max(0, Math.min(1, numericVal))
              : 0.7;

            return (
              <div
                key={item.field}
                className="space-y-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5">
                      <label htmlFor={item.id} className="text-sm font-medium text-ink-primary">
                        {item.label}
                      </label>
                      <InfoPopover
                        label={help.label}
                        details={help.details}
                        example={help.example}
                        align={item.field === "skillsMinimum" ? "left" : "right"}
                      />
                    </div>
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
                      className={inputClassName(
                        Boolean(fieldErrors[item.field]),
                        "tabular-nums !w-20 !py-1 !px-2 text-right",
                      )}
                    />
                  </div>
                  <p className="text-xs leading-relaxed text-ink-muted">{help.summary}</p>
                </div>

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={sliderVal}
                  aria-label={`${item.label} slider`}
                  onChange={(event) => updateField(item.field, event.target.value)}
                  disabled={disabled}
                  className="w-full cursor-pointer"
                />

                <div
                  id={hintId}
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={`${item.label} presets`}
                >
                  {FIT_PRESETS.map((preset) => {
                    const presetValue = formatDecimalValue(preset.minimum);
                    const active = Math.abs(numericVal - preset.minimum) < 0.0001;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        disabled={disabled}
                        onClick={() => updateField(item.field, presetValue)}
                        className={[
                          "tabular-nums rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                          active
                            ? "border-accent-border bg-accent-soft text-accent-ink"
                            : "border-border-strong bg-surface-card text-ink-secondary hover:text-ink-primary",
                        ].join(" ")}
                      >
                        {preset.label} {presetValue}
                      </button>
                    );
                  })}
                </div>

                {fieldErrors[item.field] && (
                  <p id={errId} role="alert" className="text-xs font-medium text-danger-ink">
                    {fieldErrors[item.field]}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Essential:Bonus Ratio & Practical Fit Rules */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section
          aria-labelledby="ms-ratio-heading"
          className="flex flex-col justify-between gap-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs sm:p-6"
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5">
                <h3 id="ms-ratio-heading" className="text-base font-semibold text-ink-primary">
                  Essential vs. bonus ratio
                </h3>
                <InfoPopover
                  label={WEIGHT_HELP.essentialBonusRatio.label}
                  details={WEIGHT_HELP.essentialBonusRatio.details}
                  example={WEIGHT_HELP.essentialBonusRatio.example}
                  align="left"
                />
              </div>
              <Badge variant="accent" className="tabular-nums">
                {currentRatio !== null
                  ? `${formatDecimalValue(currentRatio)} : 1`
                  : "Custom (bonus 0)"}
              </Badge>
            </div>
            <p className="text-xs text-ink-secondary">{WEIGHT_HELP.essentialBonusRatio.summary}</p>
          </div>

          <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
            <input
              id="ms-skill-ratio-slider"
              type="range"
              min="0.5"
              max="5"
              step="0.1"
              value={sliderRatio}
              aria-label="Essential-to-bonus weight ratio"
              aria-valuetext={`${formatDecimalValue(sliderRatio)} to 1 essential to bonus weight ratio`}
              onChange={(event) => handleRatioSliderChange(event.target.value)}
              disabled={disabled}
              className="w-full cursor-pointer"
            />
            <div className="flex justify-between text-[11px] text-ink-muted">
              <span>0.5 : 1</span>
              <span>2.0 : 1 (default)</span>
              <span>5.0 : 1</span>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="ms-practical-rules-heading"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs sm:p-6"
        >
          <div>
            <h3 id="ms-practical-rules-heading" className="text-base font-semibold text-ink-primary">
              Benefits &amp; hybrid office policy
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Control how perks and unclear hybrid office-access terms affect practical fit.
            </p>
          </div>

          <Field
            htmlFor="ms-benefits-mode"
            label="Benefits mode"
            labelAction={
              <InfoPopover
                label={WEIGHT_HELP.benefitsMode.label}
                details={WEIGHT_HELP.benefitsMode.details}
                example={WEIGHT_HELP.benefitsMode.example}
                align="left"
              />
            }
            hint={
              draft.benefitsMode === "capped_bonus"
                ? "Unmentioned perks contribute 0 bonus and never trigger Needs review."
                : "Unmentioned perks rate 0.0 unless a posting hints at unstated perks (marked Unknown)."
            }
          >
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
                  practicalCoreWeight:
                    nextMode === "capped_bonus" ? undefined : current.practicalCoreWeight,
                  practicalBenefitsWeight:
                    nextMode === "capped_bonus" ? undefined : current.practicalBenefitsWeight,
                }));
              }}
              disabled={disabled}
              className={inputClassName(false)}
            >
              <option value="capped_bonus">Capped bonus (adds optional bonus up to max)</option>
              <option value="weighted">Weighted sub-dimension (core + benefits weights)</option>
            </select>
          </Field>

          {draft.benefitsMode === "capped_bonus" ? (
            <Field
              htmlFor="ms-benefits-max-bonus"
              label="Benefits max bonus (0.0 to 0.5)"
              labelAction={
                <InfoPopover
                  label={WEIGHT_HELP.benefitsMaxBonus.label}
                  details={WEIGHT_HELP.benefitsMaxBonus.details}
                  example={WEIGHT_HELP.benefitsMaxBonus.example}
                  align="left"
                />
              }
              hint={WEIGHT_HELP.benefitsMaxBonus.summary}
              error={fieldErrors.benefitsMaxBonus}
              errorId="ms-benefits-max-bonus-error"
            >
              <input
                id="ms-benefits-max-bonus"
                type="number"
                min="0"
                max="0.5"
                step="0.05"
                value={draft.benefitsMaxBonus}
                aria-invalid={fieldErrors.benefitsMaxBonus ? "true" : undefined}
                aria-describedby={
                  fieldErrors.benefitsMaxBonus ? "ms-benefits-max-bonus-error" : undefined
                }
                onChange={(event) => updateField("benefitsMaxBonus", event.target.value)}
                disabled={disabled}
                className={inputClassName(Boolean(fieldErrors.benefitsMaxBonus), "tabular-nums")}
              />
            </Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                htmlFor="ms-practical-core-weight"
                label="Core practical weight"
                labelAction={
                  <InfoPopover
                    label={WEIGHT_HELP.practicalCoreWeight.label}
                    details={WEIGHT_HELP.practicalCoreWeight.details}
                    example={WEIGHT_HELP.practicalCoreWeight.example}
                    align="left"
                  />
                }
                hint={WEIGHT_HELP.practicalCoreWeight.summary}
                error={fieldErrors.practicalCoreWeight}
                errorId="ms-practical-core-weight-error"
              >
                <input
                  id="ms-practical-core-weight"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.05"
                  value={draft.practicalCoreWeight}
                  aria-invalid={fieldErrors.practicalCoreWeight ? "true" : undefined}
                  aria-describedby={
                    fieldErrors.practicalCoreWeight ? "ms-practical-core-weight-error" : undefined
                  }
                  onChange={(event) => updateField("practicalCoreWeight", event.target.value)}
                  disabled={disabled}
                  className={inputClassName(Boolean(fieldErrors.practicalCoreWeight), "tabular-nums")}
                />
              </Field>
              <Field
                htmlFor="ms-practical-benefits-weight"
                label="Benefits weight"
                labelAction={
                  <InfoPopover
                    label={WEIGHT_HELP.practicalBenefitsWeight.label}
                    details={WEIGHT_HELP.practicalBenefitsWeight.details}
                    example={WEIGHT_HELP.practicalBenefitsWeight.example}
                    align="right"
                  />
                }
                hint={WEIGHT_HELP.practicalBenefitsWeight.summary}
                error={fieldErrors.practicalBenefitsWeight}
                errorId="ms-practical-benefits-weight-error"
              >
                <input
                  id="ms-practical-benefits-weight"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.05"
                  value={draft.practicalBenefitsWeight}
                  aria-invalid={fieldErrors.practicalBenefitsWeight ? "true" : undefined}
                  aria-describedby={
                    fieldErrors.practicalBenefitsWeight
                      ? "ms-practical-benefits-weight-error"
                      : undefined
                  }
                  onChange={(event) => updateField("practicalBenefitsWeight", event.target.value)}
                  disabled={disabled}
                  className={inputClassName(
                    Boolean(fieldErrors.practicalBenefitsWeight),
                    "tabular-nums",
                  )}
                />
              </Field>
            </div>
          )}

          <Field
            htmlFor="ms-hybrid-policy"
            label="Unclear hybrid daily office access (when preferring on-site)"
          >
            <select
              id="ms-hybrid-policy"
              value={draft.unclearHybridOfficePolicy}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  unclearHybridOfficePolicy:
                    event.target.value === "pass" ? "pass" : "needs_review",
                }))
              }
              disabled={disabled}
              className={inputClassName(false)}
            >
              <option value="needs_review">
                Needs review — flag posting to confirm daily office access
              </option>
              <option value="pass">
                Pass — score work arrangement 1.0 and explain the assumption
              </option>
            </select>
          </Field>
        </section>
      </div>

      {/* Expandable Advanced Scoring Weights & Ratings */}
      <section className="rounded-xl border border-border-subtle bg-surface-card shadow-xs">
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left sm:px-6"
        >
          <div>
            <h3 className="text-sm font-semibold text-ink-primary">
              Advanced scoring weights &amp; ratings
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Fine-tune exact skill weights, match credits, 4 interest dimension weights, and fit ratings.
            </p>
          </div>
          {advancedOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          )}
        </button>

        {advancedOpen && (
          <div className="space-y-6 border-t border-border-subtle p-5 sm:p-6">
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-ink-primary">
                Skills weights &amp; match credits
              </h4>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  htmlFor="ms-essential-weight"
                  label="Essential skill weight"
                  labelAction={
                    <InfoPopover
                      label={WEIGHT_HELP.essentialSkillWeight.label}
                      details={WEIGHT_HELP.essentialSkillWeight.details}
                      example={WEIGHT_HELP.essentialSkillWeight.example}
                      align="left"
                    />
                  }
                  hint={WEIGHT_HELP.essentialSkillWeight.summary}
                  error={fieldErrors.essentialSkillWeight}
                  errorId="ms-essential-weight-error"
                >
                  <input
                    id="ms-essential-weight"
                    type="number"
                    min="0"
                    max="1000"
                    step="0.1"
                    value={draft.essentialSkillWeight}
                    aria-invalid={fieldErrors.essentialSkillWeight ? "true" : undefined}
                    aria-describedby={
                      fieldErrors.essentialSkillWeight ? "ms-essential-weight-error" : undefined
                    }
                    onChange={(event) => updateField("essentialSkillWeight", event.target.value)}
                    disabled={disabled}
                    className={inputClassName(
                      Boolean(fieldErrors.essentialSkillWeight),
                      "tabular-nums",
                    )}
                  />
                </Field>
                <Field
                  htmlFor="ms-bonus-weight"
                  label="Bonus skill weight"
                  labelAction={
                    <InfoPopover
                      label={WEIGHT_HELP.bonusSkillWeight.label}
                      details={WEIGHT_HELP.bonusSkillWeight.details}
                      example={WEIGHT_HELP.bonusSkillWeight.example}
                      align="right"
                    />
                  }
                  hint={WEIGHT_HELP.bonusSkillWeight.summary}
                  error={fieldErrors.bonusSkillWeight}
                  errorId="ms-bonus-weight-error"
                >
                  <input
                    id="ms-bonus-weight"
                    type="number"
                    min="0"
                    max="1000"
                    step="0.1"
                    value={draft.bonusSkillWeight}
                    aria-invalid={fieldErrors.bonusSkillWeight ? "true" : undefined}
                    aria-describedby={
                      fieldErrors.bonusSkillWeight ? "ms-bonus-weight-error" : undefined
                    }
                    onChange={(event) => updateField("bonusSkillWeight", event.target.value)}
                    disabled={disabled}
                    className={inputClassName(
                      Boolean(fieldErrors.bonusSkillWeight),
                      "tabular-nums",
                    )}
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                {(
                  [
                    { field: "skillFullCredit", id: "ms-full-credit", label: "Full match credit" },
                    {
                      field: "skillPartialCredit",
                      id: "ms-partial-credit",
                      label: "Partial match credit",
                    },
                    { field: "skillGapCredit", id: "ms-gap-credit", label: "Clear gap credit" },
                  ] as const
                ).map((item, idx) => {
                  const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
                  const help = WEIGHT_HELP[item.field];
                  return (
                    <Field
                      key={item.field}
                      htmlFor={item.id}
                      label={item.label}
                      labelAction={
                        <InfoPopover
                          label={help.label}
                          details={help.details}
                          example={help.example}
                          align={idx === 0 ? "left" : idx === 2 ? "right" : "center"}
                        />
                      }
                      hint={help.summary}
                      error={fieldErrors[item.field]}
                      errorId={errId}
                    >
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
                        className={inputClassName(
                          Boolean(fieldErrors[item.field]),
                          "tabular-nums",
                        )}
                      />
                    </Field>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 border-t border-border-subtle pt-5">
              <div>
                <h4 className="text-sm font-semibold text-ink-primary">
                  Interests dimension weights &amp; fit ratings
                </h4>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Weights control how strongly each interest pool contributes (0 excludes a dimension).
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    {
                      field: "interestDayToDayWeight",
                      id: "ms-dim-day",
                      label: "Day-to-day weight",
                    },
                    { field: "interestRoleWeight", id: "ms-dim-role", label: "Role weight" },
                    {
                      field: "interestCompanyAndTeamWeight",
                      id: "ms-dim-company",
                      label: "Company & team weight",
                    },
                    {
                      field: "interestIndustryWeight",
                      id: "ms-dim-industry",
                      label: "Industry weight",
                    },
                  ] as const
                ).map((item, idx) => {
                  const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
                  const help = WEIGHT_HELP[item.field];
                  return (
                    <Field
                      key={item.field}
                      htmlFor={item.id}
                      label={item.label}
                      labelAction={
                        <InfoPopover
                          label={help.label}
                          details={help.details}
                          example={help.example}
                          align={idx === 0 ? "left" : idx === 3 ? "right" : "center"}
                        />
                      }
                      hint={help.summary}
                      error={fieldErrors[item.field]}
                      errorId={errId}
                    >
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
                        className={inputClassName(
                          Boolean(fieldErrors[item.field]),
                          "tabular-nums",
                        )}
                      />
                    </Field>
                  );
                })}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                {(
                  [
                    {
                      field: "interestClearFitRating",
                      id: "ms-clear-fit",
                      label: "Clear fit rating",
                    },
                    {
                      field: "interestPartialFitRating",
                      id: "ms-partial-fit",
                      label: "Partial fit rating",
                    },
                    {
                      field: "interestMismatchRating",
                      id: "ms-mismatch-fit",
                      label: "Clear mismatch rating",
                    },
                  ] as const
                ).map((item, idx) => {
                  const errId = fieldErrors[item.field] ? `${item.id}-error` : undefined;
                  const help = WEIGHT_HELP[item.field];
                  return (
                    <Field
                      key={item.field}
                      htmlFor={item.id}
                      label={item.label}
                      labelAction={
                        <InfoPopover
                          label={help.label}
                          details={help.details}
                          example={help.example}
                          align={idx === 0 ? "left" : idx === 2 ? "right" : "center"}
                        />
                      }
                      hint={help.summary}
                      error={fieldErrors[item.field]}
                      errorId={errId}
                    >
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
                        className={inputClassName(
                          Boolean(fieldErrors[item.field]),
                          "tabular-nums",
                        )}
                      />
                    </Field>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Save bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card px-5 py-3.5 shadow-xs">
        <div className="flex items-center gap-2 text-xs text-ink-secondary">
          {isDirty ? (
            <>
              <span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />
              <span>You have unsaved scoring changes.</span>
            </>
          ) : (
            <span>All scoring settings are saved.</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={handleReset}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </Button>
          )}
          <Button type="submit" variant="primary" loading={saving} disabled={busy}>
            {saving ? "Saving…" : "Save matching settings"}
          </Button>
        </div>
      </div>
    </form>
  );
}
