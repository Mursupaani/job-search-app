import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Check, Layers, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { CollapsibleGroup } from "./components/ui/CollapsibleGroup.tsx";
import { Drawer } from "./components/ui/Drawer.tsx";
import { EmptyState } from "./components/ui/EmptyState.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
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
  const [searchQuery, setSearchQuery] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<SkillDraft>(emptySkillDraft);
  const [errors, setErrors] = useState<Partial<Record<SkillField, string>>>({});
  const [includeUsageFact, setIncludeUsageFact] = useState(false);
  const [usageDraft, setUsageDraft] = useState<SkillUsageFactDraft>(emptyUsageFactDraft);
  const [usageErrors, setUsageErrors] = useState<Partial<Record<SkillUsageFactField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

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
  const unconfirmedCount = useMemo(
    () => skills.filter((skill) => !skill.confirmed).length,
    [skills],
  );

  const visibleSkills = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return skills.filter((skill) => {
      if (filter !== "all" && skill.category !== filter) return false;
      if (needle !== "") {
        const hay = `${skill.name} ${skill.proficiency ?? ""} ${skill.notes ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [skills, filter, searchQuery]);

  const groupedSkills = useMemo(() => {
    const byCategory = new Map<SkillCategory, ProfileSkill[]>();
    for (const skill of visibleSkills) {
      const list = byCategory.get(skill.category);
      if (list) list.push(skill);
      else byCategory.set(skill.category, [skill]);
    }
    return skillCategories
      .map((category) => ({
        category,
        label: skillCategoryLabels[category],
        items: byCategory.get(category) ?? [],
      }))
      .filter((group) => group.items.length > 0);
  }, [visibleSkills]);

  function openAddDrawer() {
    setEditingId(null);
    setDraft(emptySkillDraft());
    setErrors({});
    setIncludeUsageFact(false);
    setUsageDraft(emptyUsageFactDraft());
    setUsageErrors({});
    setFormError("");
    setDrawerOpen(true);
  }

  function openEditDrawer(skill: ProfileSkill) {
    setEditingId(skill.id);
    setDraft({
      name: skill.name,
      category: skill.category,
      proficiency: skill.proficiency ?? "",
      notes: skill.notes ?? "",
      factIds: [...skill.factIds],
    });
    setErrors({});
    setIncludeUsageFact(false);
    setUsageErrors({});
    setFormError("");
    setDrawerOpen(true);
  }

  function closeDrawer() {
    if (saving) return;
    setDrawerOpen(false);
    setEditingId(null);
    setErrors({});
    setUsageErrors({});
    setFormError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const skillValidation = validateSkillDraft(draft);
    const usageValidation =
      editingId === null && includeUsageFact ? validateSkillUsageFactDraft(usageDraft) : null;

    const nextSkillErrors = skillValidation.ok ? {} : skillValidation.fieldErrors;
    const nextUsageErrors =
      usageValidation && !usageValidation.ok ? usageValidation.fieldErrors : {};

    if (!skillValidation.ok || (usageValidation && !usageValidation.ok)) {
      setErrors(nextSkillErrors);
      setUsageErrors(nextUsageErrors);
      setFormError(
        !skillValidation.ok
          ? skillValidation.error
          : usageValidation && !usageValidation.ok
            ? usageValidation.error
            : "Check the skill fields.",
      );
      return;
    }

    setErrors({});
    setUsageErrors({});
    setFormError("");
    setSaving(true);

    try {
      if (editingId === null) {
        const skillResult = await createProfileSkill(skillValidation.value);
        if (skillResult.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (skillResult.status === "conflict") {
          setErrors({ name: skillResult.message });
          setFormError(skillResult.message);
          return;
        }
        if (skillResult.status === "validation-error") {
          setFormError(skillResult.message);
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
              setDrawerOpen(false);
              setStatusError(true);
              setStatusMessage(
                `Saved skill "${skillResult.skill.name}", but could not save usage details: ${factResult.message}`,
              );
              return;
            }
            onFactCreated(factResult.fact);
            setDrawerOpen(false);
            setStatusError(false);
            setStatusMessage(
              `Added skill "${skillResult.skill.name}" and linked unconfirmed career fact "${factResult.fact.title}".`,
            );
            return;
          } catch {
            setDrawerOpen(false);
            setStatusError(true);
            setStatusMessage(
              `Saved skill "${skillResult.skill.name}", but could not save the linked usage details. You can add it under Career facts.`,
            );
            return;
          }
        }

        setDrawerOpen(false);
        setStatusError(false);
        setStatusMessage(`Added skill "${skillResult.skill.name}".`);
      } else {
        const result = await updateProfileSkill(editingId, skillValidation.value);
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (result.status === "not-found") {
          onSkillDeleted(editingId);
          setDrawerOpen(false);
          setEditingId(null);
          setStatusError(true);
          setStatusMessage("That skill was already removed.");
          return;
        }
        if (result.status === "conflict") {
          setErrors({ name: result.message });
          setFormError(result.message);
          return;
        }
        if (result.status === "validation-error") {
          setFormError(result.message);
          return;
        }
        onSkillUpdated(result.skill);
        setDrawerOpen(false);
        setEditingId(null);
        setStatusError(false);
        setStatusMessage(`Updated skill "${result.skill.name}".`);
      }
    } catch {
      setFormError("Could not save skill.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleConfirm(skill: ProfileSkill) {
    const nextConfirmed = !skill.confirmed;
    setBusySkillId(skill.id);
    setStatusError(false);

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
        setDrawerOpen(false);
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

  const formId = "skill-drawer-form";

  return (
    <div id="profile-skills-section" className="space-y-4">
      {unconfirmedCount > 0 && (
        <AlertBanner
          variant="warning"
          title={`${unconfirmedCount} ${unconfirmedCount === 1 ? "skill" : "skills"} awaiting confirmation`}
        >
          Confirm skills before they are treated as verified evidence during matching and drafting.
        </AlertBanner>
      )}

      {statusMessage !== "" && (
        <AlertBanner
          variant={statusError ? "error" : "success"}
          actions={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dismiss message"
              onClick={() => setStatusMessage("")}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          }
        >
          {statusMessage}
        </AlertBanner>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5"
            role="group"
            aria-label="Filter skills by category"
          >
            {(
              [
                { id: "all", label: `All (${skills.length})` },
                { id: "technical", label: `Technical (${technicalCount})` },
                { id: "professional", label: `Professional (${professionalCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={filter === opt.id}
                onClick={() => setFilter(opt.id)}
                className={[
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap",
                  filter === opt.id
                    ? "bg-surface-card text-ink-primary shadow-xs"
                    : "text-ink-secondary hover:text-ink-primary",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search skills…"
              aria-label="Search skills"
              className="h-8 w-44 rounded-lg border border-border-strong bg-surface-card pl-8 pr-3 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 sm:w-52"
            />
          </div>
        </div>

        <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add skill
        </Button>
      </div>

      {/* Skills grouped by category */}
      {visibleSkills.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" aria-hidden="true" />}
          title={skills.length === 0 ? "No skills saved yet" : "No matching skills"}
          description={
            skills.length === 0
              ? "Add technical and professional skills and link them to career facts showing where you applied them."
              : "Try another category or search term."
          }
          action={
            skills.length === 0 ? (
              <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add your first skill
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {groupedSkills.map((group) => (
            <CollapsibleGroup
              key={group.category}
              title={group.label}
              count={group.items.length}
              defaultExpanded
            >
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {group.items.map((skill) => {
                  const isBusy = busy || busySkillId === skill.id;
                  const linkedFacts = skill.factIds
                    .map((factId) => factById.get(factId))
                    .filter((fact): fact is CareerFact => fact !== undefined);

                  return (
                    <li
                      key={skill.id}
                      className={[
                        "flex flex-col justify-between gap-3 rounded-xl border bg-surface-card p-4 shadow-xs",
                        skill.confirmed ? "border-border-subtle" : "border-warning-border",
                      ].join(" ")}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1.5">
                            <h4 className="text-sm font-semibold text-ink-primary">{skill.name}</h4>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={skill.confirmed ? "positive" : "warning"}>
                                {skill.confirmed ? "Confirmed" : "Unconfirmed"}
                              </Badge>
                              <Badge variant="neutral">{skillCategoryLabels[skill.category]}</Badge>
                              <Badge variant="neutral">{profileSourceLabels[skill.source]}</Badge>
                            </div>
                            {!skill.confirmed && skill.extractionNote && (
                              <p className="rounded-md border border-warning-border bg-warning-soft px-2 py-1 text-xs text-warning-ink">
                                <strong>Extraction note:</strong> {skill.extractionNote}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit ${skill.name}`}
                              title="Edit"
                              disabled={isBusy}
                              onClick={() => openEditDrawer(skill)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove ${skill.name}`}
                              title="Remove"
                              disabled={isBusy}
                              onClick={() => void handleDelete(skill)}
                              className="text-danger-ink hover:bg-danger-soft"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        {skill.proficiency && (
                          <p className="text-xs text-ink-secondary">
                            <span className="font-medium text-ink-primary">Proficiency:</span>{" "}
                            {skill.proficiency}
                          </p>
                        )}

                        {skill.notes && (
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-secondary">
                            {skill.notes}
                          </p>
                        )}

                        {linkedFacts.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {linkedFacts.map((fact) => (
                              <Badge key={fact.id} variant="accent">
                                {fact.title}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-end border-t border-border-subtle pt-2.5">
                        {skill.confirmed ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleToggleConfirm(skill)}
                          >
                            Unconfirm
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleToggleConfirm(skill)}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Confirm
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CollapsibleGroup>
          ))}
        </div>
      )}

      {/* Add / Edit Skill Drawer */}
      <Drawer
        open={drawerOpen}
        title={editingId === null ? "Add skill" : "Edit skill"}
        subtitle="Track technical or professional skills and link them to supporting career facts."
        onClose={closeDrawer}
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" disabled={saving} onClick={closeDrawer}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={saving}
              disabled={busy}
            >
              {saving ? "Saving…" : editingId === null ? "Save skill" : "Save changes"}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="space-y-4"
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
        >
          {formError !== "" && <AlertBanner variant="error">{formError}</AlertBanner>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              htmlFor="skill-name"
              label="Skill name"
              error={errors.name}
              errorId="skill-name-error"
            >
              <input
                id="skill-name"
                value={draft.name}
                aria-invalid={errors.name ? "true" : undefined}
                aria-describedby={errors.name ? "skill-name-error" : undefined}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, name: event.target.value }));
                  if (errors.name) {
                    setErrors((current) => ({ ...current, name: undefined }));
                  }
                }}
                className={inputClassName(Boolean(errors.name))}
              />
            </Field>

            <Field
              htmlFor="skill-category"
              label="Category"
              error={errors.category}
              errorId="skill-category-error"
            >
              <select
                id="skill-category"
                value={draft.category}
                aria-invalid={errors.category ? "true" : undefined}
                aria-describedby={errors.category ? "skill-category-error" : undefined}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    category: event.target.value as SkillCategory,
                  }))
                }
                className={inputClassName(Boolean(errors.category))}
              >
                {skillCategories.map((category) => (
                  <option key={category} value={category}>
                    {skillCategoryLabels[category]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field
            htmlFor="skill-proficiency"
            label="Proficiency (optional)"
            error={errors.proficiency}
            errorId="skill-proficiency-error"
          >
            <input
              id="skill-proficiency"
              placeholder="e.g. Strong, Intermediate, 4 years"
              value={draft.proficiency}
              aria-invalid={errors.proficiency ? "true" : undefined}
              aria-describedby={errors.proficiency ? "skill-proficiency-error" : undefined}
              onChange={(event) => {
                setDraft((current) => ({ ...current, proficiency: event.target.value }));
                if (errors.proficiency) {
                  setErrors((current) => ({ ...current, proficiency: undefined }));
                }
              }}
              className={inputClassName(Boolean(errors.proficiency))}
            />
          </Field>

          <Field
            htmlFor="skill-notes"
            label="Notes (optional)"
            error={errors.notes}
            errorId="skill-notes-error"
          >
            <textarea
              id="skill-notes"
              rows={3}
              value={draft.notes}
              aria-invalid={errors.notes ? "true" : undefined}
              aria-describedby={errors.notes ? "skill-notes-error" : undefined}
              onChange={(event) => {
                setDraft((current) => ({ ...current, notes: event.target.value }));
                if (errors.notes) {
                  setErrors((current) => ({ ...current, notes: undefined }));
                }
              }}
              className={inputClassName(Boolean(errors.notes), "resize-y")}
            />
          </Field>

          {facts.length > 0 && (
            <fieldset className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
              <legend className="px-1 text-sm font-medium text-ink-primary">
                Linked career facts (optional)
              </legend>
              <div className="flex flex-wrap gap-2">
                {facts.map((fact) => {
                  const checked = draft.factIds.includes(fact.id);
                  return (
                    <label
                      key={fact.id}
                      className={[
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-1 focus-within:ring-offset-surface-card",
                        checked
                          ? "border-accent-border bg-accent-soft text-accent-ink"
                          : "border-border-strong bg-surface-card text-ink-secondary hover:text-ink-primary",
                      ].join(" ")}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() =>
                          setDraft((current) => ({
                            ...current,
                            factIds: toggleNumericId(current.factIds, fact.id),
                          }))
                        }
                      />
                      {checked && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>
                        {fact.title}{" "}
                        <span className="opacity-70">
                          ({factCategoryLabels[fact.category]})
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          {editingId === null && (
            <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-subtle/50 p-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-primary">
                <input
                  type="checkbox"
                  checked={includeUsageFact}
                  onChange={(event) => {
                    setIncludeUsageFact(event.target.checked);
                    setUsageErrors({});
                  }}
                />
                <span>Also add a linked usage career fact</span>
              </label>

              {includeUsageFact && (
                <div className="space-y-3 border-t border-border-subtle pt-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      htmlFor="skill-usage-category"
                      label="Fact category"
                      error={usageErrors.category}
                    >
                      <select
                        id="skill-usage-category"
                        value={usageDraft.category}
                        onChange={(event) =>
                          setUsageDraft((current) => ({
                            ...current,
                            category: event.target.value as FactCategory,
                          }))
                        }
                        className={inputClassName(Boolean(usageErrors.category))}
                      >
                        {factCategories.map((category) => (
                          <option key={category} value={category}>
                            {factCategoryLabels[category]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field
                      htmlFor="skill-usage-title"
                      label="Fact title"
                      error={usageErrors.title}
                    >
                      <input
                        id="skill-usage-title"
                        value={usageDraft.title}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, title: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.title))}
                      />
                    </Field>
                  </div>

                  <Field
                    htmlFor="skill-usage-summary"
                    label="How you applied this skill"
                    error={usageErrors.summary}
                  >
                    <textarea
                      id="skill-usage-summary"
                      rows={2}
                      value={usageDraft.summary}
                      onChange={(event) =>
                        setUsageDraft((current) => ({ ...current, summary: event.target.value }))
                      }
                      className={inputClassName(Boolean(usageErrors.summary), "resize-y")}
                    />
                  </Field>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field htmlFor="skill-usage-outcomes" label="Outcomes (optional)" error={usageErrors.outcomes}>
                      <input
                        id="skill-usage-outcomes"
                        value={usageDraft.outcomes}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, outcomes: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.outcomes))}
                      />
                    </Field>
                    <Field htmlFor="skill-usage-context" label="Context (optional)" error={usageErrors.context}>
                      <input
                        id="skill-usage-context"
                        value={usageDraft.context}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, context: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.context))}
                      />
                    </Field>
                    <Field htmlFor="skill-usage-start" label="Start month (optional)" error={usageErrors.startMonth}>
                      <input
                        id="skill-usage-start"
                        placeholder="YYYY-MM"
                        value={usageDraft.startMonth}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, startMonth: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.startMonth))}
                      />
                    </Field>
                    <Field htmlFor="skill-usage-end" label="End month (optional)" error={usageErrors.endMonth}>
                      <input
                        id="skill-usage-end"
                        placeholder="YYYY-MM"
                        value={usageDraft.endMonth}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, endMonth: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.endMonth))}
                      />
                    </Field>
                    <Field htmlFor="skill-usage-duration" label="Duration (optional)" error={usageErrors.duration}>
                      <input
                        id="skill-usage-duration"
                        value={usageDraft.duration}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, duration: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.duration))}
                      />
                    </Field>
                    <Field htmlFor="skill-usage-recency" label="Recency (optional)" error={usageErrors.recency}>
                      <input
                        id="skill-usage-recency"
                        value={usageDraft.recency}
                        onChange={(event) =>
                          setUsageDraft((current) => ({ ...current, recency: event.target.value }))
                        }
                        className={inputClassName(Boolean(usageErrors.recency))}
                      />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
      </Drawer>
    </div>
  );
}
