import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Briefcase,
  Check,
  Code2,
  Compass,
  HelpCircle,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import { InfoPopover } from "./components/ui/InfoPopover.tsx";
import {
  BENEFITS_MODES,
  FIT_PRESETS,
  HYBRID_OFFICE_POLICIES,
  INTERVIEW_BENEFIT_QUESTIONS,
  INTERVIEW_INTEREST_QUESTIONS,
  INTERVIEW_SECTION_INTROS,
  POOL_META,
  PREFERENCE_SCALE_OPTIONS,
  WEIGHT_HELP,
  buildConfirmPayload,
  buildInterviewSuggestions,
  buildPreferenceDiffRows,
  buildSettingsDiffRows,
  findConflictingSuggestedPreference,
  formatDecimalValue,
  formatWeightConflictMessage,
  getInterviewQuestions,
  getStepsForScope,
  parseDecimalInput,
  shouldAdvanceInterviewOnEnter,
  type BenefitsMode,
  type DimensionImportance,
  type HybridOfficePolicy,
  type InterviewAnswers,
  type InterviewPresetAnswer,
  type InterviewScaleAnswer,
  type InterviewScope,
  type InterviewSectionId,
  type InterviewStepId,
  type MatchingSettings,
  type MatchingSettingsEditableField,
  type MatchingSettingsInput,
  type PreferenceRecord,
  type PreferenceScaleValue,
  type SuggestedPreferenceItem,
  type WeightConflict,
  type WeightHelpKey,
} from "./matching.ts";
import { confirmInterview } from "./matching-api.ts";

export interface ActiveInterviewState {
  scope: InterviewScope;
  currentStep: InterviewStepId;
  currentQuestionId: string;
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
  interests: "Interests interview",
  practical_fit: "Practical fit interview",
  weights: "Weights & thresholds interview",
  skills: "Skills weights interview",
};

const STEP_SHORT_LABELS: Record<InterviewStepId, string> = {
  interests: "Interests",
  practical_fit: "Practical fit",
  weights: "Weights & thresholds",
  skills: "Skills weights",
  review: "Review",
};

const SCALE_SEGMENTS: ReadonlyArray<{
  value: Exclude<InterviewScaleAnswer, "unanswered" | "unsure">;
  label: string;
  short: string;
  activeClass: string;
}> = [
  {
    value: "-1",
    label: "Strongly avoid (-1.0)",
    short: "Strongly avoid",
    activeClass: "border-danger bg-danger-soft text-danger-ink ring-1 ring-danger/30",
  },
  {
    value: "-0.5",
    label: "Prefer to avoid (-0.5)",
    short: "Avoid",
    activeClass: "border-danger-border bg-danger-soft/70 text-danger-ink",
  },
  {
    value: "0",
    label: "No preference (0.0)",
    short: "Neutral",
    activeClass: "border-border-strong bg-surface-subtle text-ink-primary ring-1 ring-border-strong",
  },
  {
    value: "0.5",
    label: "Nice to have (0.5)",
    short: "Prefer",
    activeClass: "border-positive-border bg-positive-soft/70 text-positive-ink",
  },
  {
    value: "1",
    label: "Strongly prefer (1.0)",
    short: "Strongly prefer",
    activeClass: "border-positive bg-positive-soft text-positive-ink ring-1 ring-positive/30",
  },
];

const DIMENSION_CHOICES: ReadonlyArray<{
  key: "dimensionDayToDay" | "dimensionRole" | "dimensionCompany" | "dimensionIndustry";
  pool: "day_to_day" | "role" | "company_and_team" | "industry";
  helpKey: WeightHelpKey;
}> = [
  { key: "dimensionDayToDay", pool: "day_to_day", helpKey: "interestDayToDayWeight" },
  { key: "dimensionRole", pool: "role", helpKey: "interestRoleWeight" },
  { key: "dimensionCompany", pool: "company_and_team", helpKey: "interestCompanyAndTeamWeight" },
  { key: "dimensionIndustry", pool: "industry", helpKey: "interestIndustryWeight" },
];

function SectionIcon({ section }: { section: InterviewSectionId }) {
  if (section === "interests") return <Compass className="h-5 w-5" aria-hidden="true" />;
  if (section === "practical_fit") return <Briefcase className="h-5 w-5" aria-hidden="true" />;
  if (section === "weights") return <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />;
  return <Code2 className="h-5 w-5" aria-hidden="true" />;
}

