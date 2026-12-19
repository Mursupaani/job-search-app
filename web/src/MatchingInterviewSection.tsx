import { useEffect, useState } from "react";
import {
  BENEFITS_MODES,
  FIT_PRESETS,
  HYBRID_OFFICE_POLICIES,
  INTERVIEW_BENEFIT_QUESTIONS,
  INTERVIEW_INTEREST_QUESTIONS,
  POOL_META,
  PREFERENCE_SCALE_OPTIONS,
  buildConfirmPayload,
  buildInterviewSuggestions,
  buildPreferenceDiffRows,
  buildSettingsDiffRows,
  formatDecimalValue,
  formatWeightConflictMessage,
  getStepsForScope,
  parseDecimalInput,
  type BenefitsMode,
  type DimensionImportance,
  type HybridOfficePolicy,
  type InterviewAnswers,
  type InterviewPresetAnswer,
  type InterviewScaleAnswer,
  type InterviewScope,
  type InterviewStepId,
  type MatchingSettings,
  type MatchingSettingsEditableField,
  type MatchingSettingsInput,
  type PreferenceRecord,
  type PreferenceScaleValue,
  type SuggestedPreferenceItem,
  type WeightConflict,
} from "./matching.ts";
import { confirmInterview } from "./matching-api.ts";

export interface ActiveInterviewState {
  scope: InterviewScope;
  currentStep: InterviewStepId;
  answers: InterviewAnswers;
}

interface MatchingInterviewSectionProps {
  settings: MatchingSettings;
  preferences: PreferenceRecord[];
  hasServerDraft: boolean;
  activeInterview: ActiveInterviewState | null;
  busy: boolean;
  onStartInterview: (scope: InterviewScope) => void;
  onChangeInterview: (next: ActiveInterviewState) => void;
  onSaveDraft: (state: ActiveInterviewState) => Promise<void>;
  onDiscardInterview: () => Promise<void>;
  onInterviewConfirmed: (
    settings: MatchingSettings,
    preferences: PreferenceRecord[],
  ) => void;
  onSessionExpired: () => void;
}

const SCOPE_TITLES: Record<InterviewScope, string> = {
  full: "Full setup interview",
  skills: "Skills re-interview",
  interests: "Interests re-interview",
  practical_fit: "Practical fit re-interview",
};

const STEP_LABELS: Record<InterviewStepId, string> = {
  skills: "Skills matching",
  interests: "Interests & work style",
  practical_fit: "Practical fit & benefits",
  review: "Current vs. Suggested review",
};

const SCALE_BUTTONS: ReadonlyArray<{ value: InterviewScaleAnswer; label: string }> = [
  { value: "1", label: "Strongly prefer (1.0)" },
  { value: "0.5", label: "Nice to have (0.5)" },
  { value: "0", label: "No preference (0.0)" },
  { value: "-0.5", label: "Prefer to avoid (-0.5)" },
  { value: "-1", label: "Strongly avoid (-1.0)" },
  { value: "unsure", label: "I'm not sure yet" },
];

const DIMENSION_CHOICES: ReadonlyArray<{
  key: "dimensionDayToDay" | "dimensionRole" | "dimensionCompany" | "dimensionIndustry";
  pool: "day_to_day" | "role" | "company_and_team" | "industry";
}> = [
  { key: "dimensionDayToDay", pool: "day_to_day" },
  { key: "dimensionRole", pool: "role" },
  { key: "dimensionCompany", pool: "company_and_team" },
  { key: "dimensionIndustry", pool: "industry" },
];

function ScaleSelector({
  legend,
  name,
  value,
  examples,
  unsureFollowup,
  disabled,
  onChange,
}: {
  legend: string;
  name: string;
  value: InterviewScaleAnswer;
  examples: string;
  unsureFollowup?: string;
  disabled: boolean;
  onChange: (next: InterviewScaleAnswer) => void;
}) {
  return (
    <fieldset className="interview-question-card">
      <legend>{legend}</legend>
      <p className="field-hint">{examples}</p>
      <div className="scale-option-grid">
        {SCALE_BUTTONS.map((opt) => {
          const checked = value === opt.value;
          return (
            <label
              key={opt.value}
              className={checked ? "scale-choice scale-choice-selected" : "scale-choice"}
            >
              <input
                type="radio"
                name={name}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(opt.value)}
              />
              <span>{opt.label}</span>
            </label>
          );
        })}
        {value !== "unanswered" && (
          <button
            type="button"
            className="secondary-button small-button"
            disabled={disabled}
            onClick={() => onChange("unanswered")}
          >
            Clear answer
          </button>
        )}
      </div>
      {value === "unsure" && unsureFollowup && (
        <p className="unsure-followup-box">
          <strong>Follow-up guidance:</strong> {unsureFollowup} If you stay unsure, we will keep this open as <em>Unsure</em> and flag postings only when it could change the outcome.
        </p>
      )}
    </fieldset>
  );
}

