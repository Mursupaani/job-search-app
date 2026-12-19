import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Trash2, X } from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Tabs, type TabItem } from "./components/ui/Tabs.tsx";
import type { MatchingTab } from "./hash-nav.ts";
import {
  MatchingInterviewSection,
  type ActiveInterviewState,
} from "./MatchingInterviewSection.tsx";
import { MatchingPreferencesSection } from "./MatchingPreferencesSection.tsx";
import { MatchingSettingsSection } from "./MatchingSettingsSection.tsx";
import {
  INTEREST_POOLS,
  INTERVIEW_SCOPE_LABELS,
  createDefaultMatchingSettings,
  createInitialInterviewAnswers,
  fromInterviewDraftPayload,
  getInterviewQuestions,
  getStepsForScope,
  toInterviewDraftBody,
  type InterviewDraftPayload,
  type InterviewScope,
  type MatchingSettings,
  type PreferenceRecord,
} from "./matching.ts";
import {
  discardInterviewDraft,
  getMatchingBundle,
  saveInterviewDraft,
} from "./matching-api.ts";

interface MatchingWorkspaceProps {
  activeTab: MatchingTab;
  busy: boolean;
  onSelectTab: (tab: MatchingTab) => void;
  onSessionExpired: () => void;
}

export function MatchingWorkspace({
  activeTab,
  busy,
  onSelectTab,
  onSessionExpired,
}: MatchingWorkspaceProps) {
  const [settings, setSettings] = useState<MatchingSettings>(createDefaultMatchingSettings);
  const [preferences, setPreferences] = useState<PreferenceRecord[]>([]);
  const [interviewDraft, setInterviewDraft] = useState<InterviewDraftPayload | null>(null);
  const [activeInterview, setActiveInterview] = useState<ActiveInterviewState | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [bannerStatus, setBannerStatus] = useState("");
  const [bannerError, setBannerError] = useState(false);
  const [discardingDraft, setDiscardingDraft] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const loadBundle = useCallback(
    async (isCancelled: () => boolean) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setLoading(true);
      setLoadError("");

      try {
        const result = await getMatchingBundle();
        if (isCancelled() || !mountedRef.current || requestIdRef.current !== requestId) {
          return;
        }
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        setSettings(result.bundle.settings);
        setPreferences(result.bundle.preferences);
        setInterviewDraft(result.bundle.interviewDraft);
      } catch {
        if (isCancelled() || !mountedRef.current || requestIdRef.current !== requestId) {
          return;
        }
        setLoadError("Could not load matching settings.");
      } finally {
        if (!isCancelled() && mountedRef.current && requestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    [onSessionExpired],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void loadBundle(() => cancelled);
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [loadBundle]);

  const counts = useMemo(() => {
    let interests = 0;
    let practical = 0;
    for (const pref of preferences) {
      if (INTEREST_POOLS.includes(pref.pool as (typeof INTEREST_POOLS)[number])) {
        interests += 1;
      } else {
        practical += 1;
      }
    }
    return { interests, practical };
  }, [preferences]);

  const savedDraftLabel = useMemo(() => {
    if (!interviewDraft) return null;
    const restored = fromInterviewDraftPayload(interviewDraft);
    const questions = getInterviewQuestions(restored.scope, restored.answers);
    const index = questions.findIndex((q) => q.id === restored.currentQuestionId);
    const matched = index >= 0 ? questions[index] : undefined;
    const actualQuestions = questions.filter((q) => q.kind === "question");
    const questionOrdinal =
      matched && matched.kind === "question"
        ? actualQuestions.findIndex((q) => q.id === matched.id) + 1
        : -1;
    const title = matched ? matched.title : String(restored.currentStep).replace("_", " ");
    return {
      scope: INTERVIEW_SCOPE_LABELS[restored.scope],
      position:
        restored.currentStep === "review"
          ? "Review"
          : matched?.kind === "intro"
            ? "Section intro"
            : questionOrdinal > 0
              ? `Question ${questionOrdinal} of ${actualQuestions.length}`
              : restored.currentStep,
      title,
      updatedAt: new Date(interviewDraft.updatedAt).toLocaleString(),
    };
  }, [interviewDraft]);

  const tabs: readonly TabItem<MatchingTab>[] = [
    {
      id: "interview",
      label: "Guided interview",
      attention: Boolean(interviewDraft && !activeInterview),
      attentionLabel: "Saved interview draft available",
    },
    { id: "preferences", label: "Preferences", count: preferences.length },
    { id: "settings", label: "Scoring settings" },
  ];

  function handleStartInterview(scope: InterviewScope) {
    const steps = getStepsForScope(scope);
    const answers = createInitialInterviewAnswers(scope);
    const questions = getInterviewQuestions(scope, answers);
    setActiveInterview({
      scope,
      currentStep: steps[0],
      currentQuestionId: questions[0].id,
      answers,
    });
    onSelectTab("interview");
    setBannerStatus("");
    setBannerError(false);
  }

  function handleResumeDraft() {
    if (!interviewDraft) return;
    const restored = fromInterviewDraftPayload(interviewDraft);
    setActiveInterview(restored);
    onSelectTab("interview");
    setBannerStatus("");
    setBannerError(false);
  }

  async function handleSaveDraft(state: ActiveInterviewState) {
    const body = toInterviewDraftBody(
      state.scope,
      state.currentStep,
      state.answers,
      state.currentQuestionId,
    );
    const result = await saveInterviewDraft(body);
    if (result.status === "unauthenticated") {
      onSessionExpired();
      return;
    }
    if (result.status === "validation-error") {
      throw new Error(result.message);
    }
    setInterviewDraft(result.interviewDraft);
  }

  async function handleDiscardDraft() {
    setDiscardingDraft(true);
    setBannerStatus("");
    setBannerError(false);
    try {
      if (interviewDraft) {
        const result = await discardInterviewDraft();
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        setInterviewDraft(null);
      }
      setActiveInterview(null);
      setBannerStatus("Interview draft discarded.");
    } catch {
      setBannerError(true);
      setBannerStatus("Could not discard interview draft.");
      throw new Error("Discard failed");
    } finally {
      setDiscardingDraft(false);
    }
  }

  function handleInterviewConfirmed(
    nextSettings: MatchingSettings,
    nextPreferences: PreferenceRecord[],
  ) {
    setSettings(nextSettings);
    setPreferences(nextPreferences);
    setInterviewDraft(null);
    setActiveInterview(null);
    setBannerError(false);
    setBannerStatus("Setup interview changes applied and saved.");
    onSelectTab("settings");
  }

  return (
    <section className="space-y-5" aria-labelledby="matching-workspace-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="matching-workspace-heading"
            className="text-xl font-semibold tracking-tight text-ink-primary"
          >
            Matching
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Step through the guided interview or tune your preferences and scoring rules.
          </p>
        </div>

        {!loading && loadError === "" && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={settings.setupCompletedAt ? "positive" : "warning"}>
              {settings.setupCompletedAt ? "Setup completed" : "Setup not completed"}
            </Badge>
            <Badge variant="neutral" className="tabular-nums">
              {counts.interests} interests · {counts.practical} practical
            </Badge>
          </div>
        )}
      </div>

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 py-8 text-sm text-ink-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>Loading matching settings…</span>
        </div>
      )}

      {loadError !== "" && (
        <AlertBanner
          variant="error"
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadBundle(() => false)}
            >
              Try again
            </Button>
          }
        >
          {loadError}
        </AlertBanner>
      )}

      {!loading && loadError === "" && (
        <div className="space-y-5">
          {interviewDraft && !activeInterview && savedDraftLabel && (
            <AlertBanner
              variant="info"
              title="Saved interview draft ready to resume"
              actions={
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || discardingDraft}
                    onClick={handleResumeDraft}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume draft
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    loading={discardingDraft}
                    disabled={busy}
                    onClick={() => void handleDiscardDraft().catch(() => {})}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Discard
                  </Button>
                </>
              }
            >
              <span>{savedDraftLabel.scope}</span> ·{" "}
              {savedDraftLabel.position} ({savedDraftLabel.title}) · Saved{" "}
              {savedDraftLabel.updatedAt}
            </AlertBanner>
          )}

          {bannerStatus !== "" && (
            <AlertBanner
              variant={bannerError ? "error" : "success"}
              actions={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Dismiss message"
                  onClick={() => setBannerStatus("")}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              }
            >
              {bannerStatus}
            </AlertBanner>
          )}

          <Tabs
            tabs={tabs}
            activeTab={activeTab}
            ariaLabel="Matching sections"
            idPrefix="matching"
            onSelect={onSelectTab}
          />

          <div
            id={`matching-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`matching-tab-${activeTab}`}
            tabIndex={0}
          >
            {activeTab === "interview" && (
              <MatchingInterviewSection
                settings={settings}
                preferences={preferences}
                hasServerDraft={interviewDraft !== null}
                activeInterview={activeInterview}
                busy={busy}
                onStartInterview={handleStartInterview}
                onChangeInterview={setActiveInterview}
                onSaveDraft={handleSaveDraft}
                onDiscardInterview={handleDiscardDraft}
                onInterviewConfirmed={handleInterviewConfirmed}
                onSessionExpired={onSessionExpired}
              />
            )}

            {activeTab === "preferences" && (
              <MatchingPreferencesSection
                preferences={preferences}
                busy={busy}
                onPreferenceCreated={(created) =>
                  setPreferences((current) => [...current, created])
                }
                onPreferenceUpdated={(updated) =>
                  setPreferences((current) =>
                    current.map((p) => (p.id === updated.id ? updated : p)),
                  )
                }
                onPreferenceDeleted={(id) =>
                  setPreferences((current) => current.filter((p) => p.id !== id))
                }
                onSessionExpired={onSessionExpired}
              />
            )}

            {activeTab === "settings" && (
              <MatchingSettingsSection
                settings={settings}
                busy={busy}
                onSettingsSaved={setSettings}
                onSessionExpired={onSessionExpired}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