function SegmentedScalePicker({
  name,
  value,
  examples,
  unsureFollowup,
  disabled,
  onChange,
}: {
  name: string;
  value: InterviewScaleAnswer;
  examples?: string;
  unsureFollowup?: string;
  disabled: boolean;
  onChange: (next: InterviewScaleAnswer) => void;
}) {
  return (
    <div className="space-y-4">
      {examples && <p className="text-sm leading-relaxed text-ink-secondary">{examples}</p>}

      <div
        role="radiogroup"
        aria-label={name}
        className="grid grid-cols-2 gap-2 sm:grid-cols-5"
      >
        {SCALE_SEGMENTS.map((opt) => {
          const checked = value === opt.value;
          return (
            <label
              key={opt.value}
              className={[
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border px-3 py-3 text-center transition-all focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
                checked
                  ? opt.activeClass
                  : "border-border-subtle bg-surface-card text-ink-secondary hover:border-border-strong hover:text-ink-primary",
                disabled ? "cursor-not-allowed opacity-60" : "",
              ].join(" ")}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(opt.value)}
              />
              <span className="text-xs font-semibold leading-tight">{opt.short}</span>
              <span className="tabular-nums mt-1 text-[11px] opacity-75">{opt.value}</span>
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          className={[
            "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
            value === "unsure"
              ? "border-warning-border bg-warning-soft text-warning-ink"
              : "border-border-subtle bg-surface-subtle text-ink-secondary hover:border-border-strong hover:text-ink-primary",
          ].join(" ")}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={value === "unsure"}
            disabled={disabled}
            onChange={() => onChange("unsure")}
          />
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>I&apos;m not sure yet</span>
        </label>

        {value !== "unanswered" && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onChange("unanswered")}
          >
            Clear answer
          </Button>
        )}
      </div>

      {value === "unsure" && unsureFollowup && (
        <AlertBanner variant="warning" title="Follow-up guidance">
          {unsureFollowup} If you stay unsure, we keep this as <em>Unsure</em> and flag postings
          only when it could change the outcome.
        </AlertBanner>
      )}
    </div>
  );
}

function PresetSelector({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: InterviewPresetAnswer;
  disabled: boolean;
  onChange: (next: InterviewPresetAnswer) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-3 sm:grid-cols-2">
      {FIT_PRESETS.map((preset) => {
        const checked = value === preset.key;
        return (
          <label
            key={preset.key}
            className={[
              "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-all",
              checked
                ? "border-accent bg-accent-soft/70 ring-1 ring-accent/25"
                : "border-border-subtle bg-surface-card hover:border-border-strong",
            ].join(" ")}
          >
            <input
              type="radio"
              name={name}
              className="mt-1"
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(preset.key)}
            />
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <strong className="text-sm font-semibold text-ink-primary">{preset.label}</strong>
                <Badge variant={checked ? "accent" : "neutral"} className="tabular-nums">
                  {formatDecimalValue(preset.minimum)}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed text-ink-secondary">{preset.summary}</p>
            </div>
          </label>
        );
      })}

      <label
        className={[
          "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-all sm:col-span-2",
          value === "unsure"
            ? "border-warning-border bg-warning-soft/80 ring-1 ring-warning/25"
            : "border-border-subtle bg-surface-card hover:border-border-strong",
        ].join(" ")}
      >
        <input
          type="radio"
          name={name}
          className="mt-1"
          checked={value === "unsure"}
          disabled={disabled}
          onChange={() => onChange("unsure")}
        />
        <div className="space-y-1">
          <strong className="text-sm font-semibold text-ink-primary">I&apos;m not sure yet</strong>
          <p className="text-xs leading-relaxed text-ink-secondary">
            Ask a quick follow-up question next to suggest a starting minimum.
          </p>
        </div>
      </label>
    </div>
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

  // Editable review state initialized whenever entering the "review" question.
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
  const interviewContainerRef = useRef<HTMLDivElement | null>(null);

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

  const interestQuestionMap = useMemo(
    () => new Map(INTERVIEW_INTEREST_QUESTIONS.map((q) => [`interest_q:${q.key}`, q])),
    [],
  );
  const benefitQuestionMap = useMemo(
    () => new Map(INTERVIEW_BENEFIT_QUESTIONS.map((q) => [`benefit_q:${q.key}`, q])),
    [],
  );

  const activeQuestions = useMemo(
    () => (activeInterview ? getInterviewQuestions(activeInterview.scope, activeInterview.answers) : []),
    [activeInterview],
  );
  const activeQuestionIndex = useMemo(() => {
    if (!activeInterview || activeQuestions.length === 0) return 0;
    const found = activeQuestions.findIndex((q) => q.id === activeInterview.currentQuestionId);
    return found >= 0 ? found : 0;
  }, [activeInterview, activeQuestions]);
  const activeCurrentQuestion = activeQuestions[activeQuestionIndex];
  const activeIsReview = activeCurrentQuestion?.kind === "review";

  useEffect(() => {
    if (!activeInterview || !activeCurrentQuestion || activeIsReview) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      const inputType =
        target instanceof HTMLInputElement ? target.type : null;
      let isOpenSelect = false;
      if (target instanceof HTMLSelectElement) {
        isOpenSelect = target.multiple || target.size > 1;
        if (!isOpenSelect) {
          try {
            isOpenSelect = target.matches(":open");
          } catch {
            isOpenSelect = false;
          }
        }
      }
      const isContentEditable =
        target instanceof HTMLElement ? target.isContentEditable : false;
      const insideActionElement =
        target !== null &&
        target.closest("button, a[href], [role='button'], [role='link']") !== null;
      const container = interviewContainerRef.current;
      const insideInterviewOrBody =
        target === null ||
        target === document.body ||
        target === document.documentElement ||
        Boolean(container && (container.contains(target) || target.contains(container)));

      const shouldAdvance = shouldAdvanceInterviewOnEnter({
        key: event.key,
        repeat: event.repeat,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        isComposing: event.isComposing,
        defaultPrevented: event.defaultPrevented,
        disabled,
        isReview: activeIsReview,
        targetTagName: target?.tagName ?? null,
        targetRole: target?.getAttribute("role") ?? null,
        targetInputType: inputType,
        isOpenSelect,
        isContentEditable,
        insideActionElement,
        insideInterviewOrBody,
      });

      if (!shouldAdvance) {
        return;
      }

      const nextIndex = Math.min(activeQuestions.length - 1, activeQuestionIndex + 1);
      const nextTarget = activeQuestions[nextIndex];
      if (!nextTarget || !activeInterview) {
        return;
      }
      event.preventDefault();
      setStatusMessage("");
      setStatusError(false);
      setWeightConflicts([]);
      onChangeInterview({
        ...activeInterview,
        currentStep: nextTarget.section,
        currentQuestionId: nextTarget.id,
      });
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeInterview,
    activeCurrentQuestion,
    activeIsReview,
    activeQuestionIndex,
    activeQuestions,
    disabled,
    onChangeInterview,
  ]);

  // Launcher screen
  if (!activeInterview) {
    return (
      <div className="space-y-5">
        <p className="max-w-2xl text-sm text-ink-secondary">
          Walk through the full interview or retake any standalone section. Press{" "}
          <kbd className="rounded border border-border-strong bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-primary">
            Enter
          </kbd>{" "}
          to advance between questions. Unsaved answers stay in browser memory until you click{" "}
          <strong>Save &amp; continue later</strong> or <strong>Confirm &amp; save</strong>.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-accent-border bg-accent-soft/40 p-5">
            <div className="space-y-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-accent-contrast">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-ink-primary">
                {settings.setupCompletedAt
                  ? "Retake full setup interview"
                  : "Full setup interview"}
              </h3>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Walk through Interests, Practical fit, and Weights &amp; thresholds with clear
                section intros, then review Current vs. Suggested values before applying.
              </p>
            </div>
            <div>
              <Button variant="primary" disabled={disabled} onClick={() => onStartInterview("full")}>
                {settings.setupCompletedAt ? "Retake full interview" : "Start full interview"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
            <div className="space-y-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-subtle text-ink-primary">
                <Compass className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-ink-primary">Interests</h3>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Update only your preference levels across day-to-day work, role, company &amp;
                team, and industry.
              </p>
            </div>
            <div>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onStartInterview("interests")}
              >
                Start interests section
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
            <div className="space-y-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-subtle text-ink-primary">
                <Briefcase className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-ink-primary">Practical fit</h3>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Revisit salary, remote/hybrid preference, commute, languages, contract, seniority,
                travel, and perks.
              </p>
            </div>
            <div>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onStartInterview("practical_fit")}
              >
                Start practical fit section
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
            <div className="space-y-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-subtle text-ink-primary">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-ink-primary">
                Weights &amp; thresholds
              </h3>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Tune category passing minimums, essential-vs-bonus skill ratio, partial credit,
                interest dimension weights, and benefits mode independently.
              </p>
            </div>
            <div>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onStartInterview("weights")}
              >
                Start weights &amp; thresholds
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const steps = getStepsForScope(activeInterview.scope);
  const answers = activeInterview.answers;
  const questions = activeQuestions;
  const questionIndex = activeQuestionIndex;
  const currentQuestion = activeCurrentQuestion;
  const isReview = currentQuestion.kind === "review";
  const isIntro = currentQuestion.kind === "intro";
  const progressPercent = Math.round(((questionIndex + 1) / questions.length) * 100);
  const currentSectionIndex = Math.max(0, steps.indexOf(currentQuestion.section));
  const actualQuestions = questions.filter((q) => q.kind === "question");
  const currentQuestionOrdinal =
    currentQuestion.kind === "question"
      ? actualQuestions.findIndex((q) => q.id === currentQuestion.id) + 1
      : 0;
  const nonReviewSections = steps.filter((s): s is InterviewSectionId => s !== "review");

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

  function goToQuestionIndex(nextIndex: number) {
    if (!activeInterview) return;
    const clamped = Math.max(0, Math.min(questions.length - 1, nextIndex));
    const target = questions[clamped];
    setStatusMessage("");
    setStatusError(false);
    setWeightConflicts([]);
    onChangeInterview({
      ...activeInterview,
      currentStep: target.section,
      currentQuestionId: target.id,
    });
  }

  function jumpToSection(section: InterviewStepId) {
    const idx = questions.findIndex((q) => q.section === section);
    if (idx >= 0) {
      goToQuestionIndex(idx);
    }
  }

  async function handleSaveLater() {
    if (!activeInterview) return;
    setSavingDraft(true);
    setStatusError(false);
    try {
      await onSaveDraft({
        ...activeInterview,
        currentStep: currentQuestion.section,
        currentQuestionId: currentQuestion.id,
      });
      setStatusMessage("Draft saved at this question. You can close this tab or resume anytime.");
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
    const match = findConflictingSuggestedPreference(editedPreferences, conflict);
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
    setSelectedPreferenceKeys((current) => {
      if (current.has(match.key)) return current;
      const next = new Set(current);
      next.add(match.key);
      return next;
    });
    setWeightConflicts((current) => current.filter((item) => item !== conflict));
  }

  async function handleConfirmAndSave() {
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

  const settingDiffRows = isReview
    ? buildSettingsDiffRows(settings, editedSettings, settingExplanations)
    : [];
  const prefDiffRows = isReview ? buildPreferenceDiffRows(preferences, editedPreferences) : [];

  const matchedInterestQ = interestQuestionMap.get(currentQuestion.id);
  const matchedBenefitQ = benefitQuestionMap.get(currentQuestion.id);

  function renderQuestionBody() {
    if (currentQuestion.kind === "intro" && currentQuestion.section !== "review") {
      const intro = INTERVIEW_SECTION_INTROS[currentQuestion.section];
      const sectionQuestionCount = questions.filter(
        (q) => q.section === currentQuestion.section && q.kind === "question",
      ).length;
      const sectionNumber = nonReviewSections.indexOf(currentQuestion.section) + 1;

      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
              <SectionIcon section={currentQuestion.section} />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="accent" className="tabular-nums">
                  {nonReviewSections.length > 1
                    ? `Section ${sectionNumber} of ${nonReviewSections.length}`
                    : "Standalone section"}
                </Badge>
                <Badge variant="neutral" className="tabular-nums">
                  {sectionQuestionCount} {sectionQuestionCount === 1 ? "question" : "questions"}
                </Badge>
              </div>
              <p className="text-xs text-ink-muted">
                You can retake this section on its own anytime later.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                What this configures
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-primary">{intro.configures}</p>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                How it affects matching
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-primary">
                {intro.affectsMatching}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {intro.topics.map((topic) => (
              <Badge key={topic} variant="neutral">
                {topic}
              </Badge>
            ))}
          </div>
        </div>
      );
    }

    if (currentQuestion.id === "skills_preset") {
      const help = WEIGHT_HELP.skillsMinimum;
      return (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5 text-xs text-ink-secondary">
            <span>{help.summary}</span>
            <InfoPopover
              label={help.label}
              details={help.details}
              example={help.example}
              align="left"
            />
          </div>
          <PresetSelector
            name="skills-preset"
            value={answers.skillsPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ skillsPreset: next })}
          />
        </div>
      );
    }

    if (currentQuestion.id === "skills_tuning") {
      const partialHelp = WEIGHT_HELP.skillPartialCredit;
      const ratioHelp = WEIGHT_HELP.essentialBonusRatio;
      return (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="iv-skills-strictness"
              label="When a posting lists skills you haven't used yet"
              hint="Used if you selected I'm not sure yet for the Skills minimum."
            >
              <select
                id="iv-skills-strictness"
                value={answers.skillsFollowupStrictness}
                disabled={disabled}
                onChange={(event) =>
                  updateAnswers({
                    skillsFollowupStrictness: event.target
                      .value as InterviewAnswers["skillsFollowupStrictness"],
                  })
                }
                className={inputClassName(false)}
              >
                <option value="flexible">
                  Show stretch roles (suggests 0.55 if unsure)
                </option>
                <option value="balanced">
                  Balance existing skills &amp; growth (suggests 0.7 if unsure)
                </option>
                <option value="must_haves">
                  Meet most listed essentials (suggests 0.8 if unsure)
                </option>
              </select>
            </Field>

            <Field
              htmlFor="iv-skills-partial"
              label="Credit for partial / transferable skills"
              labelAction={
                <InfoPopover
                  label={partialHelp.label}
                  details={partialHelp.details}
                  example={partialHelp.example}
                  align="right"
                />
              }
              hint={partialHelp.summary}
            >
              <select
                id="iv-skills-partial"
                value={answers.skillsFollowupPartial}
                disabled={disabled}
                onChange={(event) =>
                  updateAnswers({
                    skillsFollowupPartial: event.target
                      .value as InterviewAnswers["skillsFollowupPartial"],
                  })
                }
                className={inputClassName(false)}
              >
                <option value="half">Standard half credit (0.5)</option>
                <option value="generous">Generous credit for adjacent tools (0.7)</option>
                <option value="strict">Conservative partial credit (0.25)</option>
              </select>
            </Field>
          </div>

          <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5">
                <label
                  htmlFor="iv-skills-ratio-slider"
                  className="text-sm font-medium text-ink-primary"
                >
                  Essential-to-bonus skill weight ratio
                </label>
                <InfoPopover
                  label={ratioHelp.label}
                  details={ratioHelp.details}
                  example={ratioHelp.example}
                  align="left"
                />
              </div>
              <Badge variant="accent" className="tabular-nums">
                {formatDecimalValue(answers.skillsRatio)} : 1
              </Badge>
            </div>
            <p className="text-xs text-ink-secondary">{ratioHelp.summary}</p>
            <input
              id="iv-skills-ratio-slider"
              type="range"
              min="0.5"
              max="5"
              step="0.1"
              value={answers.skillsRatio}
              aria-valuetext={`${formatDecimalValue(answers.skillsRatio)} to 1 essential to bonus ratio`}
              onChange={(event) => updateAnswers({ skillsRatio: Number(event.target.value) })}
              disabled={disabled}
              className="w-full cursor-pointer"
            />
            <div className="flex justify-between text-[11px] text-ink-muted">
              <span>0.5 : 1</span>
              <span>2.0 : 1 (default)</span>
              <span>5.0 : 1</span>
            </div>
          </div>
        </div>
      );
    }

    if (currentQuestion.id === "interests_preset") {
      const help = WEIGHT_HELP.interestsMinimum;
      return (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5 text-xs text-ink-secondary">
            <span>{help.summary}</span>
            <InfoPopover
              label={help.label}
              details={help.details}
              example={help.example}
              align="left"
            />
          </div>
          <PresetSelector
            name="interests-preset"
            value={answers.interestsPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ interestsPreset: next })}
          />
        </div>
      );
    }

    if (currentQuestion.id === "interests_unsure_followup") {
      return (
        <Field htmlFor="iv-interests-openness" label="How selective should Interests matching be?">
          <select
            id="iv-interests-openness"
            value={answers.interestsFollowupOpenness}
            disabled={disabled}
            onChange={(event) =>
              updateAnswers({
                interestsFollowupOpenness: event.target
                  .value as InterviewAnswers["interestsFollowupOpenness"],
              })
            }
            className={inputClassName(false)}
          >
            <option value="broad">Open to exploring varied work (suggests 0.55)</option>
            <option value="balanced">Solid interest alignment (suggests 0.7)</option>
            <option value="focused">Only closely matching target work (suggests 0.8)</option>
          </select>
        </Field>
      );
    }

    if (currentQuestion.id === "interests_dimensions") {
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          {DIMENSION_CHOICES.map((dim, idx) => {
            const help = WEIGHT_HELP[dim.helpKey];
            return (
              <Field
                key={dim.key}
                htmlFor={`iv-dim-${dim.pool}`}
                label={POOL_META[dim.pool].label}
                labelAction={
                  <InfoPopover
                    label={help.label}
                    details={help.details}
                    example={help.example}
                    align={idx % 2 === 0 ? "left" : "right"}
                  />
                }
                hint={help.summary}
              >
                <select
                  id={`iv-dim-${dim.pool}`}
                  value={answers[dim.key]}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({ [dim.key]: event.target.value as DimensionImportance })
                  }
                  className={inputClassName(false)}
                >
                  <option value="high">High priority (weight 1.5)</option>
                  <option value="medium">Standard priority (weight 1.0)</option>
                  <option value="low">Lower priority (weight 0.5)</option>
                  <option value="skip">Do not score this dimension (weight 0.0)</option>
                </select>
              </Field>
            );
          })}
        </div>
      );
    }

    if (matchedInterestQ) {
      return (
        <SegmentedScalePicker
          name={`iv-q-${matchedInterestQ.key}`}
          value={answers.scaleResponses[matchedInterestQ.key] ?? "unanswered"}
          examples={matchedInterestQ.examples}
          unsureFollowup={matchedInterestQ.unsureFollowup}
          disabled={disabled}
          onChange={(next) => updateScaleResponse(matchedInterestQ.key, next)}
        />
      );
    }

    if (currentQuestion.id === "practical_preset") {
      const help = WEIGHT_HELP.practicalFitMinimum;
      return (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5 text-xs text-ink-secondary">
            <span>{help.summary}</span>
            <InfoPopover
              label={help.label}
              details={help.details}
              example={help.example}
              align="left"
            />
          </div>
          <PresetSelector
            name="practical-preset"
            value={answers.practicalPreset}
            disabled={disabled}
            onChange={(next) => updateAnswers({ practicalPreset: next })}
          />
        </div>
      );
    }

    if (currentQuestion.id === "practical_unsure_followup") {
      return (
        <Field htmlFor="iv-practical-openness" label="How flexible are your practical requirements?">
          <select
            id="iv-practical-openness"
            value={answers.practicalFollowupOpenness}
            disabled={disabled}
            onChange={(event) =>
              updateAnswers({
                practicalFollowupOpenness: event.target
                  .value as InterviewAnswers["practicalFollowupOpenness"],
              })
            }
            className={inputClassName(false)}
          >
            <option value="flexible">Flexible for the right developer role (suggests 0.55)</option>
            <option value="balanced">Standard practical fit (suggests 0.7)</option>
            <option value="strict">Must meet almost all practical targets (suggests 0.8)</option>
          </select>
        </Field>
      );
    }

    if (currentQuestion.id === "practical_salary") {
      return (
        <div className="space-y-4">
          <SegmentedScalePicker
            name="iv-salary-scale"
            value={answers.salaryScale}
            examples="Set your preferred target (scores 1.0) and zero-score cutoff (scores 0.0). Posted ranges score both ends."
            unsureFollowup="You can mark 'I'm not sure yet' now and refine numbers in Scoring settings once you see local role ranges."
            disabled={disabled}
            onChange={(next) => updateAnswers({ salaryScale: next })}
          />
          {answers.salaryScale !== "unanswered" &&
            answers.salaryScale !== "0" &&
            answers.salaryScale !== "unsure" && (
              <div className="grid gap-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4 sm:grid-cols-3">
                <Field htmlFor="iv-salary-target" label="Preferred target (1.0)">
                  <input
                    id="iv-salary-target"
                    type="number"
                    min="0"
                    step="100"
                    value={answers.salaryTarget}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ salaryTarget: event.target.value })}
                    className={inputClassName(false, "tabular-nums")}
                  />
                </Field>
                <Field htmlFor="iv-salary-zero" label="Zero-score floor (0.0)">
                  <input
                    id="iv-salary-zero"
                    type="number"
                    min="0"
                    step="100"
                    value={answers.salaryZero}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ salaryZero: event.target.value })}
                    className={inputClassName(false, "tabular-nums")}
                  />
                </Field>
                <Field htmlFor="iv-salary-unit" label="Unit">
                  <input
                    id="iv-salary-unit"
                    type="text"
                    maxLength={40}
                    value={answers.salaryUnit}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ salaryUnit: event.target.value })}
                    className={inputClassName(false)}
                  />
                </Field>
              </div>
            )}
        </div>
      );
    }

    if (currentQuestion.id === "practical_work_arrangement") {
      return (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field htmlFor="iv-work-choice" label="Preferred arrangement">
              <select
                id="iv-work-choice"
                value={answers.workArrangementChoice}
                disabled={disabled}
                onChange={(event) =>
                  updateAnswers({
                    workArrangementChoice: event.target
                      .value as InterviewAnswers["workArrangementChoice"],
                  })
                }
                className={inputClassName(false)}
              >
                <option value="unanswered">Skip for now</option>
                <option value="remote_first">Remote-first (remote 1.0, hybrid 0.6, on-site 0.1)</option>
                <option value="hybrid_flexible">Flexible hybrid (hybrid 1.0, remote 0.9, on-site 0.4)</option>
                <option value="onsite_preferred">On-site preferred (on-site 1.0, hybrid 0.7, remote 0.2)</option>
                <option value="unsure">I&apos;m not sure yet</option>
              </select>
            </Field>
            <Field htmlFor="iv-work-scale" label="Importance">
              <select
                id="iv-work-scale"
                value={answers.workArrangementScale}
                disabled={disabled}
                onChange={(event) =>
                  updateAnswers({
                    workArrangementScale: event.target.value as InterviewScaleAnswer,
                  })
                }
                className={inputClassName(false)}
              >
                <option value="unanswered">Default (Strongly prefer if chosen)</option>
                {SCALE_SEGMENTS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                <option value="unsure">I&apos;m not sure yet</option>
              </select>
            </Field>
          </div>
          {answers.workArrangementChoice === "onsite_preferred" && (
            <Field
              htmlFor="iv-hybrid-policy"
              label="If a hybrid role doesn't state whether daily office access is available"
            >
              <select
                id="iv-hybrid-policy"
                value={answers.unclearHybridOfficePolicy}
                disabled={disabled}
                onChange={(event) =>
                  updateAnswers({
                    unclearHybridOfficePolicy: event.target.value as HybridOfficePolicy,
                  })
                }
                className={inputClassName(false)}
              >
                <option value="needs_review">Needs review — ask me to confirm daily office access</option>
                <option value="pass">Pass — assume daily office access (1.0)</option>
              </select>
            </Field>
          )}
        </div>
      );
    }

    if (currentQuestion.id === "practical_commute") {
      return (
        <div className="space-y-4">
          <SegmentedScalePicker
            name="iv-commute-scale"
            value={answers.commuteScale}
            examples="Example: 25 minutes or less scores 1.0, scaling down to 0.0 at 75 minutes."
            disabled={disabled}
            onChange={(next) => updateAnswers({ commuteScale: next })}
          />
          {answers.commuteScale !== "unanswered" &&
            answers.commuteScale !== "0" &&
            answers.commuteScale !== "unsure" && (
              <div className="grid gap-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4 sm:grid-cols-2">
                <Field htmlFor="iv-commute-target" label="Preferred max commute (minutes, 1.0)">
                  <input
                    id="iv-commute-target"
                    type="number"
                    min="0"
                    step="5"
                    value={answers.commuteTarget}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ commuteTarget: event.target.value })}
                    className={inputClassName(false, "tabular-nums")}
                  />
                </Field>
                <Field htmlFor="iv-commute-zero" label="Too long commute (minutes, 0.0)">
                  <input
                    id="iv-commute-zero"
                    type="number"
                    min="0"
                    step="5"
                    value={answers.commuteZero}
                    disabled={disabled}
                    onChange={(event) => updateAnswers({ commuteZero: event.target.value })}
                    className={inputClassName(false, "tabular-nums")}
                  />
                </Field>
              </div>
            )}
        </div>
      );
    }

    if (currentQuestion.id === "practical_languages") {
      return (
        <div className="space-y-4">
          <SegmentedScalePicker
            name="iv-lang-scale"
            value={answers.languagesScale}
            examples="Example: English-first engineering team, or Finnish + English workplace."
            disabled={disabled}
            onChange={(next) => updateAnswers({ languagesScale: next })}
          />
          {answers.languagesScale !== "unanswered" && (
            <Field htmlFor="iv-lang-notes" label="Preferred working language(s)">
              <input
                id="iv-lang-notes"
                type="text"
                maxLength={500}
                placeholder="e.g. English, Finnish"
                value={answers.languagesNotes}
                disabled={disabled}
                onChange={(event) => updateAnswers({ languagesNotes: event.target.value })}
                className={inputClassName(false)}
              />
            </Field>
          )}
        </div>
      );
    }

    if (currentQuestion.id === "practical_contract") {
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="iv-contract-choice" label="Contract preference">
            <select
              id="iv-contract-choice"
              value={answers.contractChoice}
              disabled={disabled}
              onChange={(event) =>
                updateAnswers({
                  contractChoice: event.target.value as InterviewAnswers["contractChoice"],
                })
              }
              className={inputClassName(false)}
            >
              <option value="unanswered">Skip for now</option>
              <option value="permanent">Permanent preferred</option>
              <option value="either">Permanent or fixed-term</option>
              <option value="unsure">I&apos;m not sure yet</option>
            </select>
          </Field>
          <Field htmlFor="iv-contract-scale" label="Importance">
            <select
              id="iv-contract-scale"
              value={answers.contractScale}
              disabled={disabled}
              onChange={(event) =>
                updateAnswers({ contractScale: event.target.value as InterviewScaleAnswer })
              }
              className={inputClassName(false)}
            >
              <option value="unanswered">Default (Nice to have if chosen)</option>
              {SCALE_SEGMENTS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              <option value="unsure">I&apos;m not sure yet</option>
            </select>
          </Field>
        </div>
      );
    }

    if (currentQuestion.id === "practical_seniority") {
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="iv-seniority-choice" label="Target level">
            <select
              id="iv-seniority-choice"
              value={answers.seniorityChoice}
              disabled={disabled}
              onChange={(event) =>
                updateAnswers({
                  seniorityChoice: event.target.value as InterviewAnswers["seniorityChoice"],
                })
              }
              className={inputClassName(false)}
            >
              <option value="unanswered">Skip for now</option>
              <option value="junior_entry">Junior / entry-level developer</option>
              <option value="mid_level">Mid-level developer</option>
              <option value="any">Open across levels</option>
              <option value="unsure">I&apos;m not sure yet</option>
            </select>
          </Field>
          <Field htmlFor="iv-seniority-scale" label="Importance">
            <select
              id="iv-seniority-scale"
              value={answers.seniorityScale}
              disabled={disabled}
              onChange={(event) =>
                updateAnswers({ seniorityScale: event.target.value as InterviewScaleAnswer })
              }
              className={inputClassName(false)}
            >
              <option value="unanswered">Default (Nice to have if chosen)</option>
              {SCALE_SEGMENTS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              <option value="unsure">I&apos;m not sure yet</option>
            </select>
          </Field>
        </div>
      );
    }

    if (currentQuestion.id === "practical_travel") {
      return (
        <SegmentedScalePicker
          name="iv-travel-scale"
          value={answers.travelScale}
          examples="Example: occasional team offsites are fine, but frequent client travel is avoided."
          disabled={disabled}
          onChange={(next) => updateAnswers({ travelScale: next })}
        />
      );
    }

    if (currentQuestion.id === "practical_benefits_mode") {
      const modeHelp = WEIGHT_HELP.benefitsMode;
      const bonusHelp = WEIGHT_HELP.benefitsMaxBonus;
      const coreHelp = WEIGHT_HELP.practicalCoreWeight;
      const benefitsHelp = WEIGHT_HELP.practicalBenefitsWeight;
      return (
        <div className="space-y-4">
          <Field
            htmlFor="iv-benefits-mode"
            label="Benefits mode"
            labelAction={
              <InfoPopover
                label={modeHelp.label}
                details={modeHelp.details}
                example={modeHelp.example}
                align="left"
              />
            }
            hint={modeHelp.summary}
          >
            <select
              id="iv-benefits-mode"
              value={answers.benefitsMode}
              disabled={disabled}
              onChange={(event) =>
                updateAnswers({ benefitsMode: event.target.value as BenefitsMode })
              }
              className={inputClassName(false)}
            >
              <option value="capped_bonus">Capped bonus (default — perks only add a boost)</option>
              <option value="weighted">Weighted — perks share weight with core criteria</option>
            </select>
          </Field>

          {answers.benefitsMode === "capped_bonus" ? (
            <Field
              htmlFor="iv-benefits-bonus"
              label="Max bonus (0.0 to 0.5)"
              labelAction={
                <InfoPopover
                  label={bonusHelp.label}
                  details={bonusHelp.details}
                  example={bonusHelp.example}
                  align="left"
                />
              }
              hint={bonusHelp.summary}
            >
              <input
                id="iv-benefits-bonus"
                type="number"
                min="0"
                max="0.5"
                step="0.05"
                value={answers.benefitsMaxBonus}
                disabled={disabled}
                onChange={(event) => updateAnswers({ benefitsMaxBonus: event.target.value })}
                className={inputClassName(false, "tabular-nums")}
              />
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                htmlFor="iv-practical-core-weight"
                label="Core practical weight"
                labelAction={
                  <InfoPopover
                    label={coreHelp.label}
                    details={coreHelp.details}
                    example={coreHelp.example}
                    align="left"
                  />
                }
                hint={coreHelp.summary}
              >
                <input
                  id="iv-practical-core-weight"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.05"
                  value={answers.practicalCoreWeight}
                  disabled={disabled}
                  onChange={(event) => updateAnswers({ practicalCoreWeight: event.target.value })}
                  className={inputClassName(false, "tabular-nums")}
                />
              </Field>
              <Field
                htmlFor="iv-practical-benefits-weight"
                label="Benefits weight"
                labelAction={
                  <InfoPopover
                    label={benefitsHelp.label}
                    details={benefitsHelp.details}
                    example={benefitsHelp.example}
                    align="right"
                  />
                }
                hint={benefitsHelp.summary}
              >
                <input
                  id="iv-practical-benefits-weight"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.05"
                  value={answers.practicalBenefitsWeight}
                  disabled={disabled}
                  onChange={(event) =>
                    updateAnswers({ practicalBenefitsWeight: event.target.value })
                  }
                  className={inputClassName(false, "tabular-nums")}
                />
              </Field>
            </div>
          )}
        </div>
      );
    }

    if (matchedBenefitQ) {
      return (
        <SegmentedScalePicker
          name={`iv-q-${matchedBenefitQ.key}`}
          value={answers.scaleResponses[matchedBenefitQ.key] ?? "unanswered"}
          examples={matchedBenefitQ.examples}
          unsureFollowup={matchedBenefitQ.unsureFollowup}
          disabled={disabled}
          onChange={(next) => updateScaleResponse(matchedBenefitQ.key, next)}
        />
      );
    }

    // Review diff screen
    return (
      <div className="space-y-5">
        {settingDiffRows.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-ink-primary">
                Suggested settings ({selectedSettingFields.size}/{settingDiffRows.length} selected)
              </h4>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() =>
                    setSelectedSettingFields(new Set(settingDiffRows.map((row) => row.field)))
                  }
                >
                  Select all
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setSelectedSettingFields(new Set())}
                >
                  Select none
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border-subtle">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-surface-subtle text-ink-secondary">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Apply</th>
                    <th className="px-3 py-2.5 font-semibold">Setting</th>
                    <th className="px-3 py-2.5 font-semibold">Current</th>
                    <th className="px-3 py-2.5 font-semibold">Suggested (editable)</th>
                    <th className="px-3 py-2.5 font-semibold">Why</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {settingDiffRows.map((row) => {
                    const checked = selectedSettingFields.has(row.field);
                    return (
                      <tr
                        key={row.field}
                        className={checked ? "bg-surface-card" : "bg-surface-subtle/30 opacity-65"}
                      >
                        <td className="px-3 py-2.5">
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
                        <th className="px-3 py-2.5 font-medium text-ink-primary">{row.label}</th>
                        <td className="tabular-nums px-3 py-2.5 text-ink-secondary">
                          {row.currentDisplay}
                        </td>
                        <td className="px-3 py-2.5">
                          {row.field === "benefitsMode" ? (
                            <select
                              aria-label={`Suggested ${row.label}`}
                              value={String(editedSettings.benefitsMode ?? "capped_bonus")}
                              disabled={disabled}
                              onChange={(event) =>
                                handleEditedSettingTextChange("benefitsMode", event.target.value)
                              }
                              className={inputClassName(false, "!py-1 !px-2 !text-xs min-w-[8rem]")}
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
                              value={String(
                                editedSettings.unclearHybridOfficePolicy ?? "needs_review",
                              )}
                              disabled={disabled}
                              onChange={(event) =>
                                handleEditedSettingTextChange(
                                  "unclearHybridOfficePolicy",
                                  event.target.value,
                                )
                              }
                              className={inputClassName(false, "!py-1 !px-2 !text-xs min-w-[8rem]")}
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
                              className={inputClassName(
                                false,
                                "tabular-nums !w-24 !py-1 !px-2 !text-xs",
                              )}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-ink-muted">{row.explanation}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {prefDiffRows.length > 0 ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-ink-primary">
                Suggested preferences ({selectedPreferenceKeys.size}/{prefDiffRows.length} selected)
              </h4>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() =>
                    setSelectedPreferenceKeys(new Set(prefDiffRows.map((row) => row.key)))
                  }
                >
                  Select all
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setSelectedPreferenceKeys(new Set())}
                >
                  Select none
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border-subtle">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-surface-subtle text-ink-secondary">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Apply</th>
                    <th className="px-3 py-2.5 font-semibold">Preference</th>
                    <th className="px-3 py-2.5 font-semibold">Change</th>
                    <th className="px-3 py-2.5 font-semibold">Current</th>
                    <th className="px-3 py-2.5 font-semibold">Suggested (editable)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {prefDiffRows.map((row) => {
                    const checked = selectedPreferenceKeys.has(row.key);
                    const scaleSelectValue: InterviewScaleAnswer =
                      row.item.input.status === "unsure"
                        ? "unsure"
                        : (String(row.item.input.preferenceValue ?? 0) as InterviewScaleAnswer);
                    const missingNumericBounds =
                      row.item.input.valueType === "numeric_range" &&
                      (row.item.input.targetValue === null ||
                        row.item.input.zeroScoreValue === null);

                    return (
                      <tr
                        key={row.key}
                        className={checked ? "bg-surface-card" : "bg-surface-subtle/30 opacity-65"}
                      >
                        <td className="px-3 py-2.5">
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
                        <th className="space-y-1 px-3 py-2.5">
                          <div className="font-medium text-ink-primary">{row.label}</div>
                          <Badge variant="neutral">{POOL_META[row.pool].label}</Badge>
                        </th>
                        <td className="px-3 py-2.5">
                          <Badge
                            variant={
                              row.changeType === "new"
                                ? "positive"
                                : row.changeType === "update"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {row.changeType === "new"
                              ? "New"
                              : row.changeType === "update"
                                ? "Update"
                                : "Unchanged"}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 text-ink-secondary">{row.currentSummary}</td>
                        <td className="px-3 py-2.5">
                          <div className="space-y-1.5 min-w-[12rem]">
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
                              className={inputClassName(false, "!py-1 !px-2 !text-xs")}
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

                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-ink-muted">Multiplier</span>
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
                                className={inputClassName(
                                  false,
                                  "tabular-nums !w-20 !py-1 !px-2 !text-xs",
                                )}
                              />
                            </div>

                            {missingNumericBounds && (
                              <p className="text-[11px] text-warning-ink">
                                Go back to Base salary to set differing target and floor bounds.
                              </p>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="text-xs text-ink-secondary">
            No new preference answers were selected — only your selected settings above will be
            updated.
          </p>
        )}

        {weightConflicts.length > 0 && (
          <AlertBanner variant="error" title="Pool weight rule conflict (409)">
            <ul className="mt-2 space-y-2">
              {weightConflicts.map((c, idx) => {
                const hasEditableMatch =
                  findConflictingSuggestedPreference(editedPreferences, c) !== undefined;
                return (
                  <li key={`${c.pool}-${c.direction}-${idx}`} className="space-y-1.5">
                    <p>{formatWeightConflictMessage(c)}</p>
                    {hasEditableMatch && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={disabled}
                        onClick={() => applyMaxAllowedMultiplier(c)}
                      >
                        Use max allowed multiplier ({formatDecimalValue(c.maxAllowedMultiplier)})
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </AlertBanner>
        )}
      </div>
    );
  }

  return (
    <div ref={interviewContainerRef} className="space-y-5">
      {/* Header & Stepper */}
      <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-ink-primary">
              {SCOPE_TITLES[activeInterview.scope]}
            </h3>
            <Badge variant="accent" className="tabular-nums">
              {isReview
                ? "Review"
                : isIntro
                  ? "Section intro"
                  : `Question ${currentQuestionOrdinal} of ${actualQuestions.length}`}
            </Badge>
          </div>
          <span className="tabular-nums text-xs font-medium text-ink-muted">
            {progressPercent}%
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Interview progress"
          className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
        >
          <div
            className={[
              "h-full rounded-full bg-accent transition-all duration-300",
              progressPercent >= 100
                ? "w-full"
                : progressPercent >= 90
                  ? "w-11/12"
                  : progressPercent >= 80
                    ? "w-4/5"
                    : progressPercent >= 70
                      ? "w-3/4"
                      : progressPercent >= 60
                        ? "w-3/5"
                        : progressPercent >= 50
                          ? "w-1/2"
                          : progressPercent >= 40
                            ? "w-2/5"
                            : progressPercent >= 30
                              ? "w-1/3"
                              : progressPercent >= 20
                                ? "w-1/5"
                                : progressPercent >= 10
                                  ? "w-1/12"
                                  : "w-1",
            ].join(" ")}
          />
        </div>

        <nav aria-label="Interview sections" className="flex flex-wrap gap-1.5">
          {steps.map((step, idx) => {
            const active = idx === currentSectionIndex;
            const completed = idx < currentSectionIndex;
            return (
              <button
                key={step}
                type="button"
                disabled={disabled}
                onClick={() => jumpToSection(step)}
                className={[
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-accent-border bg-accent-soft text-accent-ink"
                    : completed
                      ? "border-positive-border bg-positive-soft text-positive-ink"
                      : "border-border-subtle bg-surface-subtle text-ink-muted hover:text-ink-primary",
                ].join(" ")}
              >
                {completed && <Check className="h-3 w-3" aria-hidden="true" />}
                <span>{STEP_SHORT_LABELS[step]}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Single Focused Question Card (or Section Intro / wide Review Diff Card) */}
      <section
        aria-labelledby="active-interview-question-heading"
        className={[
          "rounded-xl border p-5 shadow-xs sm:p-7",
          isReview
            ? "w-full border-border-subtle bg-surface-card"
            : isIntro
              ? "mx-auto w-full max-w-3xl border-accent-border bg-surface-card"
              : "mx-auto w-full max-w-3xl border-border-subtle bg-surface-card",
        ].join(" ")}
      >
        <div className="mb-5 space-y-1">
          {currentQuestion.subtitle && !isReview && (
            <p className="text-xs font-semibold uppercase tracking-wider text-accent-ink">
              {currentQuestion.subtitle}
            </p>
          )}
          <h4
            id="active-interview-question-heading"
            className="text-lg font-semibold leading-snug text-ink-primary"
          >
            {currentQuestion.title}
          </h4>
          {isReview && currentQuestion.subtitle && (
            <p className="text-xs text-ink-secondary">{currentQuestion.subtitle}</p>
          )}
        </div>

        <div key={currentQuestion.id}>{renderQuestionBody()}</div>
      </section>

      {statusMessage !== "" && (
        <AlertBanner variant={statusError ? "error" : "success"}>{statusMessage}</AlertBanner>
      )}

      {/* Sticky Bottom Navigation Bar */}
      <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-strong bg-surface-card/95 px-4 py-3 shadow-md backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || questionIndex === 0}
            onClick={() => goToQuestionIndex(questionIndex - 1)}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Previous
          </Button>
          <Button
            variant="ghost"
            size="sm"
            loading={savingDraft}
            disabled={busy || confirming}
            onClick={() => void handleSaveLater()}
          >
            <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
            Save &amp; continue later
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => void handleDiscard()}
            className="text-danger-ink hover:bg-danger-soft"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {hasServerDraft ? "Discard draft" : "Discard"}
          </Button>
        </div>

        <div className="flex items-center gap-3">
          {!isReview ? (
            <>
              <span className="hidden text-xs text-ink-muted sm:inline">
                Press{" "}
                <kbd className="rounded border border-border-strong bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-primary">
                  Enter
                </kbd>{" "}
                to continue
              </span>
              <Button
                variant="primary"
                disabled={disabled}
                onClick={() => goToQuestionIndex(questionIndex + 1)}
              >
                {isIntro
                  ? "Start section"
                  : questions[questionIndex + 1]?.section === "review"
                    ? "Review suggestions"
                    : "Next"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              loading={confirming}
              disabled={
                disabled ||
                (selectedSettingFields.size === 0 && selectedPreferenceKeys.size === 0)
              }
              onClick={() => void handleConfirmAndSave()}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              {confirming ? "Confirming…" : "Confirm & save"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
