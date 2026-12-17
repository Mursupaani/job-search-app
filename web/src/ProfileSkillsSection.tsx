import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  factCategories,
  factCategoryLabels,
  profileSourceLabels,
  skillCategories,
  skillCategoryLabels,
  validateSkillDraft,
  validateSkillUsageFactDraft,
  type CareerFact,
  type FactCategory,
  type ProfileSkill,
  type SkillCategory,
  type SkillDraft,
  type SkillField,
  type SkillUsageFactDraft,
  type SkillUsageFactField,
} from "./profile.ts";
import {
  createCareerFact,
  createProfileSkill,
  deleteProfileSkill,
  setSkillConfirmed,
  updateProfileSkill,
} from "./profile-api.ts";

interface ProfileSkillsSectionProps {
  skills: ProfileSkill[];
  facts: CareerFact[];
  busy: boolean;
  onSkillCreated: (skill: ProfileSkill) => void;
  onSkillUpdated: (skill: ProfileSkill) => void;
  onSkillDeleted: (skillId: number) => void;
  onFactCreated: (fact: CareerFact) => void;
  onSessionExpired: () => void;
}

type SkillFilter = "all" | SkillCategory;

function emptySkillDraft(): SkillDraft {
  return {
    name: "",
    category: "technical",
    proficiency: "",
    notes: "",
    factIds: [],
  };
}

function emptyUsageFactDraft(): SkillUsageFactDraft {
  return {
    category: "experience",
    title: "",
    summary: "",
    outcomes: "",
    context: "",
    startMonth: "",
    endMonth: "",
    duration: "",
    recency: "",
  };
}

