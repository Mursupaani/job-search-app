import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  busy: boolean;
  onSessionExpired: () => void;
}

export function CareerProfileWorkspace({
  busy,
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
    <section className="workspace" aria-labelledby="career-profile-heading">
      <div className="workspace-header">
        <div>
          <h2 id="career-profile-heading">Career profile</h2>
          <p className="section-subtitle">
            Manage your application contact details, links, skills, and confirmed career facts.
          </p>
        </div>
        {!loading && loadError === "" && (
          <p className="profile-summary-counts">
            {links.length} links · {skills.length} skills · {confirmedFactCount}/{facts.length} facts confirmed
          </p>
        )}
      </div>

      {loading && (
        <p role="status" aria-live="polite" className="status-message">
          Loading career profile…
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
          <nav className="section-jump-nav" aria-label="Career profile sections">
            <a href="#profile-details-section">Application details</a>
            <a href="#profile-links-section">Custom links</a>
            <a href="#profile-skills-section">Skills</a>
            <a href="#profile-facts-section">Career facts</a>
          </nav>

          <ProfileDetailsSection
            profile={profile}
            busy={busy}
            onProfileSaved={setProfile}
            onSessionExpired={onSessionExpired}
          />

          <ProfileLinksSection
            links={links}
            busy={busy}
            onLinksChanged={setLinks}
            onSessionExpired={onSessionExpired}
          />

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

          <ProfileFactsSection
            facts={facts}
            skills={skills}
            busy={busy}
            onFactCreated={handleFactCreated}
            onFactUpdated={handleFactUpdated}
            onFactDeleted={handleFactDeleted}
            onSessionExpired={onSessionExpired}
          />
        </div>
      )}
    </section>
  );
}