function PresetSelector({
  legend,
  name,
  value,
  disabled,
  onChange,
}: {
  legend: string;
  name: string;
  value: InterviewPresetAnswer;
  disabled: boolean;
  onChange: (next: InterviewPresetAnswer) => void;
}) {
  return (
    <fieldset className="toggle-fieldset">
      <legend>{legend}</legend>
      <div className="preset-grid">
        {FIT_PRESETS.map((preset) => {
          const checked = value === preset.key;
          return (
            <label
              key={preset.key}
              className={checked ? "preset-card preset-card-selected" : "preset-card"}
            >
              <input
                type="radio"
                name={name}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(preset.key)}
              />
              <div>
                <strong>
                  {preset.label} ({formatDecimalValue(preset.minimum)})
                </strong>
                <p className="field-hint">{preset.summary}</p>
              </div>
            </label>
          );
        })}
        <label
          className={value === "unsure" ? "preset-card preset-card-selected" : "preset-card"}
        >
          <input
            type="radio"
            name={name}
            checked={value === "unsure"}
            disabled={disabled}
            onChange={() => onChange("unsure")}
          />
          <div>
            <strong>I&apos;m not sure yet</strong>
            <p className="field-hint">
              Show a deeper follow-up question below to propose a starting minimum.
            </p>
          </div>
        </label>
      </div>
    </fieldset>
  );
}

