import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Tabs, type TabItem } from "./components/ui/Tabs.tsx";
import type { ProfileTab } from "./hash-nav.ts";
import { CvImportPanel } from "./CvImportPanel.tsx";
import { ProfileDetailsSection } from "./ProfileDetailsSection.tsx";
import { ProfileFactsSection } from "./ProfileFactsSection.tsx";
import { ProfileLinksSection } from "./ProfileLinksSection.tsx";
import { ProfileSkillsSection } from "./ProfileSkillsSection.tsx";
import {
  applyFactToSkills,
  applySkillToFacts,
  createDefaultProfile,
  removeFactFromSkills,
  removeSkillFromFacts,
  type CareerFact,
  type CareerProfile,
  type ProfileLink,
  type ProfileSkill,
} from "./profile.ts";
import { getProfileBundle } from "./profile-api.ts";

interface CareerProfileWorkspaceProps {
  activeTab: ProfileTab;
  busy: boolean;
  onSelectTab: (tab: ProfileTab) => void;
  onSessionExpired: () => void;
}

export function CareerProfileWorkspace({
  activeTab,
  busy,
  onSelectTab,
  onSessionExpired,
}: CareerProfileWorkspaceProps) {
  const [profile, setProfile] = useState<CareerProfile>(createDefaultProfile);
  const [links, setLinks] = useState<ProfileLink[]>([]);
  const [skills, setSkills] = useState<ProfileSkill[]>([]);
  const [facts, setFacts] = useState<CareerFact[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const loadBundle = useCallback(
    async (isCancelled: () => boolean) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setLoading(true);
      setLoadError("");

      try {
        const result = await getProfileBundle();
        if (isCancelled() || !mountedRef.current || requestIdRef.current !== requestId) {
          return;
        }
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        setProfile(result.bundle.profile);
        setLinks(result.bundle.links);
        setSkills(result.bundle.skills);
        setFacts(result.bundle.facts);
      } catch {
        if (isCancelled() || !mountedRef.current || requestIdRef.current !== requestId) {
          return;
        }
        setLoadError("Could not load career profile.");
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

  const confirmedFactCount = useMemo(
    () => facts.filter((fact) => fact.confirmed).length,
    [facts],
  );
  const unconfirmedFactCount = facts.length - confirmedFactCount;
  const unconfirmedSkillCount = useMemo(
    () => skills.filter((skill) => !skill.confirmed).length,
    [skills],
  );

  const tabs: readonly TabItem<ProfileTab>[] = [
    { id: "details", label: "Details" },
    {
      id: "facts",
      label: "Career facts",
      count: facts.length,
      attention: unconfirmedFactCount > 0,
      attentionLabel: `${unconfirmedFactCount} unconfirmed career facts`,
    },
    {
      id: "skills",
      label: "Skills",
      count: skills.length,
      attention: unconfirmedSkillCount > 0,
      attentionLabel: `${unconfirmedSkillCount} unconfirmed skills`,
    },
    { id: "links", label: "Links", count: links.length },
  ];

  function handleSkillCreated(created: ProfileSkill) {
    setSkills((current) => [...current, created]);
    setFacts((current) => applySkillToFacts(current, created));
  }

  function handleSkillUpdated(updated: ProfileSkill) {
    setSkills((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
    setFacts((current) => applySkillToFacts(current, updated));
  }

  function handleSkillDeleted(skillId: number) {
    setSkills((current) => current.filter((item) => item.id !== skillId));
    setFacts((current) => removeSkillFromFacts(current, skillId));
  }

  function handleFactCreated(created: CareerFact) {
    setFacts((current) => [...current, created]);
    setSkills((current) => applyFactToSkills(current, created));
  }

  function handleFactUpdated(updated: CareerFact) {
    setFacts((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
    setSkills((current) => applyFactToSkills(current, updated));
  }

  function handleFactDeleted(factId: number) {
    setFacts((current) => current.filter((item) => item.id !== factId));
    setSkills((current) => removeFactFromSkills(current, factId));
  }

  return (
    <section className="space-y-5" aria-labelledby="career-profile-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="career-profile-heading"
            className="text-xl font-semibold tracking-tight text-ink-primary"
          >
            Career profile
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage application contact details, confirmed career facts, skills, and custom links.
          </p>
        </div>

        {!loading && loadError === "" && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={unconfirmedFactCount > 0 ? "warning" : "positive"}
              className="tabular-nums"
            >
              {confirmedFactCount}/{facts.length} facts confirmed
            </Badge>
            <Badge variant="neutral" className="tabular-nums">
              {skills.length} skills
            </Badge>
            <Badge variant="neutral" className="tabular-nums">
              {links.length} links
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
          <span>Loading career profile…</span>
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
          <CvImportPanel
            onImportComplete={() => void loadBundle(() => false)}
            onSessionExpired={onSessionExpired}
          />

          <Tabs
            tabs={tabs}
            activeTab={activeTab}
            ariaLabel="Career profile sections"
            idPrefix="profile"
            onSelect={onSelectTab}
          />

          <div
            id={`profile-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`profile-tab-${activeTab}`}
            tabIndex={0}
          >
            {activeTab === "details" && (
              <ProfileDetailsSection
                profile={profile}
                busy={busy}
                onProfileSaved={setProfile}
                onSessionExpired={onSessionExpired}
              />
            )}
            {activeTab === "facts" && (
              <ProfileFactsSection
                facts={facts}
                skills={skills}
                busy={busy}
                onFactCreated={handleFactCreated}
                onFactUpdated={handleFactUpdated}
                onFactDeleted={handleFactDeleted}
                onSessionExpired={onSessionExpired}
              />
            )}
            {activeTab === "skills" && (
              <ProfileSkillsSection
                skills={skills}
                facts={facts}
                busy={busy}
                onSkillCreated={handleSkillCreated}
                onSkillUpdated={handleSkillUpdated}
                onSkillDeleted={handleSkillDeleted}
                onFactCreated={handleFactCreated}
                onSessionExpired={onSessionExpired}
              />
            )}
            {activeTab === "links" && (
              <ProfileLinksSection
                links={links}
                busy={busy}
                onLinksChanged={setLinks}
                onSessionExpired={onSessionExpired}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
