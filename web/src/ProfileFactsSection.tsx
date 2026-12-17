import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  factCategories,
  factCategoryLabels,
  factProficiencies,
  factProficiencyLabels,
  profileSourceLabels,
  skillCategoryLabels,
  validateCareerFactDraft,
  type CareerFact,
  type CareerFactDraft,
  type CareerFactField,
  type FactCategory,
  type FactProficiency,
  type ProfileSkill,
} from "./profile.ts";
import {
  createCareerFact,
  deleteCareerFact,
  setCareerFactConfirmed,
  updateCareerFact,
} from "./profile-api.ts";

interface ProfileFactsSectionProps {
  facts: CareerFact[];
  skills: ProfileSkill[];
  busy: boolean;
  onFactCreated: (fact: CareerFact) => void;
  onFactUpdated: (fact: CareerFact) => void;
  onFactDeleted: (factId: number) => void;
  onSessionExpired: () => void;
}

type FactFilter = "all" | "confirmed" | "unconfirmed";

function emptyFactDraft(): CareerFactDraft {
  return {
    category: "experience",
    title: "",
    organization: "",
    organizationDescription: "",
    summary: "",
    outcomes: "",
    context: "",
    startMonth: "",
    endMonth: "",
    duration: "",
    recency: "",
    proficiency: "",
    proficiencyLevel: "",
    skillIds: [],
  };
}

function factToDraft(fact: CareerFact): CareerFactDraft {
  return {
    category: fact.category,
    title: fact.title,
    organization: fact.organization ?? "",
    organizationDescription: fact.organizationDescription ?? "",
    summary: fact.summary,
    outcomes: fact.outcomes ?? "",
    context: fact.context ?? "",
    startMonth: fact.startMonth ?? "",
    endMonth: fact.endMonth ?? "",
    duration: fact.duration ?? "",
    recency: fact.recency ?? "",
    proficiency: fact.proficiency ?? "",
    proficiencyLevel: fact.proficiencyLevel ?? "",
    skillIds: [...fact.skillIds],
  };
}

function joinDescribedBy(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
}