export function MatchingInterviewSection({
  settings,
  preferences,
  hasServerDraft,
  activeInterview,
  busy,
  onStartInterview,
  onChangeInterview,
  onSaveDraft,
  onDiscardInterview,
  onInterviewConfirmed,
  onSessionExpired,
}: MatchingInterviewSectionProps) {
  const [savingDraft, setSavingDraft] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);
  const [weightConflicts, setWeightConflicts] = useState<WeightConflict[]>([]);

  // Editable review state initialized whenever entering the "review" step.
  const [editedSettings, setEditedSettings] = useState<Partial<MatchingSettingsInput>>({});
  const [settingExplanations, setSettingExplanations] = useState<
    Partial<Record<MatchingSettingsEditableField, string>>
  >({});
  const [selectedSettingFields, setSelectedSettingFields] = useState<
    Set<MatchingSettingsEditableField>
  >(new Set());
  const [editedPreferences, setEditedPreferences] = useState<SuggestedPreferenceItem[]>([]);
  const [prefMultiplierInputs, setPrefMultiplierInputs] = useState<Record<string, string>>({});
  const [selectedPreferenceKeys, setSelectedPreferenceKeys] = useState<Set<string>>(new Set());
  const [settingTextInputs, setSettingTextInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!activeInterview || activeInterview.currentStep !== "review") {
      return;
    }
    const generated = buildInterviewSuggestions(
      activeInterview.answers,
      activeInterview.scope,
      settings,
      preferences,
    );
    setEditedSettings(generated.suggestedSettings);
    setSettingExplanations(generated.explanations);

    const fields = Object.keys(generated.suggestedSettings) as MatchingSettingsEditableField[];
    setSelectedSettingFields(new Set(fields));

    const textMap: Record<string, string> = {};
    for (const f of fields) {
      const val = generated.suggestedSettings[f];
      if (val !== undefined) {
        textMap[f] = typeof val === "number" ? formatDecimalValue(val) : String(val);
      }
    }
    setSettingTextInputs(textMap);

    setEditedPreferences(generated.suggestedPreferences);
    const multMap: Record<string, string> = {};
    for (const p of generated.suggestedPreferences) {
      multMap[p.key] = formatDecimalValue(p.input.multiplier);
    }
    setPrefMultiplierInputs(multMap);
    setSelectedPreferenceKeys(new Set(generated.suggestedPreferences.map((p) => p.key)));
    setWeightConflicts([]);
    setStatusMessage("");
    setStatusError(false);
  }, [activeInterview?.scope, activeInterview?.currentStep]);

  const disabled = busy || savingDraft || confirming;

  if (!activeInterview) {
    return (
      <section className="profile-section" aria-labelledby="interview-launcher-heading">
        <div className="profile-section-header">
          <div>
            <h3 id="interview-launcher-heading">Guided setup interview</h3>
            <p className="section-subtitle">
              Answer plain-language questions with concrete software developer examples to suggest your starting minimums, dimension weights, and preferences. Unsaved answers stay only in browser memory until you click <strong>Save &amp; continue later</strong> or <strong>Confirm &amp; save</strong>.
            </p>
          </div>
        </div>

        <div className="interview-launcher-grid">
          <div className="interview-launch-card">
            <h4>{settings.setupCompletedAt ? "Retake full setup interview" : "Full setup interview"}</h4>
            <p className="field-hint">
              Walk through Skills, Interests, and Practical fit together, then review Current vs. Suggested values side by side before applying.
            </p>
            <button
              type="button"
              className="primary-button"
              disabled={disabled}
              onClick={() => onStartInterview("full")}
            >
              {settings.setupCompletedAt ? "Retake full interview" : "Start full setup interview"}
            </button>
          </div>

          <div className="interview-launch-card">
            <h4>Category-scoped re-interviews</h4>
            <p className="field-hint">
              Update just one category without touching the others.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="secondary-button"
                disabled={disabled}
                onClick={() => onStartInterview("skills")}
              >
                Skills interview
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={disabled}
                onClick={() => onStartInterview("interests")}
              >
                Interests interview
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={disabled}
                onClick={() => onStartInterview("practical_fit")}
              >
                Practical fit interview
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const steps = getStepsForScope(activeInterview.scope);
  const stepIndex = Math.max(0, steps.indexOf(activeInterview.currentStep));
  const answers = activeInterview.answers;

  function updateAnswers(patch: Partial<InterviewAnswers>) {
    if (!activeInterview) return;
    onChangeInterview({
      ...activeInterview,
      answers: { ...activeInterview.answers, ...patch },
    });
  }

  function updateScaleResponse(key: string, next: InterviewScaleAnswer) {
    if (!activeInterview) return;
    onChangeInterview({
      ...activeInterview,
      answers: {
        ...activeInterview.answers,
        scaleResponses: {
          ...activeInterview.answers.scaleResponses,
          [key]: next,
        },
      },
    });
  }

  function goToStep(nextStep: InterviewStepId) {
    if (!activeInterview) return;
    setStatusMessage("");
    setStatusError(false);
    setWeightConflicts([]);
    onChangeInterview({ ...activeInterview, currentStep: nextStep });
  }

  async function handleSaveLater() {
    if (!activeInterview) return;
    setSavingDraft(true);
    setStatusError(false);
    setStatusMessage("Saving interview draft…");
    try {
      await onSaveDraft(activeInterview);
      setStatusMessage("Interview draft saved. You can close this tab or resume anytime.");
    } catch {
      setStatusError(true);
      setStatusMessage("Could not save interview draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleDiscard() {
    setSavingDraft(true);
    setStatusError(false);
    try {
      await onDiscardInterview();
      setStatusMessage("");
    } catch {
      setStatusError(true);
      setStatusMessage("Could not discard interview draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  function handleEditedSettingTextChange(field: MatchingSettingsEditableField, raw: string) {
    setSettingTextInputs((current) => ({ ...current, [field]: raw }));
    if (field === "benefitsMode") {
      setEditedSettings((current) => ({ ...current, benefitsMode: raw as BenefitsMode }));
      return;
    }
    if (field === "unclearHybridOfficePolicy") {
      setEditedSettings((current) => ({
        ...current,
        unclearHybridOfficePolicy: raw as HybridOfficePolicy,
      }));
      return;
    }
    const max =
      field === "benefitsMaxBonus"
        ? 0.5
        : field.endsWith("Minimum") || field.endsWith("Credit") || field.endsWith("Rating")
          ? 1
          : 1000;
    const parsed = parseDecimalInput(raw, { min: 0, max, fieldLabel: field });
    if (parsed.ok) {
      setEditedSettings((current) => ({ ...current, [field]: parsed.value }));
    }
  }

  function updateSuggestedPrefScale(key: string, nextScale: InterviewScaleAnswer) {
    setEditedPreferences((current) =>
      current.map((item) => {
        if (item.key !== key) return item;
        if (nextScale === "unsure") {
          return {
            ...item,
            input: { ...item.input, status: "unsure", preferenceValue: null },
          };
        }
        const val = Number(nextScale) as PreferenceScaleValue;
        return {
          ...item,
          input: { ...item.input, status: "decided", preferenceValue: val },
        };
      }),
    );
  }

  function updateSuggestedPrefMultiplier(key: string, raw: string) {
    setPrefMultiplierInputs((current) => ({ ...current, [key]: raw }));
    const parsed = parseDecimalInput(raw, {
      min: 0,
      max: 1000,
      fieldLabel: "Multiplier",
    });
    if (parsed.ok) {
      setEditedPreferences((current) =>
        current.map((item) =>
          item.key === key
            ? { ...item, input: { ...item.input, multiplier: parsed.value } }
            : item,
        ),
      );
    }
  }

  function applyMaxAllowedMultiplier(conflict: WeightConflict) {
    const match = editedPreferences.find((p) =>
      conflict.mildPreference.id !== null
        ? p.existingId === conflict.mildPreference.id
        : p.input.pool === conflict.pool &&
          p.input.label.trim().toLowerCase() ===
            conflict.mildPreference.label.trim().toLowerCase(),
    );
    if (!match) return;
    const formatted = formatDecimalValue(conflict.maxAllowedMultiplier);
    setPrefMultiplierInputs((current) => ({ ...current, [match.key]: formatted }));
    setEditedPreferences((current) =>
      current.map((item) =>
        item.key === match.key
          ? { ...item, input: { ...item.input, multiplier: conflict.maxAllowedMultiplier } }
          : item,
      ),
    );
    setWeightConflicts([]);
  }

  async function handleConfirmAndSave() {
    // Validate selected numeric setting inputs before sending.
    const nextSettings: Partial<MatchingSettingsInput> = { ...editedSettings };
    for (const field of selectedSettingFields) {
      if (field === "benefitsMode" || field === "unclearHybridOfficePolicy") continue;
      const raw = settingTextInputs[field] ?? "";
      const max =
        field === "benefitsMaxBonus"
          ? 0.5
          : field.endsWith("Minimum") || field.endsWith("Credit") || field.endsWith("Rating")
            ? 1
            : 1000;
      const parsed = parseDecimalInput(raw, { min: 0, max, fieldLabel: field });
      if (!parsed.ok) {
        setStatusError(true);
        setStatusMessage(parsed.error);
        return;
      }
      (nextSettings as Record<string, unknown>)[field] = parsed.value;
    }

    // Validate selected preference multipliers before sending.
    const nextPreferences: SuggestedPreferenceItem[] = [];
    for (const item of editedPreferences) {
      if (!selectedPreferenceKeys.has(item.key)) {
        nextPreferences.push(item);
        continue;
      }
      const raw = prefMultiplierInputs[item.key] ?? formatDecimalValue(item.input.multiplier);
      const parsed = parseDecimalInput(raw, {
        min: 0,
        max: 1000,
        fieldLabel: `Multiplier for ${item.input.label}`,
      });
      if (!parsed.ok) {
        setStatusError(true);
        setStatusMessage(parsed.error);
        return;
      }
      nextPreferences.push({
        ...item,
        input: { ...item.input, multiplier: parsed.value },
      });
    }

    const payload = buildConfirmPayload(
      selectedSettingFields,
      nextSettings,
      selectedPreferenceKeys,
      nextPreferences,
    );

    setConfirming(true);
    setStatusError(false);
    setWeightConflicts([]);
    setStatusMessage("Applying selected settings and preferences…");

    try {
      const result = await confirmInterview(payload);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "weight-conflict") {
        setWeightConflicts(result.conflicts);
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      if (result.status === "duplicate-conflict" || result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onInterviewConfirmed(result.response.settings, result.response.preferences);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not confirm and save interview suggestions.");
    } finally {
      setConfirming(false);
    }
  }

  const settingDiffRows = buildSettingsDiffRows(settings, editedSettings, settingExplanations);
  const prefDiffRows = buildPreferenceDiffRows(preferences, editedPreferences);

  return (
    <section className="profile-section" aria-labelledby="active-interview-heading">
      <div className="profile-section-header">
        <div>
          <h3 id="active-interview-heading">
            {SCOPE_TITLES[activeInterview.scope]} — {STEP_LABELS[activeInterview.currentStep]}
          </h3>
          <p className="section-subtitle">
            Step {stepIndex + 1} of {steps.length} · Unsaved answers stay in browser memory only until you save or confirm.
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="secondary-button small-button"
            disabled={disabled}
            onClick={() => void handleSaveLater()}
          >
            {savingDraft ? "Saving…" : "Save & continue later"}
          </button>
          <button
            type="button"
            className="secondary-button small-button danger-button"
            disabled={disabled}
            onClick={() => void handleDiscard()}
          >
            {hasServerDraft ? "Discard draft" : "Discard"}
          </button>
        </div>
      </div>

      {activeInterview.currentStep === "skills" && (
        <div className="profile-form">
          <PresetSelector
            legend="How closely should a job's skills match your approved profile to qualify automatically?"
            name="skills-preset"
            value={answers.skillsPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ skillsPreset: next })}
          />

          <fieldset className="toggle-fieldset">
            <legend>
              {answers.skillsPreset === "unsure"
                ? "Follow-up: clarify your skills threshold"
                : "Optional follow-up: essential vs. bonus emphasis & partial credit"}
            </legend>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="iv-skills-strictness">
                  When a posting lists skills you haven&apos;t used yet
                </label>
                <select
                  id="iv-skills-strictness"
                  value={answers.skillsFollowupStrictness}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      skillsFollowupStrictness: event.target.value as InterviewAnswers["skillsFollowupStrictness"],
                    })
                  }
                >
                  <option value="flexible">
                    Show stretch roles where I can learn on the job (suggests 0.55 if unsure)
                  </option>
                  <option value="balanced">
                    Balance existing skills and growth (suggests 0.7 baseline if unsure)
                  </option>
                  <option value="must_haves">
                    Prioritize roles where I meet most listed essentials (suggests 0.8 if unsure)
                  </option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="iv-skills-partial">
                  Credit for partial or transferable skill matches
                </label>
                <select
                  id="iv-skills-partial"
                  value={answers.skillsFollowupPartial}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      skillsFollowupPartial: event.target.value as InterviewAnswers["skillsFollowupPartial"],
                    })
                  }
                >
                  <option value="half">Standard half credit (0.5)</option>
                  <option value="generous">Generous credit for adjacent tools (0.7)</option>
                  <option value="strict">Conservative partial credit (0.25)</option>
                </select>
              </div>
            </div>

            <div className="slider-control-card">
              <div className="slider-header">
                <label htmlFor="iv-skills-ratio-slider">
                  Essential-to-bonus skill weight ratio
                </label>
                <span className="badge">{formatDecimalValue(answers.skillsRatio)} : 1</span>
              </div>
              <input
                id="iv-skills-ratio-slider"
                className="range-slider"
                type="range"
                min="0.5"
                max="5"
                step="0.1"
                value={answers.skillsRatio}
                aria-valuetext={`${formatDecimalValue(answers.skillsRatio)} to 1 essential to bonus ratio`}
                onChange={(event) => updateAnswers({ skillsRatio: Number(event.target.value) })}
                disabled={disabled}
              />
              <p className="field-hint">
                Default is 2.0 (essential requirements weigh twice as much as bonus skills).
              </p>
            </div>
          </fieldset>
        </div>
      )}

      {activeInterview.currentStep === "interests" && (
        <div className="profile-form">
          <PresetSelector
            legend="How closely should a role align with your day-to-day, role, team, and industry interests?"
            name="interests-preset"
            value={answers.interestsPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ interestsPreset: next })}
          />

          {answers.interestsPreset === "unsure" && (
            <fieldset className="toggle-fieldset">
              <legend>Follow-up: how selective should Interests matching be?</legend>
              <div className="field">
                <label htmlFor="iv-interests-openness">
                  Pick the approach that fits your current search
                </label>
                <select
                  id="iv-interests-openness"
                  value={answers.interestsFollowupOpenness}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      interestsFollowupOpenness: event.target.value as InterviewAnswers["interestsFollowupOpenness"],
                    })
                  }
                >
                  <option value="broad">Open to exploring varied work (suggests 0.55)</option>
                  <option value="balanced">Solid interest alignment (suggests 0.7)</option>
                  <option value="focused">Only roles closely matching my target work (suggests 0.8)</option>
                </select>
              </div>
            </fieldset>
          )}

          <fieldset className="toggle-fieldset">
            <legend>How much does each Interests dimension matter to you?</legend>
            <div className="field-grid">
              {DIMENSION_CHOICES.map((dim) => (
                <div className="field" key={dim.key}>
                  <label htmlFor={`iv-dim-${dim.pool}`}>{POOL_META[dim.pool].label}</label>
                  <select
                    id={`iv-dim-${dim.pool}`}
                    value={answers[dim.key]}
                    disabled={disabled}
                    onChange={(event) =>
                      updateAnswers({ [dim.key]: event.target.value as DimensionImportance })
                    }
                  >
                    <option value="high">High priority (weight 1.5)</option>
                    <option value="medium">Standard priority (weight 1.0)</option>
                    <option value="low">Lower priority (weight 0.5)</option>
                    <option value="skip">Do not score this dimension (weight 0.0)</option>
                  </select>
                  <p className="field-hint">{POOL_META[dim.pool].description}</p>
                </div>
              ))}
            </div>
          </fieldset>

          {INTERVIEW_INTEREST_QUESTIONS.map((q) => (
            <ScaleSelector
              key={q.key}
              legend={`${POOL_META[q.pool].label}: ${q.prompt}`}
              name={`iv-q-${q.key}`}
              value={answers.scaleResponses[q.key] ?? "unanswered"}
              examples={q.examples}
              unsureFollowup={q.unsureFollowup}
              disabled={disabled}
              onChange={(next) => updateScaleResponse(q.key, next)}
            />
          ))}
        </div>
      )}

      {activeInterview.currentStep === "practical_fit" && (
        <div className="profile-form">
          <PresetSelector
            legend="How closely must practical details (pay, location, remote/hybrid, language, contract) match?"
            name="practical-preset"
            value={answers.practicalPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ practicalPreset: next })}
          />

          {answers.practicalPreset === "unsure" && (
            <fieldset className="toggle-fieldset">
              <legend>Follow-up: how flexible are your practical requirements?</legend>
              <div className="field">
                <label htmlFor="iv-practical-openness">Practical flexibility</label>
                <select
                  id="iv-practical-openness"
                  value={answers.practicalFollowupOpenness}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      practicalFollowupOpenness: event.target.value as InterviewAnswers["practicalFollowupOpenness"],
                    })
                  }
                >
                  <option value="flexible">Flexible for the right developer role (suggests 0.55)</option>
                  <option value="balanced">Standard practical fit (suggests 0.7)</option>
                  <option value="strict">Must meet almost all practical targets (suggests 0.8)</option>
                </select>
              </div>
            </fieldset>
          )}

          <ScaleSelector
            legend="Base salary: how important is meeting your target compensation?"
            name="iv-salary-scale"
            value={answers.salaryScale}
            examples="Set your preferred target (scores 1.0) and zero-score cutoff (scores 0.0). Posted ranges score both ends."
            unsureFollowup="You can mark 'I'm not sure yet' now and refine numbers in Matching settings once you see local role ranges."
            disabled={disabled}
            onChange={(next) => updateAnswers({ salaryScale: next })}
          />

          {answers.salaryScale !== "unanswered" &&
            answers.salaryScale !== "0" &&
            answers.salaryScale !== "unsure" && (
              <div className="inline-card-form">
                <div className="field-grid matching-three-col">
                  <div className="field">
                    <label htmlFor="iv-salary-target">Preferred target (1.0)</label>
                    <input
                      id="iv-salary-target"
                      type="number"
                      min="0"
                      step="100"
                      value={answers.salaryTarget}
                      disabled={disabled}
                      onChange={(event) => updateAnswers({ salaryTarget: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="iv-salary-zero">Zero-score floor (0.0)</label>
                    <input
                      id="iv-salary-zero"
                      type="number"
                      min="0"
                      step="100"
                      value={answers.salaryZero}
                      disabled={disabled}
                      onChange={(event) => updateAnswers({ salaryZero: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="iv-salary-unit">Unit</label>
                    <input
                      id="iv-salary-unit"
                      type="text"
                      maxLength={40}
                      value={answers.salaryUnit}
                      disabled={disabled}
                      onChange={(event) => updateAnswers({ salaryUnit: event.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

          <fieldset className="interview-question-card">
            <legend>Work arrangement: remote, hybrid, or on-site</legend>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="iv-work-choice">Preferred arrangement</label>
                <select
                  id="iv-work-choice"
                  value={answers.workArrangementChoice}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      workArrangementChoice: event.target.value as InterviewAnswers["workArrangementChoice"],
                    })
                  }
                >
                  <option value="unanswered">Skip for now</option>
                  <option value="remote_first">Remote-first (remote 1.0, hybrid 0.6, on-site 0.1)</option>
                  <option value="hybrid_flexible">Flexible hybrid (hybrid 1.0, remote 0.9, on-site 0.4)</option>
                  <option value="onsite_preferred">On-site preferred (on-site 1.0, hybrid 0.7, remote 0.2)</option>
                  <option value="unsure">I&apos;m not sure yet</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="iv-work-scale">Importance</label>
                <select
                  id="iv-work-scale"
                  value={answers.workArrangementScale}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      workArrangementScale: event.target.value as InterviewScaleAnswer,
                    })
                  }
                >
                  {SCALE_BUTTONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  <option value="unanswered">Default (Strongly prefer if chosen)</option>
                </select>
              </div>
            </div>

            {answers.workArrangementChoice === "onsite_preferred" && (
              <div className="field">
                <label htmlFor="iv-hybrid-policy">
                  If a hybrid role does not state whether daily office access is available
                </label>
                <select
                  id="iv-hybrid-policy"
                  value={answers.unclearHybridOfficePolicy}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      unclearHybridOfficePolicy: event.target.value as HybridOfficePolicy,
                    })
                  }
                >
                  <option value="needs_review">Needs review — ask me to confirm daily office access</option>
                  <option value="pass">Pass — assume daily office access (1.0)</option>
                </select>
              </div>
            )}
          </fieldset>

          <ScaleSelector
            legend="Location & commute time: how important is keeping your commute short?"
            name="iv-commute-scale"
            value={answers.commuteScale}
            examples="Example: 25 minutes or less scores 1.0, scaling down to 0.0 at 75 minutes."
            disabled={disabled}
            onChange={(next) => updateAnswers({ commuteScale: next })}
          />

          {answers.commuteScale !== "unanswered" &&
            answers.commuteScale !== "0" &&
            answers.commuteScale !== "unsure" && (
              <div className="inline-card-form">
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="iv-commute-target">Preferred max commute (minutes, scores 1.0)</label>
                    <input
                      id="iv-commute-target"
                      type="number"
                      min="0"
                      step="5"
                      value={answers.commuteTarget}
                      disabled={disabled}
                      onChange={(event) => updateAnswers({ commuteTarget: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="iv-commute-zero">Too long commute (minutes, scores 0.0)</label>
                    <input
                      id="iv-commute-zero"
                      type="number"
                      min="0"
                      step="5"
                      value={answers.commuteZero}
                      disabled={disabled}
                      onChange={(event) => updateAnswers({ commuteZero: event.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

          <ScaleSelector
            legend="Working languages: how important is matching your preferred team language(s)?"
            name="iv-lang-scale"
            value={answers.languagesScale}
            examples="Example: English-first engineering team, or Finnish + English workplace."
            disabled={disabled}
            onChange={(next) => updateAnswers({ languagesScale: next })}
          />

          {answers.languagesScale !== "unanswered" && (
            <div className="field">
              <label htmlFor="iv-lang-notes">Preferred working language(s)</label>
              <input
                id="iv-lang-notes"
                type="text"
                maxLength={500}
                value={answers.languagesNotes}
                disabled={disabled}
                onChange={(event) => updateAnswers({ languagesNotes: event.target.value })}
              />
            </div>
          )}

          <div className="field-grid">
            <fieldset className="interview-question-card">
              <legend>Contract type</legend>
              <div className="field">
                <label htmlFor="iv-contract-choice">Preference</label>
                <select
                  id="iv-contract-choice"
                  value={answers.contractChoice}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      contractChoice: event.target.value as InterviewAnswers["contractChoice"],
                    })
                  }
                >
                  <option value="unanswered">Skip for now</option>
                  <option value="permanent">Permanent preferred</option>
                  <option value="either">Permanent or fixed-term</option>
                  <option value="unsure">I&apos;m not sure yet</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="iv-contract-scale">Scale</label>
                <select
                  id="iv-contract-scale"
                  value={answers.contractScale}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({ contractScale: event.target.value as InterviewScaleAnswer })
                  }
                >
                  <option value="unanswered">Default (Nice to have if chosen)</option>
                  {SCALE_BUTTONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </fieldset>

            <fieldset className="interview-question-card">
              <legend>Target seniority</legend>
              <div className="field">
                <label htmlFor="iv-seniority-choice">Target level</label>
                <select
                  id="iv-seniority-choice"
                  value={answers.seniorityChoice}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({
                      seniorityChoice: event.target.value as InterviewAnswers["seniorityChoice"],
                    })
                  }
                >
                  <option value="unanswered">Skip for now</option>
                  <option value="junior_entry">Junior / entry-level developer</option>
                  <option value="mid_level">Mid-level developer</option>
                  <option value="any">Open across levels</option>
                  <option value="unsure">I&apos;m not sure yet</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="iv-seniority-scale">Scale</label>
                <select
                  id="iv-seniority-scale"
                  value={answers.seniorityScale}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({ seniorityScale: event.target.value as InterviewScaleAnswer })
                  }
                >
                  <option value="unanswered">Default (Nice to have if chosen)</option>
                  {SCALE_BUTTONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </fieldset>
          </div>

          <ScaleSelector
            legend="Business travel: do you prefer roles with minimal work travel?"
            name="iv-travel-scale"
            value={answers.travelScale}
            examples="Example: occasional team offsites are fine, but frequent client travel is avoided."
            disabled={disabled}
            onChange={(next) => updateAnswers({ travelScale: next })}
          />

          <fieldset className="toggle-fieldset">
            <legend>Benefits &amp; perks scoring mode</legend>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="iv-benefits-mode">Benefits mode</label>
                <select
                  id="iv-benefits-mode"
                  value={answers.benefitsMode}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({ benefitsMode: event.target.value as BenefitsMode })
                  }
                >
                  <option value="capped_bonus">Capped bonus (default — perks only add a boost)</option>
                  <option value="weighted">Weighted — perks share weight with core criteria</option>
                </select>
              </div>
              {answers.benefitsMode === "capped_bonus" && (
                <div className="field">
                  <label htmlFor="iv-benefits-bonus">Max bonus (0.0 to 0.5)</label>
                  <input
                    id="iv-benefits-bonus"
                    type="number"
                    min="0"
                    max="0.5"
                    step="0.05"
                    value={answers.benefitsMaxBonus}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ benefitsMaxBonus: event.target.value })}
                  />
                </div>
              )}
            </div>
          </fieldset>

          {INTERVIEW_BENEFIT_QUESTIONS.map((q) => (
            <ScaleSelector
              key={q.key}
              legend={`Benefit: ${q.prompt}`}
              name={`iv-q-${q.key}`}
              value={answers.scaleResponses[q.key] ?? "unanswered"}
              examples={q.examples}
              unsureFollowup={q.unsureFollowup}
              disabled={disabled}
              onChange={(next) => updateScaleResponse(q.key, next)}
            />
          ))}
        </div>
      )}

      {activeInterview.currentStep === "review" && (
        <div className="profile-form">
          <p className="field-hint">
            Review every suggested change side by side against your current saved configuration. Uncheck anything you want to leave as-is, or adjust suggested values directly before clicking <strong>Confirm &amp; save</strong>.
          </p>

          {settingDiffRows.length > 0 && (
            <fieldset className="toggle-fieldset">
              <legend>Suggested settings: Current vs. Suggested</legend>
              <div className="diff-table-wrap">
                <table className="diff-table">
                  <thead>
                    <tr>
                      <th>Apply</th>
                      <th>Setting</th>
                      <th>Current</th>
                      <th>Suggested (editable)</th>
                      <th>Why</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settingDiffRows.map((row) => {
                      const checked = selectedSettingFields.has(row.field);
                      return (
                        <tr key={row.field}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Apply ${row.label}`}
                              checked={checked}
                              disabled={disabled}
                              onChange={(event) => {
                                const next = new Set(selectedSettingFields);
                                if (event.target.checked) next.add(row.field);
                                else next.delete(row.field);
                                setSelectedSettingFields(next);
                              }}
                            />
                          </td>
                          <th>{row.label}</th>
                          <td>{row.currentDisplay}</td>
                          <td>
                            {row.field === "benefitsMode" ? (
                              <select
                                aria-label={`Suggested ${row.label}`}
                                value={String(editedSettings.benefitsMode ?? "capped_bonus")}
                                disabled={disabled}
                                onChange={(event) =>
                                  handleEditedSettingTextChange("benefitsMode", event.target.value)
                                }
                              >
                                {BENEFITS_MODES.map((m) => (
                                  <option key={m} value={m}>
                                    {m === "capped_bonus" ? "Capped bonus" : "Weighted"}
                                  </option>
                                ))}
                              </select>
                            ) : row.field === "unclearHybridOfficePolicy" ? (
                              <select
                                aria-label={`Suggested ${row.label}`}
                                value={String(editedSettings.unclearHybridOfficePolicy ?? "needs_review")}
                                disabled={disabled}
                                onChange={(event) =>
                                  handleEditedSettingTextChange("unclearHybridOfficePolicy", event.target.value)
                                }
                              >
                                {HYBRID_OFFICE_POLICIES.map((p) => (
                                  <option key={p} value={p}>
                                    {p === "needs_review" ? "Needs review" : "Pass (assume access)"}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="number"
                                step="0.05"
                                min="0"
                                aria-label={`Suggested ${row.label}`}
                                value={settingTextInputs[row.field] ?? row.suggestedDisplay}
                                disabled={disabled}
                                onChange={(event) =>
                                  handleEditedSettingTextChange(row.field, event.target.value)
                                }
                              />
                            )}
                          </td>
                          <td className="field-hint">{row.explanation}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </fieldset>
          )}

          {prefDiffRows.length > 0 ? (
            <fieldset className="toggle-fieldset">
              <legend>Suggested preferences: Current vs. Suggested</legend>
              <div className="diff-table-wrap">
                <table className="diff-table">
                  <thead>
                    <tr>
                      <th>Apply</th>
                      <th>Preference</th>
                      <th>Change</th>
                      <th>Current</th>
                      <th>Suggested (editable level)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prefDiffRows.map((row) => {
                      const checked = selectedPreferenceKeys.has(row.key);
                      const scaleSelectValue: InterviewScaleAnswer =
                        row.item.input.status === "unsure"
                          ? "unsure"
                          : (String(row.item.input.preferenceValue ?? 0) as InterviewScaleAnswer);
                      const missingNumericBounds =
                        row.item.input.valueType === "numeric_range" &&
                        (row.item.input.targetValue === null || row.item.input.zeroScoreValue === null);
                      return (
                        <tr key={row.key}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Apply ${row.label}`}
                              checked={checked}
                              disabled={disabled}
                              onChange={(event) => {
                                const next = new Set(selectedPreferenceKeys);
                                if (event.target.checked) next.add(row.key);
                                else next.delete(row.key);
                                setSelectedPreferenceKeys(next);
                              }}
                            />
                          </td>
                          <th>
                            <div>{row.label}</div>
                            <span className="badge">{POOL_META[row.pool].label}</span>
                          </th>
                          <td>
                            <span
                              className={
                                row.changeType === "new"
                                  ? "badge badge-confirmed"
                                  : row.changeType === "update"
                                    ? "badge badge-unconfirmed"
                                    : "badge"
                              }
                            >
                              {row.changeType === "new"
                                ? "New"
                                : row.changeType === "update"
                                  ? "Update"
                                  : "Unchanged"}
                            </span>
                          </td>
                          <td>{row.currentSummary}</td>
                          <td>
                            <div className="diff-pref-edit">
                              <select
                                aria-label={`Suggested level for ${row.label}`}
                                value={scaleSelectValue}
                                disabled={disabled}
                                onChange={(event) =>
                                  updateSuggestedPrefScale(
                                    row.key,
                                    event.target.value as InterviewScaleAnswer,
                                  )
                                }
                              >
                                {PREFERENCE_SCALE_OPTIONS.map((opt) => (
                                  <option
                                    key={opt.value}
                                    value={String(opt.value)}
                                    disabled={missingNumericBounds && opt.value !== 0}
                                  >
                                    {opt.label} ({formatDecimalValue(opt.value)})
                                  </option>
                                ))}
                                <option value="unsure">I&apos;m not sure yet</option>
                              </select>
                              <label className="field">
                                <span className="field-hint">Multiplier (0–1000)</span>
                                <input
                                  type="number"
                                  min="0"
                                  max="1000"
                                  step="0.1"
                                  aria-label={`Multiplier for ${row.label}`}
                                  value={
                                    prefMultiplierInputs[row.key] ??
                                    formatDecimalValue(row.item.input.multiplier)
                                  }
                                  disabled={disabled}
                                  onChange={(event) =>
                                    updateSuggestedPrefMultiplier(row.key, event.target.value)
                                  }
                                />
                              </label>
                              <span className="field-hint">{row.suggestedSummary}</span>
                              {missingNumericBounds && (
                                <span className="field-hint">
                                  Go back to Practical fit to set differing target and zero-score bounds before activating this numeric criterion.
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </fieldset>
          ) : (
            <p className="field-hint">
              No new preference answers were selected in this interview — only your selected settings above will be updated.
            </p>
          )}

          {weightConflicts.length > 0 && (
            <div className="conflict-alert-box" role="alert">
              <h5>Pool weight rule conflict (409)</h5>
              <ul className="conflict-list">
                {weightConflicts.map((c, idx) => {
                  const hasEditableMatch = editedPreferences.some((p) =>
                    c.mildPreference.id !== null
                      ? p.existingId === c.mildPreference.id
                      : p.input.pool === c.pool &&
                        p.input.label.trim().toLowerCase() ===
                          c.mildPreference.label.trim().toLowerCase(),
                  );
                  return (
                    <li key={`${c.pool}-${c.direction}-${idx}`}>
                      <p>{formatWeightConflictMessage(c)}</p>
                      {hasEditableMatch && (
                        <button
                          type="button"
                          className="secondary-button small-button"
                          disabled={disabled}
                          onClick={() => applyMaxAllowedMultiplier(c)}
                        >
                          Use max allowed multiplier ({formatDecimalValue(c.maxAllowedMultiplier)})
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="interview-footer-nav">
        <div className="button-row">
          {stepIndex > 0 && (
            <button
              type="button"
              className="secondary-button"
              disabled={disabled}
              onClick={() => goToStep(steps[stepIndex - 1])}
            >
              Back
            </button>
          )}

          {stepIndex < steps.length - 1 ? (
            <button
              type="button"
              className="primary-button"
              disabled={disabled}
              onClick={() => goToStep(steps[stepIndex + 1])}
            >
              {steps[stepIndex + 1] === "review" ? "Review suggestions" : "Next"}
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={
                disabled ||
                (selectedSettingFields.size === 0 && selectedPreferenceKeys.size === 0)
              }
              onClick={() => void handleConfirmAndSave()}
            >
              {confirming ? "Confirming…" : "Confirm & save"}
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
      </div>
    </section>
  );
}