function toggleNumericId(ids: number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

export function ProfileSkillsSection({
  skills,
  facts,
  busy,
  onSkillCreated,
  onSkillUpdated,
  onSkillDeleted,
  onFactCreated,
  onSessionExpired,
}: ProfileSkillsSectionProps) {
  const [filter, setFilter] = useState<SkillFilter>("all");
  const [showAddForm, setShowAddForm] = useState(false);

  const [addDraft, setAddDraft] = useState<SkillDraft>(emptySkillDraft);
  const [addErrors, setAddErrors] = useState<Partial<Record<SkillField, string>>>({});
  const [includeUsageFact, setIncludeUsageFact] = useState(false);
  const [usageDraft, setUsageDraft] = useState<SkillUsageFactDraft>(emptyUsageFactDraft);
  const [usageErrors, setUsageErrors] = useState<Partial<Record<SkillUsageFactField, string>>>({});
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<SkillDraft>(emptySkillDraft);
  const [editErrors, setEditErrors] = useState<Partial<Record<SkillField, string>>>({});
  const [savingEdit, setSavingEdit] = useState(false);

  const [busySkillId, setBusySkillId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  const factById = useMemo(() => new Map(facts.map((fact) => [fact.id, fact])), [facts]);
  const technicalCount = useMemo(
    () => skills.filter((skill) => skill.category === "technical").length,
    [skills],
  );
  const professionalCount = useMemo(
    () => skills.filter((skill) => skill.category === "professional").length,
    [skills],
  );
  const visibleSkills = useMemo(
    () => (filter === "all" ? skills : skills.filter((skill) => skill.category === filter)),
    [skills, filter],
  );

  function resetAddForm() {
    setAddDraft(emptySkillDraft());
    setAddErrors({});
    setIncludeUsageFact(false);
    setUsageDraft(emptyUsageFactDraft());
    setUsageErrors({});
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const skillValidation = validateSkillDraft(addDraft);
    const usageValidation = includeUsageFact ? validateSkillUsageFactDraft(usageDraft) : null;

    const nextSkillErrors = skillValidation.ok ? {} : skillValidation.fieldErrors;
    const nextUsageErrors =
      usageValidation && !usageValidation.ok ? usageValidation.fieldErrors : {};

    if (!skillValidation.ok || (usageValidation && !usageValidation.ok)) {
      setAddErrors(nextSkillErrors);
      setUsageErrors(nextUsageErrors);
      setStatusError(true);
      setStatusMessage(
        !skillValidation.ok
          ? skillValidation.error
          : usageValidation && !usageValidation.ok
            ? usageValidation.error
            : "Check the skill fields.",
      );
      return;
    }

    setAddErrors({});
    setUsageErrors({});
    setAdding(true);
    setStatusError(false);
    setStatusMessage("Saving skill…");

    try {
      const skillResult = await createProfileSkill(skillValidation.value);
      if (skillResult.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (skillResult.status === "conflict") {
        setAddErrors({ name: skillResult.message });
        setStatusError(true);
        setStatusMessage(skillResult.message);
        return;
      }
      if (skillResult.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(skillResult.message);
        return;
      }

      onSkillCreated(skillResult.skill);

      if (usageValidation && usageValidation.ok) {
        try {
          const factResult = await createCareerFact({
            ...usageValidation.value,
            skillIds: [skillResult.skill.id],
          });
          if (factResult.status === "unauthenticated") {
            onSessionExpired();
            return;
          }
          if (factResult.status === "validation-error") {
            resetAddForm();
            setShowAddForm(false);
            setStatusError(true);
            setStatusMessage(
              `Saved skill "${skillResult.skill.name}", but could not save usage details: ${factResult.message}`,
            );
            return;
          }
          onFactCreated(factResult.fact);
          resetAddForm();
          setShowAddForm(false);
          setStatusError(false);
          setStatusMessage(
            `Added skill "${skillResult.skill.name}" and linked unconfirmed career fact "${factResult.fact.title}".`,
          );
          return;
        } catch {
          resetAddForm();
          setShowAddForm(false);
          setStatusError(true);
          setStatusMessage(
            `Saved skill "${skillResult.skill.name}", but could not save the linked usage details. You can add it under Career facts.`,
          );
          return;
        }
      }

      resetAddForm();
      setShowAddForm(false);
      setStatusError(false);
      setStatusMessage(`Added skill "${skillResult.skill.name}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not add skill.");
    } finally {
      setAdding(false);
    }
  }

  function startEditing(skill: ProfileSkill) {
    setEditingId(skill.id);
    setEditDraft({
      name: skill.name,
      category: skill.category,
      proficiency: skill.proficiency ?? "",
      notes: skill.notes ?? "",
      factIds: [...skill.factIds],
    });
    setEditErrors({});
    setStatusMessage("");
    setStatusError(false);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>, skillId: number) {
    event.preventDefault();
    const validation = validateSkillDraft(editDraft);
    if (!validation.ok) {
      setEditErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setEditErrors({});
    setSavingEdit(true);
    setStatusError(false);
    setStatusMessage("Saving skill…");

    try {
      const result = await updateProfileSkill(skillId, validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onSkillDeleted(skillId);
        setEditingId(null);
        setStatusError(true);
        setStatusMessage("That skill was already removed.");
        return;
      }
      if (result.status === "conflict") {
        setEditErrors({ name: result.message });
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onSkillUpdated(result.skill);
      setEditingId(null);
      setStatusError(false);
      setStatusMessage(`Updated skill "${result.skill.name}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not update skill.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleConfirm(skill: ProfileSkill) {
    const nextConfirmed = !skill.confirmed;
    setBusySkillId(skill.id);
    setStatusError(false);
    setStatusMessage(
      nextConfirmed ? `Confirming "${skill.name}"…` : `Unconfirming "${skill.name}"…`,
    );

    try {
      const result = await setSkillConfirmed(skill.id, nextConfirmed);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onSkillDeleted(skill.id);
        setStatusError(true);
        setStatusMessage("That skill was already removed.");
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onSkillUpdated(result.skill);
      setStatusError(false);
      setStatusMessage(
        result.skill.confirmed
          ? `Confirmed skill "${result.skill.name}".`
          : `Marked skill "${result.skill.name}" unconfirmed.`,
      );
    } catch {
      setStatusError(true);
      setStatusMessage("Could not update skill confirmation.");
    } finally {
      setBusySkillId(null);
    }
  }

  async function handleDelete(skill: ProfileSkill) {
    setBusySkillId(skill.id);
    setStatusError(false);
    setStatusMessage(`Removing "${skill.name}"…`);

    try {
      const result = await deleteProfileSkill(skill.id);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onSkillDeleted(skill.id);
        setStatusError(true);
        setStatusMessage("That skill was already removed.");
        return;
      }
      onSkillDeleted(skill.id);
      if (editingId === skill.id) {
        setEditingId(null);
      }
      setStatusError(false);
      setStatusMessage(`Removed skill "${skill.name}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not remove skill.");
    } finally {
      setBusySkillId(null);
    }
  }

  return (
    <section
      id="profile-skills-section"
      className="profile-section"
      aria-labelledby="profile-skills-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="profile-skills-heading">Skills ({skills.length})</h3>
          <p className="section-subtitle">
            Track technical and professional skills and link them to career facts showing where you applied them.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button"
          aria-expanded={showAddForm}
          disabled={busy}
          onClick={() => {
            setShowAddForm((open) => !open);
            setAddErrors({});
            setUsageErrors({});
          }}
        >
          {showAddForm ? "Close" : "Add skill"}
        </button>
      </div>

      <div className="filter-group" role="group" aria-label="Filter skills by category">
        <button
          type="button"
          className={filter === "all" ? "filter-button filter-button-active" : "filter-button"}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          All ({skills.length})
        </button>
        <button
          type="button"
          className={filter === "technical" ? "filter-button filter-button-active" : "filter-button"}
          aria-pressed={filter === "technical"}
          onClick={() => setFilter("technical")}
        >
          Technical ({technicalCount})
        </button>
        <button
          type="button"
          className={
            filter === "professional" ? "filter-button filter-button-active" : "filter-button"
          }
          aria-pressed={filter === "professional"}
          onClick={() => setFilter("professional")}
        >
          Professional ({professionalCount})
        </button>
      </div>

      {showAddForm && (
        <form
          className="inline-card-form"
          noValidate
          onSubmit={(event) => void handleAddSubmit(event)}
        >
          <div className="field-grid">
            <div className="field">
              <label htmlFor="new-skill-name">Skill name</label>
              <input
                id="new-skill-name"
                name="name"
                value={addDraft.name}
                aria-invalid={addErrors.name ? "true" : undefined}
                aria-describedby={addErrors.name ? "new-skill-name-error" : undefined}
                onChange={(event) => {
                  setAddDraft((current) => ({ ...current, name: event.target.value }));
                  if (addErrors.name) {
                    setAddErrors((current) => ({ ...current, name: undefined }));
                  }
                }}
              />
              {addErrors.name && (
                <p id="new-skill-name-error" className="field-error" role="alert">
                  {addErrors.name}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="new-skill-category">Category</label>
              <select
                id="new-skill-category"
                name="category"
                value={addDraft.category}
                aria-invalid={addErrors.category ? "true" : undefined}
                aria-describedby={addErrors.category ? "new-skill-category-error" : undefined}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    category: event.target.value as SkillCategory,
                  }))
                }
              >
                {skillCategories.map((category) => (
                  <option key={category} value={category}>
                    {skillCategoryLabels[category]}
                  </option>
                ))}
              </select>
              {addErrors.category && (
                <p id="new-skill-category-error" className="field-error" role="alert">
                  {addErrors.category}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="new-skill-proficiency">Proficiency (optional)</label>
              <input
                id="new-skill-proficiency"
                name="proficiency"
                value={addDraft.proficiency}
                aria-invalid={addErrors.proficiency ? "true" : undefined}
                aria-describedby={addErrors.proficiency ? "new-skill-proficiency-error" : undefined}
                onChange={(event) => {
                  setAddDraft((current) => ({ ...current, proficiency: event.target.value }));
                  if (addErrors.proficiency) {
                    setAddErrors((current) => ({ ...current, proficiency: undefined }));
                  }
                }}
              />
              {addErrors.proficiency && (
                <p id="new-skill-proficiency-error" className="field-error" role="alert">
                  {addErrors.proficiency}
                </p>
              )}
            </div>
          </div>

          <div className="field">
            <label htmlFor="new-skill-notes">Notes (optional)</label>
            <textarea
              id="new-skill-notes"
              name="notes"
              rows={2}
              value={addDraft.notes}
              aria-invalid={addErrors.notes ? "true" : undefined}
              aria-describedby={addErrors.notes ? "new-skill-notes-error" : undefined}
              onChange={(event) => {
                setAddDraft((current) => ({ ...current, notes: event.target.value }));
                if (addErrors.notes) {
                  setAddErrors((current) => ({ ...current, notes: undefined }));
                }
              }}
            />
            {addErrors.notes && (
              <p id="new-skill-notes-error" className="field-error" role="alert">
                {addErrors.notes}
              </p>
            )}
          </div>

          {facts.length > 0 && (
            <fieldset className="checkbox-group">
              <legend>Link existing career facts (optional)</legend>
              <div className="checkbox-list">
                {facts.map((fact) => (
                  <label key={fact.id} className="checkbox-cell">
                    <input
                      type="checkbox"
                      checked={addDraft.factIds.includes(fact.id)}
                      onChange={() =>
                        setAddDraft((current) => ({
                          ...current,
                          factIds: toggleNumericId(current.factIds, fact.id),
                        }))
                      }
                    />
                    <span>
                      {fact.title} ({factCategoryLabels[fact.category]})
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <div className="usage-toggle">
            <label className="checkbox-cell">
              <input
                type="checkbox"
                checked={includeUsageFact}
                onChange={(event) => {
                  setIncludeUsageFact(event.target.checked);
                  if (!event.target.checked) {
                    setUsageErrors({});
                  }
                }}
              />
              <span>How I used this skill (also save a linked career fact)</span>
            </label>
          </div>

          {includeUsageFact && (
            <fieldset className="usage-fieldset">
              <legend>How I used this skill</legend>
              <p className="field-hint">
                Saved as a linked career fact (starts unconfirmed so you can review it).
              </p>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="skill-usage-category">Fact category</label>
                  <select
                    id="skill-usage-category"
                    value={usageDraft.category}
                    aria-invalid={usageErrors.category ? "true" : undefined}
                    aria-describedby={usageErrors.category ? "skill-usage-category-error" : undefined}
                    onChange={(event) =>
                      setUsageDraft((current) => ({
                        ...current,
                        category: event.target.value as FactCategory,
                      }))
                    }
                  >
                    {factCategories.map((category) => (
                      <option key={category} value={category}>
                        {factCategoryLabels[category]}
                      </option>
                    ))}
                  </select>
                  {usageErrors.category && (
                    <p id="skill-usage-category-error" className="field-error" role="alert">
                      {usageErrors.category}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="skill-usage-title">Role or project title</label>
                  <input
                    id="skill-usage-title"
                    value={usageDraft.title}
                    aria-invalid={usageErrors.title ? "true" : undefined}
                    aria-describedby={usageErrors.title ? "skill-usage-title-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, title: event.target.value }));
                      if (usageErrors.title) {
                        setUsageErrors((current) => ({ ...current, title: undefined }));
                      }
                    }}
                  />
                  {usageErrors.title && (
                    <p id="skill-usage-title-error" className="field-error" role="alert">
                      {usageErrors.title}
                    </p>
                  )}
                </div>
              </div>

              <div className="field">
                <label htmlFor="skill-usage-summary">How you applied this skill</label>
                <textarea
                  id="skill-usage-summary"
                  rows={3}
                  value={usageDraft.summary}
                  aria-invalid={usageErrors.summary ? "true" : undefined}
                  aria-describedby={usageErrors.summary ? "skill-usage-summary-error" : undefined}
                  onChange={(event) => {
                    setUsageDraft((current) => ({ ...current, summary: event.target.value }));
                    if (usageErrors.summary) {
                      setUsageErrors((current) => ({ ...current, summary: undefined }));
                    }
                  }}
                />
                {usageErrors.summary && (
                  <p id="skill-usage-summary-error" className="field-error" role="alert">
                    {usageErrors.summary}
                  </p>
                )}
              </div>

              <div className="field-grid">
                <div className="field">
                  <label htmlFor="skill-usage-outcomes">Outcomes (optional)</label>
                  <textarea
                    id="skill-usage-outcomes"
                    rows={2}
                    value={usageDraft.outcomes}
                    aria-invalid={usageErrors.outcomes ? "true" : undefined}
                    aria-describedby={usageErrors.outcomes ? "skill-usage-outcomes-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, outcomes: event.target.value }));
                      if (usageErrors.outcomes) {
                        setUsageErrors((current) => ({ ...current, outcomes: undefined }));
                      }
                    }}
                  />
                  {usageErrors.outcomes && (
                    <p id="skill-usage-outcomes-error" className="field-error" role="alert">
                      {usageErrors.outcomes}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="skill-usage-context">Context (optional)</label>
                  <textarea
                    id="skill-usage-context"
                    rows={2}
                    value={usageDraft.context}
                    aria-invalid={usageErrors.context ? "true" : undefined}
                    aria-describedby={usageErrors.context ? "skill-usage-context-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, context: event.target.value }));
                      if (usageErrors.context) {
                        setUsageErrors((current) => ({ ...current, context: undefined }));
                      }
                    }}
                  />
                  {usageErrors.context && (
                    <p id="skill-usage-context-error" className="field-error" role="alert">
                      {usageErrors.context}
                    </p>
                  )}
                </div>
              </div>

              <div className="field-grid">
                <div className="field">
                  <label htmlFor="skill-usage-start">Start month (optional)</label>
                  <input
                    id="skill-usage-start"
                    placeholder="YYYY-MM"
                    value={usageDraft.startMonth}
                    aria-invalid={usageErrors.startMonth ? "true" : undefined}
                    aria-describedby={usageErrors.startMonth ? "skill-usage-start-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, startMonth: event.target.value }));
                      if (usageErrors.startMonth) {
                        setUsageErrors((current) => ({ ...current, startMonth: undefined }));
                      }
                    }}
                  />
                  {usageErrors.startMonth && (
                    <p id="skill-usage-start-error" className="field-error" role="alert">
                      {usageErrors.startMonth}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="skill-usage-end">End month (optional)</label>
                  <input
                    id="skill-usage-end"
                    placeholder="YYYY-MM"
                    value={usageDraft.endMonth}
                    aria-invalid={usageErrors.endMonth ? "true" : undefined}
                    aria-describedby={usageErrors.endMonth ? "skill-usage-end-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, endMonth: event.target.value }));
                      if (usageErrors.endMonth) {
                        setUsageErrors((current) => ({ ...current, endMonth: undefined }));
                      }
                    }}
                  />
                  {usageErrors.endMonth && (
                    <p id="skill-usage-end-error" className="field-error" role="alert">
                      {usageErrors.endMonth}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="skill-usage-duration">Duration (optional)</label>
                  <input
                    id="skill-usage-duration"
                    value={usageDraft.duration}
                    aria-invalid={usageErrors.duration ? "true" : undefined}
                    aria-describedby={usageErrors.duration ? "skill-usage-duration-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, duration: event.target.value }));
                      if (usageErrors.duration) {
                        setUsageErrors((current) => ({ ...current, duration: undefined }));
                      }
                    }}
                  />
                  {usageErrors.duration && (
                    <p id="skill-usage-duration-error" className="field-error" role="alert">
                      {usageErrors.duration}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="skill-usage-recency">Recency (optional)</label>
                  <input
                    id="skill-usage-recency"
                    value={usageDraft.recency}
                    aria-invalid={usageErrors.recency ? "true" : undefined}
                    aria-describedby={usageErrors.recency ? "skill-usage-recency-error" : undefined}
                    onChange={(event) => {
                      setUsageDraft((current) => ({ ...current, recency: event.target.value }));
                      if (usageErrors.recency) {
                        setUsageErrors((current) => ({ ...current, recency: undefined }));
                      }
                    }}
                  />
                  {usageErrors.recency && (
                    <p id="skill-usage-recency-error" className="field-error" role="alert">
                      {usageErrors.recency}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>
          )}

          <div className="button-row">
            <button type="submit" className="primary-button" disabled={adding || busy}>
              {adding ? "Saving…" : "Save skill"}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={adding}
              onClick={() => {
                setShowAddForm(false);
                resetAddForm();
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <p
        role="status"
        aria-live="polite"
        className={statusError ? "status-message status-error" : "status-message"}
      >
        {statusMessage}
      </p>

      {visibleSkills.length === 0 ? (
        <p className="empty-state">
          {skills.length === 0
            ? "No skills saved yet."
            : "No skills match the selected category."}
        </p>
      ) : (
        <ul className="profile-list">
          {visibleSkills.map((skill) => {
            const isEditing = editingId === skill.id;
            const isBusy = busy || busySkillId === skill.id;
            const linkedFacts = skill.factIds
              .map((factId) => factById.get(factId))
              .filter((fact): fact is CareerFact => fact !== undefined);

            return (
              <li key={skill.id} className="profile-item">
                {isEditing ? (
                  <form
                    className="inline-card-form"
                    noValidate
                    onSubmit={(event) => void handleEditSubmit(event, skill.id)}
                  >
                    <div className="field-grid">
                      <div className="field">
                        <label htmlFor={`edit-skill-name-${skill.id}`}>Skill name</label>
                        <input
                          id={`edit-skill-name-${skill.id}`}
                          value={editDraft.name}
                          aria-invalid={editErrors.name ? "true" : undefined}
                          aria-describedby={
                            editErrors.name ? `edit-skill-name-error-${skill.id}` : undefined
                          }
                          onChange={(event) => {
                            setEditDraft((current) => ({ ...current, name: event.target.value }));
                            if (editErrors.name) {
                              setEditErrors((current) => ({ ...current, name: undefined }));
                            }
                          }}
                        />
                        {editErrors.name && (
                          <p
                            id={`edit-skill-name-error-${skill.id}`}
                            className="field-error"
                            role="alert"
                          >
                            {editErrors.name}
                          </p>
                        )}
                      </div>

                      <div className="field">
                        <label htmlFor={`edit-skill-category-${skill.id}`}>Category</label>
                        <select
                          id={`edit-skill-category-${skill.id}`}
                          value={editDraft.category}
                          aria-invalid={editErrors.category ? "true" : undefined}
                          aria-describedby={
                            editErrors.category
                              ? `edit-skill-category-error-${skill.id}`
                              : undefined
                          }
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              category: event.target.value as SkillCategory,
                            }))
                          }
                        >
                          {skillCategories.map((category) => (
                            <option key={category} value={category}>
                              {skillCategoryLabels[category]}
                            </option>
                          ))}
                        </select>
                        {editErrors.category && (
                          <p
                            id={`edit-skill-category-error-${skill.id}`}
                            className="field-error"
                            role="alert"
                          >
                            {editErrors.category}
                          </p>
                        )}
                      </div>

                      <div className="field">
                        <label htmlFor={`edit-skill-proficiency-${skill.id}`}>
                          Proficiency (optional)
                        </label>
                        <input
                          id={`edit-skill-proficiency-${skill.id}`}
                          value={editDraft.proficiency}
                          aria-invalid={editErrors.proficiency ? "true" : undefined}
                          aria-describedby={
                            editErrors.proficiency
                              ? `edit-skill-proficiency-error-${skill.id}`
                              : undefined
                          }
                          onChange={(event) => {
                            setEditDraft((current) => ({
                              ...current,
                              proficiency: event.target.value,
                            }));
                            if (editErrors.proficiency) {
                              setEditErrors((current) => ({ ...current, proficiency: undefined }));
                            }
                          }}
                        />
                        {editErrors.proficiency && (
                          <p
                            id={`edit-skill-proficiency-error-${skill.id}`}
                            className="field-error"
                            role="alert"
                          >
                            {editErrors.proficiency}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="field">
                      <label htmlFor={`edit-skill-notes-${skill.id}`}>Notes (optional)</label>
                      <textarea
                        id={`edit-skill-notes-${skill.id}`}
                        rows={2}
                        value={editDraft.notes}
                        aria-invalid={editErrors.notes ? "true" : undefined}
                        aria-describedby={
                          editErrors.notes ? `edit-skill-notes-error-${skill.id}` : undefined
                        }
                        onChange={(event) => {
                          setEditDraft((current) => ({ ...current, notes: event.target.value }));
                          if (editErrors.notes) {
                            setEditErrors((current) => ({ ...current, notes: undefined }));
                          }
                        }}
                      />
                      {editErrors.notes && (
                        <p
                          id={`edit-skill-notes-error-${skill.id}`}
                          className="field-error"
                          role="alert"
                        >
                          {editErrors.notes}
                        </p>
                      )}
                    </div>

                    {facts.length > 0 && (
                      <fieldset className="checkbox-group">
                        <legend>Linked career facts</legend>
                        <div className="checkbox-list">
                          {facts.map((fact) => (
                            <label key={fact.id} className="checkbox-cell">
                              <input
                                type="checkbox"
                                checked={editDraft.factIds.includes(fact.id)}
                                onChange={() =>
                                  setEditDraft((current) => ({
                                    ...current,
                                    factIds: toggleNumericId(current.factIds, fact.id),
                                  }))
                                }
                              />
                              <span>
                                {fact.title} ({factCategoryLabels[fact.category]})
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    )}

                    <div className="button-row">
                      <button
                        type="submit"
                        className="primary-button"
                        disabled={savingEdit || busy}
                      >
                        {savingEdit ? "Saving…" : "Save changes"}
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={savingEdit}
                        onClick={() => {
                          setEditingId(null);
                          setEditErrors({});
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="profile-item-row">
                    <div className="profile-item-main">
                      <div className="profile-item-title-row">
                        <strong>{skill.name}</strong>
                        <span className="badge">{skillCategoryLabels[skill.category]}</span>
                        <span
                          className={
                            skill.confirmed ? "badge badge-confirmed" : "badge badge-unconfirmed"
                          }
                        >
                          {skill.confirmed ? "Confirmed" : "Unconfirmed"}
                        </span>
                        <span className="badge">{profileSourceLabels[skill.source]}</span>
                      </div>
                      {skill.proficiency && (
                        <p className="profile-item-meta">
                          <strong>Proficiency:</strong> {skill.proficiency}
                        </p>
                      )}
                      {skill.notes && <p className="profile-item-body">{skill.notes}</p>}
                      {linkedFacts.length > 0 && (
                        <p className="profile-item-meta">
                          <strong>Linked career facts:</strong>{" "}
                          {linkedFacts.map((fact) => fact.title).join(", ")}
                        </p>
                      )}
                    </div>
                    <div className="button-row">
                      <button
                        type="button"
                        className="secondary-button small-button"
                        disabled={isBusy}
                        onClick={() => void handleToggleConfirm(skill)}
                      >
                        {skill.confirmed ? "Unconfirm" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button"
                        disabled={isBusy}
                        onClick={() => startEditing(skill)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button danger-button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(skill)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
