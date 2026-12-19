import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  MatchingInterviewSection,
  type ActiveInterviewState,
} from "./MatchingInterviewSection.tsx";
import { MatchingPreferencesSection } from "./MatchingPreferencesSection.tsx";
import { MatchingSettingsSection } from "./MatchingSettingsSection.tsx";
import {
  INTEREST_POOLS,
  createDefaultMatchingSettings,
  createInitialInterviewAnswers,
  fromInterviewDraftPayload,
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
  busy: boolean;
  onSessionExpired: () => void;
}

type MatchingTab = "interview" | "settings";

const TAB_ORDER: readonly MatchingTab[] = ["interview", "settings"];

export function MatchingWorkspace({
  busy,
  onSessionExpired,
}: MatchingWorkspaceProps) {
  const [settings, setSettings] = useState<MatchingSettings>(createDefaultMatchingSettings);
  const [preferences, setPreferences] = useState<PreferenceRecord[]>([]);
  const [interviewDraft, setInterviewDraft] = useState<InterviewDraftPayload | null>(null);
  const [activeInterview, setActiveInterview] = useState<ActiveInterviewState | null>(null);
  const [activeTab, setActiveTab] = useState<MatchingTab>("interview");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [bannerStatus, setBannerStatus] = useState("");
  const [bannerError, setBannerError] = useState(false);
  const [discardingDraft, setDiscardingDraft] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const interviewTabRef = useRef<HTMLButtonElement | null>(null);
  const settingsTabRef = useRef<HTMLButtonElement | null>(null);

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
        if (result.bundle.settings.setupCompletedAt && !result.bundle.interviewDraft) {
          setActiveTab("settings");
        }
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

  function focusTab(tab: MatchingTab) {
    setActiveTab(tab);
    if (tab === "interview") {
      interviewTabRef.current?.focus();
    } else {
      settingsTabRef.current?.focus();
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: MatchingTab) {
    const idx = TAB_ORDER.indexOf(current);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab(TAB_ORDER[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab(TAB_ORDER[TAB_ORDER.length - 1]);
    }
  }

  function handleStartInterview(scope: InterviewScope) {
    const steps = getStepsForScope(scope);
    setActiveInterview({
      scope,
      currentStep: steps[0],
      answers: createInitialInterviewAnswers(scope),
    });
    setActiveTab("interview");
    setBannerStatus("");
    setBannerError(false);
  }

  function handleResumeDraft() {
    if (!interviewDraft) return;
    const restored = fromInterviewDraftPayload(interviewDraft);
    setActiveInterview(restored);
    setActiveTab("interview");
    setBannerStatus("");
    setBannerError(false);
  }

  async function handleSaveDraft(state: ActiveInterviewState) {
    const body = toInterviewDraftBody(state.scope, state.currentStep, state.answers);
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
    setActiveTab("settings");
  }

  return (
    <section className="workspace" aria-labelledby="matching-workspace-heading">
      <div className="workspace-header">
        <div>
          <h2 id="matching-workspace-heading">Matching</h2>
          <p className="section-subtitle">
            Complete the guided setup interview or tune your scoring minimums, weights, and custom preferences.
          </p>
        </div>
        {!loading && loadError === "" && (
          <div className="matching-summary-badges">
            <span
              className={
                settings.setupCompletedAt ? "badge badge-confirmed" : "badge badge-unconfirmed"
              }
            >
              {settings.setupCompletedAt ? "Setup completed" : "Setup not completed"}
            </span>
            <p className="profile-summary-counts">
              {counts.interests} interests · {counts.practical} practical preferences
            </p>
          </div>
        )}
      </div>

      {loading && (
        <p role="status" aria-live="polite" className="status-message">
          Loading matching settings…
        </p>
      )}

      {loadError !== "" && (
        <div className="load-error-box">
          <p role="status" aria-live="polite" className="status-message status-error">
            {loadError}
          </p>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void loadBundle(() => false)}
          >
            Try again
          </button>
        </div>
      )}

      {!loading && loadError === "" && (
        <div className="profile-sections">
          {interviewDraft && !activeInterview && (
            <div className="draft-resume-banner" role="region" aria-label="Saved interview draft">
              <div>
                <strong>Saved interview draft available</strong>
                <p className="field-hint">
                  Scope: {interviewDraft.draft.scope.replace("_", " ")} · Step:{" "}
                  {String(interviewDraft.draft.currentStep).replace("_", " ")} · Last saved{" "}
                  {new Date(interviewDraft.updatedAt).toLocaleString()}
                </p>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="primary-button small-button"
                  disabled={busy || discardingDraft}
                  onClick={handleResumeDraft}
                >
                  Resume draft
                </button>
                <button
                  type="button"
                  className="secondary-button small-button danger-button"
                  disabled={busy || discardingDraft}
                  onClick={() => void handleDiscardDraft().catch(() => {})}
                >
                  {discardingDraft ? "Discarding…" : "Discard draft"}
                </button>
              </div>
            </div>
          )}

          {bannerStatus !== "" && (
            <p
              role={bannerError ? "alert" : "status"}
              aria-live="polite"
              className={bannerError ? "status-message status-error" : "status-message"}
            >
              {bannerStatus}
            </p>
          )}

          <div className="matching-tablist" role="tablist" aria-label="Matching sections">
            <button
              ref={interviewTabRef}
              id="matching-tab-interview"
              type="button"
              role="tab"
              aria-selected={activeTab === "interview"}
              aria-controls="matching-panel-interview"
              tabIndex={activeTab === "interview" ? 0 : -1}
              className={
                activeTab === "interview"
                  ? "nav-button nav-button-active"
                  : "nav-button"
              }
              onClick={() => setActiveTab("interview")}
              onKeyDown={(event) => handleTabKeyDown(event, "interview")}
            >
              Guided interview
            </button>
            <button
              ref={settingsTabRef}
              id="matching-tab-settings"
              type="button"
              role="tab"
              aria-selected={activeTab === "settings"}
              aria-controls="matching-panel-settings"
              tabIndex={activeTab === "settings" ? 0 : -1}
              className={
                activeTab === "settings"
                  ? "nav-button nav-button-active"
                  : "nav-button"
              }
              onClick={() => setActiveTab("settings")}
              onKeyDown={(event) => handleTabKeyDown(event, "settings")}
            >
              Settings &amp; preferences ({preferences.length})
            </button>
          </div>

          <div
            id="matching-panel-interview"
            role="tabpanel"
            aria-labelledby="matching-tab-interview"
            tabIndex={0}
            hidden={activeTab !== "interview"}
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
          </div>

          <div
            id="matching-panel-settings"
            role="tabpanel"
            aria-labelledby="matching-tab-settings"
            tabIndex={0}
            hidden={activeTab !== "settings"}
          >
            {activeTab === "settings" && (
              <div className="profile-sections">
                <MatchingSettingsSection
                  settings={settings}
                  busy={busy}
                  onSettingsSaved={setSettings}
                  onSessionExpired={onSessionExpired}
                />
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
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