function formatFactTiming(fact: CareerFact): string | null {
  const parts: string[] = [];
  if (fact.startMonth && fact.endMonth) {
    parts.push(`${fact.startMonth} – ${fact.endMonth}`);
  } else if (fact.startMonth) {
    parts.push(`From ${fact.startMonth}`);
  } else if (fact.endMonth) {
    parts.push(`Until ${fact.endMonth}`);
  }
  if (fact.duration) {
    parts.push(fact.duration);
  }
  if (fact.recency) {
    parts.push(fact.recency);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

interface FactFormProps {
  idPrefix: string;
  draft: CareerFactDraft;
  errors: Partial<Record<CareerFactField, string>>;
  skills: ProfileSkill[];
  submitting: boolean;
  busy: boolean;
  submitLabel: string;
  onChangeDraft: (updater: (current: CareerFactDraft) => CareerFactDraft) => void;
  onClearError: (field: CareerFactField) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

function FactForm({
  idPrefix,
  draft,
  errors,
  skills,
  submitting,
  busy,
  submitLabel,
  onChangeDraft,
  onClearError,
  onSubmit,
  onCancel,
}: FactFormProps) {
  function updateField(field: CareerFactField, value: string) {
    onChangeDraft((current) => ({ ...current, [field]: value }));
    if (errors[field]) {
      onClearError(field);
    }
  }

  function toggleSkill(skillId: number) {
    onChangeDraft((current) => ({
      ...current,
      skillIds: current.skillIds.includes(skillId)
        ? current.skillIds.filter((id) => id !== skillId)
        : [...current.skillIds, skillId],
    }));
  }

  return (
    <form className="inline-card-form" noValidate onSubmit={onSubmit}>
      <div className="field-grid">
        <div className="field">
          <label htmlFor={`${idPrefix}-category`}>Category</label>
          <select
            id={`${idPrefix}-category`}
            value={draft.category}
            aria-invalid={errors.category ? "true" : undefined}
            aria-describedby={errors.category ? `${idPrefix}-category-error` : undefined}
            onChange={(event) => {
              const nextCategory = event.target.value as FactCategory;
              onChangeDraft((current) => ({
                ...current,
                category: nextCategory,
                proficiency: nextCategory === "language" ? current.proficiency : "",
                proficiencyLevel: nextCategory === "language" ? current.proficiencyLevel : "",
              }));
              if (errors.category) {
                onClearError("category");
              }
            }}
          >
            {factCategories.map((category) => (
              <option key={category} value={category}>
                {factCategoryLabels[category]}
              </option>
            ))}
          </select>
          {errors.category && (
            <p id={`${idPrefix}-category-error`} className="field-error" role="alert">
              {errors.category}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-title`}>
            {draft.category === "language" ? "Language" : "Title"}
          </label>
          <input
            id={`${idPrefix}-title`}
            value={draft.title}
            aria-invalid={errors.title ? "true" : undefined}
            aria-describedby={errors.title ? `${idPrefix}-title-error` : undefined}
            onChange={(event) => updateField("title", event.target.value)}
          />
          {errors.title && (
            <p id={`${idPrefix}-title-error`} className="field-error" role="alert">
              {errors.title}
            </p>
          )}
        </div>
      </div>

      {draft.category === "language" && (
        <div className="field-grid">
          <div className="field">
            <label htmlFor={`${idPrefix}-proficiency`}>Proficiency</label>
            <select
              id={`${idPrefix}-proficiency`}
              value={draft.proficiency}
              aria-invalid={errors.proficiency ? "true" : undefined}
              aria-describedby={errors.proficiency ? `${idPrefix}-proficiency-error` : undefined}
              onChange={(event) => {
                onChangeDraft((current) => ({
                  ...current,
                  proficiency: event.target.value as FactProficiency | "",
                }));
                if (errors.proficiency) {
                  onClearError("proficiency");
                }
              }}
            >
              <option value="">Select proficiency (optional)</option>
              {factProficiencies.map((level) => (
                <option key={level} value={level}>
                  {factProficiencyLabels[level]}
                </option>
              ))}
            </select>
            {errors.proficiency && (
              <p id={`${idPrefix}-proficiency-error`} className="field-error" role="alert">
                {errors.proficiency}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={`${idPrefix}-proficiency-level`}>Level (optional)</label>
            <input
              id={`${idPrefix}-proficiency-level`}
              placeholder="C1, B2, YKI 4"
              value={draft.proficiencyLevel}
              aria-invalid={errors.proficiencyLevel ? "true" : undefined}
              aria-describedby={
                errors.proficiencyLevel ? `${idPrefix}-proficiency-level-error` : undefined
              }
              onChange={(event) => updateField("proficiencyLevel", event.target.value)}
            />
            {errors.proficiencyLevel && (
              <p id={`${idPrefix}-proficiency-level-error`} className="field-error" role="alert">
                {errors.proficiencyLevel}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="field-grid">
        <div className="field">
          <label htmlFor={`${idPrefix}-organization`}>Organization (optional)</label>
          <input
            id={`${idPrefix}-organization`}
            value={draft.organization}
            aria-invalid={errors.organization ? "true" : undefined}
            aria-describedby={joinDescribedBy(
              `${idPrefix}-organization-hint`,
              errors.organization ? `${idPrefix}-organization-error` : undefined,
            )}
            onChange={(event) => updateField("organization", event.target.value)}
          />
          <p id={`${idPrefix}-organization-hint`} className="field-hint">
            Kept on the server during AI job scoring; used locally for CVs and cover letters.
          </p>
          {errors.organization && (
            <p id={`${idPrefix}-organization-error`} className="field-error" role="alert">
              {errors.organization}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-org-description`}>
            AI-safe organization description (optional)
          </label>
          <input
            id={`${idPrefix}-org-description`}
            value={draft.organizationDescription}
            aria-invalid={errors.organizationDescription ? "true" : undefined}
            aria-describedby={joinDescribedBy(
              `${idPrefix}-org-description-hint`,
              errors.organizationDescription ? `${idPrefix}-org-description-error` : undefined,
            )}
            onChange={(event) => updateField("organizationDescription", event.target.value)}
          />
          <p id={`${idPrefix}-org-description-hint`} className="field-hint">
            Industry, domain, or team scale without employer names, used when AI scoring runs.
          </p>
          {errors.organizationDescription && (
            <p id={`${idPrefix}-org-description-error`} className="field-error" role="alert">
              {errors.organizationDescription}
            </p>
          )}
        </div>
      </div>

      <div className="field">
        <label htmlFor={`${idPrefix}-summary`}>Summary</label>
        <textarea
          id={`${idPrefix}-summary`}
          rows={3}
          value={draft.summary}
          aria-invalid={errors.summary ? "true" : undefined}
          aria-describedby={errors.summary ? `${idPrefix}-summary-error` : undefined}
          onChange={(event) => updateField("summary", event.target.value)}
        />
        {errors.summary && (
          <p id={`${idPrefix}-summary-error`} className="field-error" role="alert">
            {errors.summary}
          </p>
        )}
      </div>

      <div className="field-grid">
        <div className="field">
          <label htmlFor={`${idPrefix}-outcomes`}>Outcomes (optional)</label>
          <textarea
            id={`${idPrefix}-outcomes`}
            rows={2}
            value={draft.outcomes}
            aria-invalid={errors.outcomes ? "true" : undefined}
            aria-describedby={errors.outcomes ? `${idPrefix}-outcomes-error` : undefined}
            onChange={(event) => updateField("outcomes", event.target.value)}
          />
          {errors.outcomes && (
            <p id={`${idPrefix}-outcomes-error`} className="field-error" role="alert">
              {errors.outcomes}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-context`}>Context (optional)</label>
          <textarea
            id={`${idPrefix}-context`}
            rows={2}
            value={draft.context}
            aria-invalid={errors.context ? "true" : undefined}
            aria-describedby={errors.context ? `${idPrefix}-context-error` : undefined}
            onChange={(event) => updateField("context", event.target.value)}
          />
          {errors.context && (
            <p id={`${idPrefix}-context-error`} className="field-error" role="alert">
              {errors.context}
            </p>
          )}
        </div>
      </div>

      <div className="field-grid">
        <div className="field">
          <label htmlFor={`${idPrefix}-start-month`}>Start month (optional)</label>
          <input
            id={`${idPrefix}-start-month`}
            placeholder="YYYY-MM"
            value={draft.startMonth}
            aria-invalid={errors.startMonth ? "true" : undefined}
            aria-describedby={errors.startMonth ? `${idPrefix}-start-month-error` : undefined}
            onChange={(event) => updateField("startMonth", event.target.value)}
          />
          {errors.startMonth && (
            <p id={`${idPrefix}-start-month-error`} className="field-error" role="alert">
              {errors.startMonth}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-end-month`}>End month (optional)</label>
          <input
            id={`${idPrefix}-end-month`}
            placeholder="YYYY-MM"
            value={draft.endMonth}
            aria-invalid={errors.endMonth ? "true" : undefined}
            aria-describedby={errors.endMonth ? `${idPrefix}-end-month-error` : undefined}
            onChange={(event) => updateField("endMonth", event.target.value)}
          />
          {errors.endMonth && (
            <p id={`${idPrefix}-end-month-error`} className="field-error" role="alert">
              {errors.endMonth}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-duration`}>Duration (optional)</label>
          <input
            id={`${idPrefix}-duration`}
            value={draft.duration}
            aria-invalid={errors.duration ? "true" : undefined}
            aria-describedby={errors.duration ? `${idPrefix}-duration-error` : undefined}
            onChange={(event) => updateField("duration", event.target.value)}
          />
          {errors.duration && (
            <p id={`${idPrefix}-duration-error`} className="field-error" role="alert">
              {errors.duration}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-recency`}>Recency (optional)</label>
          <input
            id={`${idPrefix}-recency`}
            value={draft.recency}
            aria-invalid={errors.recency ? "true" : undefined}
            aria-describedby={errors.recency ? `${idPrefix}-recency-error` : undefined}
            onChange={(event) => updateField("recency", event.target.value)}
          />
          {errors.recency && (
            <p id={`${idPrefix}-recency-error`} className="field-error" role="alert">
              {errors.recency}
            </p>
          )}
        </div>
      </div>

      {skills.length > 0 && (
        <fieldset className="checkbox-group">
          <legend>Linked skills (optional)</legend>
          <div className="checkbox-list">
            {skills.map((skill) => (
              <label key={skill.id} className="checkbox-cell">
                <input
                  type="checkbox"
                  checked={draft.skillIds.includes(skill.id)}
                  onChange={() => toggleSkill(skill.id)}
                />
                <span>
                  {skill.name} ({skillCategoryLabels[skill.category]})
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="button-row">
        <button type="submit" className="primary-button" disabled={submitting || busy}>
          {submitting ? "Saving…" : submitLabel}
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={submitting}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export function ProfileFactsSection({
  facts,
  skills,
  busy,
  onFactCreated,
  onFactUpdated,
  onFactDeleted,
  onSessionExpired,
}: ProfileFactsSectionProps) {
  const [filter, setFilter] = useState<FactFilter>("all");
  const [showAddForm, setShowAddForm] = useState(false);

  const [addDraft, setAddDraft] = useState<CareerFactDraft>(emptyFactDraft);
  const [addErrors, setAddErrors] = useState<Partial<Record<CareerFactField, string>>>({});
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<CareerFactDraft>(emptyFactDraft);
  const [editErrors, setEditErrors] = useState<Partial<Record<CareerFactField, string>>>({});
  const [savingEdit, setSavingEdit] = useState(false);

  const [busyFactId, setBusyFactId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  const skillById = useMemo(() => new Map(skills.map((skill) => [skill.id, skill])), [skills]);
  const confirmedCount = useMemo(
    () => facts.filter((fact) => fact.confirmed).length,
    [facts],
  );
  const unconfirmedCount = facts.length - confirmedCount;
  const visibleFacts = useMemo(() => {
    if (filter === "confirmed") return facts.filter((fact) => fact.confirmed);
    if (filter === "unconfirmed") return facts.filter((fact) => !fact.confirmed);
    return facts;
  }, [facts, filter]);

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateCareerFactDraft(addDraft);
    if (!validation.ok) {
      setAddErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setAddErrors({});
    setAdding(true);
    setStatusError(false);
    setStatusMessage("Saving career fact…");

    try {
      const result = await createCareerFact(validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onFactCreated(result.fact);
      setAddDraft(emptyFactDraft());
      setAddErrors({});
      setShowAddForm(false);
      setStatusError(false);
      setStatusMessage(
        `Added unconfirmed career fact "${result.fact.title}". Confirm it when ready for matching and drafting.`,
      );
    } catch {
      setStatusError(true);
      setStatusMessage("Could not add career fact.");
    } finally {
      setAdding(false);
    }
  }

  function startEditing(fact: CareerFact) {
    setEditingId(fact.id);
    setEditDraft(factToDraft(fact));
    setEditErrors({});
    setStatusMessage("");
    setStatusError(false);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>, factId: number) {
    event.preventDefault();
    const validation = validateCareerFactDraft(editDraft);
    if (!validation.ok) {
      setEditErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setEditErrors({});
    setSavingEdit(true);
    setStatusError(false);
    setStatusMessage("Saving career fact…");

    try {
      const result = await updateCareerFact(factId, validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onFactDeleted(factId);
        setEditingId(null);
        setStatusError(true);
        setStatusMessage("That career fact was already removed.");
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onFactUpdated(result.fact);
      setEditingId(null);
      setStatusError(false);
      setStatusMessage(`Updated career fact "${result.fact.title}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not update career fact.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleConfirm(fact: CareerFact) {
    const nextConfirmed = !fact.confirmed;
    setBusyFactId(fact.id);
    setStatusError(false);
    setStatusMessage(
      nextConfirmed ? `Confirming "${fact.title}"…` : `Unconfirming "${fact.title}"…`,
    );

    try {
      const result = await setCareerFactConfirmed(fact.id, nextConfirmed);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onFactDeleted(fact.id);
        setStatusError(true);
        setStatusMessage("That career fact was already removed.");
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onFactUpdated(result.fact);
      setStatusError(false);
      setStatusMessage(
        result.fact.confirmed
          ? `Confirmed career fact "${result.fact.title}".`
          : `Marked career fact "${result.fact.title}" unconfirmed.`,
      );
    } catch {
      setStatusError(true);
      setStatusMessage("Could not update career fact confirmation.");
    } finally {
      setBusyFactId(null);
    }
  }

  async function handleDelete(fact: CareerFact) {
    setBusyFactId(fact.id);
    setStatusError(false);
    setStatusMessage(`Removing "${fact.title}"…`);

    try {
      const result = await deleteCareerFact(fact.id);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onFactDeleted(fact.id);
        setStatusError(true);
        setStatusMessage("That career fact was already removed.");
        return;
      }
      onFactDeleted(fact.id);
      if (editingId === fact.id) {
        setEditingId(null);
      }
      setStatusError(false);
      setStatusMessage(`Removed career fact "${fact.title}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not remove career fact.");
    } finally {
      setBusyFactId(null);
    }
  }

  return (
    <section
      id="profile-facts-section"
      className="profile-section"
      aria-labelledby="profile-facts-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="profile-facts-heading">Career facts ({facts.length})</h3>
          <p className="section-subtitle">
            Only confirmed career facts are used for job matching, CV recommendations, and cover-letter drafting.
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
          }}
        >
          {showAddForm ? "Close" : "Add career fact"}
        </button>
      </div>

      <div className="filter-group" role="group" aria-label="Filter career facts by confirmation">
        <button
          type="button"
          className={filter === "all" ? "filter-button filter-button-active" : "filter-button"}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          All ({facts.length})
        </button>
        <button
          type="button"
          className={
            filter === "confirmed" ? "filter-button filter-button-active" : "filter-button"
          }
          aria-pressed={filter === "confirmed"}
          onClick={() => setFilter("confirmed")}
        >
          Confirmed ({confirmedCount})
        </button>
        <button
          type="button"
          className={
            filter === "unconfirmed" ? "filter-button filter-button-active" : "filter-button"
          }
          aria-pressed={filter === "unconfirmed"}
          onClick={() => setFilter("unconfirmed")}
        >
          Unconfirmed ({unconfirmedCount})
        </button>
      </div>

      {showAddForm && (
        <FactForm
          idPrefix="new-fact"
          draft={addDraft}
          errors={addErrors}
          skills={skills}
          submitting={adding}
          busy={busy}
          submitLabel="Save career fact"
          onChangeDraft={setAddDraft}
          onClearError={(field) => setAddErrors((current) => ({ ...current, [field]: undefined }))}
          onSubmit={(event) => void handleAddSubmit(event)}
          onCancel={() => {
            setShowAddForm(false);
            setAddDraft(emptyFactDraft());
            setAddErrors({});
          }}
        />
      )}

      <p
        role="status"
        aria-live="polite"
        className={statusError ? "status-message status-error" : "status-message"}
      >
        {statusMessage}
      </p>

      {visibleFacts.length === 0 ? (
        <p className="empty-state">
          {facts.length === 0
            ? "No career facts saved yet."
            : "No career facts match the selected confirmation filter."}
        </p>
      ) : (
        <ul className="profile-list">
          {visibleFacts.map((fact) => {
            const isEditing = editingId === fact.id;
            const isBusy = busy || busyFactId === fact.id;
            const timing = formatFactTiming(fact);
            const linkedSkills = fact.skillIds
              .map((skillId) => skillById.get(skillId))
              .filter((skill): skill is ProfileSkill => skill !== undefined);

            return (
              <li key={fact.id} className="profile-item">
                {isEditing ? (
                  <FactForm
                    idPrefix={`edit-fact-${fact.id}`}
                    draft={editDraft}
                    errors={editErrors}
                    skills={skills}
                    submitting={savingEdit}
                    busy={busy}
                    submitLabel="Save changes"
                    onChangeDraft={setEditDraft}
                    onClearError={(field) =>
                      setEditErrors((current) => ({ ...current, [field]: undefined }))
                    }
                    onSubmit={(event) => void handleEditSubmit(event, fact.id)}
                    onCancel={() => {
                      setEditingId(null);
                      setEditErrors({});
                    }}
                  />
                ) : (
                  <div className="profile-item-row">
                    <div className="profile-item-main">
                      <div className="profile-item-title-row">
                        <strong>{fact.title}</strong>
                        <span className="badge">{factCategoryLabels[fact.category]}</span>
                        <span
                          className={
                            fact.confirmed ? "badge badge-confirmed" : "badge badge-unconfirmed"
                          }
                        >
                          {fact.confirmed ? "Confirmed" : "Unconfirmed"}
                        </span>
                        <span className="badge">{profileSourceLabels[fact.source]}</span>
                      </div>

                      {fact.category === "language" &&
                        (fact.proficiency !== null || fact.proficiencyLevel !== null) && (
                          <p className="profile-item-meta">
                            <strong>Proficiency:</strong>{" "}
                            {[
                              fact.proficiency ? factProficiencyLabels[fact.proficiency] : null,
                              fact.proficiencyLevel,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}

                      {fact.organization && (
                        <p className="profile-item-meta">
                          <strong>Organization (server-only for AI scoring):</strong>{" "}
                          {fact.organization}
                        </p>
                      )}

                      {fact.organizationDescription && (
                        <p className="profile-item-meta">
                          <strong>AI-safe organization description:</strong>{" "}
                          {fact.organizationDescription}
                        </p>
                      )}

                      {timing && (
                        <p className="profile-item-meta">
                          <strong>Timing:</strong> {timing}
                        </p>
                      )}

                      <p className="profile-item-body">{fact.summary}</p>

                      {fact.outcomes && (
                        <p className="profile-item-meta">
                          <strong>Outcomes:</strong> {fact.outcomes}
                        </p>
                      )}

                      {fact.context && (
                        <p className="profile-item-meta">
                          <strong>Context:</strong> {fact.context}
                        </p>
                      )}

                      {linkedSkills.length > 0 && (
                        <p className="profile-item-meta">
                          <strong>Linked skills:</strong>{" "}
                          {linkedSkills.map((skill) => skill.name).join(", ")}
                        </p>
                      )}
                    </div>

                    <div className="button-row">
                      <button
                        type="button"
                        className="secondary-button small-button"
                        disabled={isBusy}
                        onClick={() => void handleToggleConfirm(fact)}
                      >
                        {fact.confirmed ? "Unconfirm" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button"
                        disabled={isBusy}
                        onClick={() => startEditing(fact)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button danger-button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(fact)}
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
