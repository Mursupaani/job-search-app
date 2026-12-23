import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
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

type ConfirmFilter = "all" | "confirmed" | "unconfirmed";
type CategoryFilter = "all" | FactCategory;

const factCategoryGroupLabels: Record<FactCategory, string> = {
  experience: "Work experience",
  education: "Education",
  language: "Languages",
  project: "Projects",
  certification: "Certifications",
  volunteering: "Volunteering",
  hobby: "Hobbies",
  other: "Other",
};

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

function hasMoreDetails(draft: CareerFactDraft): boolean {
  return Boolean(
    draft.organizationDescription ||
      draft.outcomes ||
      draft.context ||
      draft.startMonth ||
      draft.endMonth ||
      draft.duration ||
      draft.recency ||
      draft.skillIds.length > 0,
  );
}

function hasMoreDetailErrors(errors: Partial<Record<CareerFactField, string>>): boolean {
  return Boolean(
    errors.organizationDescription ||
      errors.outcomes ||
      errors.context ||
      errors.startMonth ||
      errors.endMonth ||
      errors.duration ||
      errors.recency,
  );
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

function joinDescribedBy(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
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
  const [confirmFilter, setConfirmFilter] = useState<ConfirmFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<CareerFactDraft>(emptyFactDraft);
  const [errors, setErrors] = useState<Partial<Record<CareerFactField, string>>>({});
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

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
    const needle = searchQuery.trim().toLowerCase();
    return facts.filter((fact) => {
      if (confirmFilter === "confirmed" && !fact.confirmed) return false;
      if (confirmFilter === "unconfirmed" && fact.confirmed) return false;
      if (categoryFilter !== "all" && fact.category !== categoryFilter) return false;
      if (needle !== "") {
        const hay = [
          fact.title,
          fact.organization ?? "",
          fact.organizationDescription ?? "",
          fact.summary,
          fact.outcomes ?? "",
          fact.context ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [facts, confirmFilter, categoryFilter, searchQuery]);

  const groupedFacts = useMemo(() => {
    const byCategory = new Map<FactCategory, CareerFact[]>();
    for (const fact of visibleFacts) {
      const list = byCategory.get(fact.category);
      if (list) list.push(fact);
      else byCategory.set(fact.category, [fact]);
    }
    return factCategories
      .map((category) => ({
        category,
        label: factCategoryGroupLabels[category],
        items: byCategory.get(category) ?? [],
      }))
      .filter((group) => group.items.length > 0);
  }, [visibleFacts]);

  function openAddDrawer() {
    setEditingId(null);
    setDraft(emptyFactDraft());
    setErrors({});
    setFormError("");
    setMoreExpanded(false);
    setDrawerOpen(true);
  }

  function openEditDrawer(fact: CareerFact) {
    const nextDraft = factToDraft(fact);
    setEditingId(fact.id);
    setDraft(nextDraft);
    setErrors({});
    setFormError("");
    setMoreExpanded(hasMoreDetails(nextDraft));
    setDrawerOpen(true);
  }

  function closeDrawer() {
    if (saving) return;
    setDrawerOpen(false);
    setEditingId(null);
    setErrors({});
    setFormError("");
  }

  function updateField(field: CareerFactField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (errors[field]) {
      setErrors((current) => ({ ...current, [field]: undefined }));
    }
  }

  function toggleSkill(skillId: number) {
    setDraft((current) => ({
      ...current,
      skillIds: current.skillIds.includes(skillId)
        ? current.skillIds.filter((id) => id !== skillId)
        : [...current.skillIds, skillId],
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateCareerFactDraft(draft);
    if (!validation.ok) {
      setErrors(validation.fieldErrors);
      setFormError(validation.error);
      if (hasMoreDetailErrors(validation.fieldErrors)) {
        setMoreExpanded(true);
      }
      return;
    }

    setErrors({});
    setFormError("");
    setSaving(true);

    try {
      if (editingId === null) {
        const result = await createCareerFact(validation.value);
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (result.status === "validation-error") {
          setFormError(result.message);
          return;
        }
        onFactCreated(result.fact);
        setDrawerOpen(false);
        setStatusError(false);
        setStatusMessage(
          `Added unconfirmed career fact "${result.fact.title}". Confirm it when ready for matching and drafting.`,
        );
      } else {
        const result = await updateCareerFact(editingId, validation.value);
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (result.status === "not-found") {
          onFactDeleted(editingId);
          setDrawerOpen(false);
          setEditingId(null);
          setStatusError(true);
          setStatusMessage("That career fact was already removed.");
          return;
        }
        if (result.status === "validation-error") {
          setFormError(result.message);
          return;
        }
        onFactUpdated(result.fact);
        setDrawerOpen(false);
        setEditingId(null);
        setStatusError(false);
        setStatusMessage(`Updated career fact "${result.fact.title}".`);
      }
    } catch {
      setFormError("Could not save career fact.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleConfirm(fact: CareerFact) {
    const nextConfirmed = !fact.confirmed;
    setBusyFactId(fact.id);
    setStatusError(false);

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
        setDrawerOpen(false);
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

  const formId = "career-fact-drawer-form";

  return (
    <div id="profile-facts-section" className="space-y-4">
      {unconfirmedCount > 0 && (
        <AlertBanner
          variant="warning"
          title={`${unconfirmedCount} career ${unconfirmedCount === 1 ? "fact" : "facts"} awaiting confirmation`}
          actions={
            confirmFilter !== "unconfirmed" ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmFilter("unconfirmed")}
              >
                Review unconfirmed
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmFilter("all")}
              >
                Show all
              </Button>
            )
          }
        >
          Only confirmed facts are used for job matching, CV recommendations, and cover-letter drafting.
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

      {/* Filter & action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5"
            role="group"
            aria-label="Filter career facts by confirmation"
          >
            {(
              [
                { id: "all", label: `All (${facts.length})` },
                { id: "confirmed", label: `Confirmed (${confirmedCount})` },
                { id: "unconfirmed", label: `Unconfirmed (${unconfirmedCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={confirmFilter === opt.id}
                onClick={() => setConfirmFilter(opt.id)}
                className={[
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap",
                  confirmFilter === opt.id
                    ? "bg-surface-card text-ink-primary shadow-xs"
                    : "text-ink-secondary hover:text-ink-primary",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter career facts by category"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value as CategoryFilter)}
            className="h-8 rounded-lg border border-border-strong bg-surface-card px-2.5 text-xs font-medium text-ink-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
          >
            <option value="all">All categories</option>
            {factCategories.map((category) => (
              <option key={category} value={category}>
                {factCategoryLabels[category]}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search facts…"
              aria-label="Search career facts"
              className="h-8 w-44 rounded-lg border border-border-strong bg-surface-card pl-8 pr-3 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 sm:w-52"
            />
          </div>
        </div>

        <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add career fact
        </Button>
      </div>

      {/* Facts grouped by category */}
      {visibleFacts.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
          title={facts.length === 0 ? "No career facts saved yet" : "No matching career facts"}
          description={
            facts.length === 0
              ? "Add work experience, projects, education, or languages that can be verified and reused across applications."
              : "Try adjusting your confirmation filter, category, or search term."
          }
          action={
            facts.length === 0 ? (
              <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add your first fact
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {groupedFacts.map((group) => (
            <CollapsibleGroup
              key={group.category}
              title={group.label}
              count={group.items.length}
              defaultExpanded
            >
              <ul className="space-y-3">
                {group.items.map((fact) => {
                  const isBusy = busy || busyFactId === fact.id;
                  const timing = formatFactTiming(fact);
                  const linkedSkills = fact.skillIds
                    .map((skillId) => skillById.get(skillId))
                    .filter((skill): skill is ProfileSkill => skill !== undefined);

                  return (
                    <li
                      key={fact.id}
                      className={[
                        "rounded-xl border bg-surface-card p-4 shadow-xs transition-colors",
                        fact.confirmed ? "border-border-subtle" : "border-warning-border",
                      ].join(" ")}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-ink-primary">{fact.title}</h4>
                            <Badge variant={fact.confirmed ? "positive" : "warning"}>
                              {fact.confirmed ? "Confirmed" : "Unconfirmed"}
                            </Badge>
                            <Badge variant="neutral">{factCategoryLabels[fact.category]}</Badge>
                            <Badge variant="neutral">{profileSourceLabels[fact.source]}</Badge>
                          </div>

                          {(fact.organization ||
                            timing ||
                            (fact.category === "language" &&
                              (fact.proficiency || fact.proficiencyLevel))) && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                              {fact.category === "language" &&
                                (fact.proficiency || fact.proficiencyLevel) && (
                                  <span>
                                    {[
                                      fact.proficiency
                                        ? factProficiencyLabels[fact.proficiency]
                                        : null,
                                      fact.proficiencyLevel,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              {fact.organization && (
                                <span title="Kept on the server during AI job scoring; used locally for CVs and cover letters.">
                                  {fact.organization}
                                </span>
                              )}
                              {timing && (
                                <span className="tabular-nums text-ink-muted">{timing}</span>
                              )}
                            </div>
                          )}

                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-primary">
                            {fact.summary}
                          </p>

                          {!fact.confirmed && fact.extractionNote && (
                            <p className="rounded-md border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs text-warning-ink">
                              <strong>Extraction note:</strong> {fact.extractionNote}
                            </p>
                          )}

                          {fact.organizationDescription && (
                            <p className="text-xs text-ink-secondary">
                              <span className="font-medium text-ink-primary">AI-safe context:</span>{" "}
                              {fact.organizationDescription}
                            </p>
                          )}

                          {fact.outcomes && (
                            <p className="text-xs text-ink-secondary">
                              <span className="font-medium text-ink-primary">Outcomes:</span>{" "}
                              {fact.outcomes}
                            </p>
                          )}

                          {fact.context && (
                            <p className="text-xs text-ink-secondary">
                              <span className="font-medium text-ink-primary">Context:</span>{" "}
                              {fact.context}
                            </p>
                          )}

                          {linkedSkills.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {linkedSkills.map((skill) => (
                                <Badge key={skill.id} variant="accent">
                                  {skill.name}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {fact.confirmed ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleToggleConfirm(fact)}
                            >
                              Unconfirm
                            </Button>
                          ) : (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleToggleConfirm(fact)}
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Confirm
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${fact.title}`}
                            title="Edit"
                            disabled={isBusy}
                            onClick={() => openEditDrawer(fact)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${fact.title}`}
                            title="Remove"
                            disabled={isBusy}
                            onClick={() => void handleDelete(fact)}
                            className="text-danger-ink hover:bg-danger-soft"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CollapsibleGroup>
          ))}
        </div>
      )}

      {/* Add / Edit Fact Drawer */}
      <Drawer
        open={drawerOpen}
        title={editingId === null ? "Add career fact" : "Edit career fact"}
        subtitle="Facts stay reusable across every posting and draft. Only confirmed facts feed matching and drafting."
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
              {saving ? "Saving…" : editingId === null ? "Save career fact" : "Save changes"}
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
              htmlFor="fact-category"
              label="Category"
              error={errors.category}
              errorId="fact-category-error"
            >
              <select
                id="fact-category"
                value={draft.category}
                aria-invalid={errors.category ? "true" : undefined}
                aria-describedby={errors.category ? "fact-category-error" : undefined}
                onChange={(event) => {
                  const nextCategory = event.target.value as FactCategory;
                  setDraft((current) => ({
                    ...current,
                    category: nextCategory,
                    proficiency: nextCategory === "language" ? current.proficiency : "",
                    proficiencyLevel: nextCategory === "language" ? current.proficiencyLevel : "",
                  }));
                  if (errors.category) {
                    setErrors((current) => ({ ...current, category: undefined }));
                  }
                }}
                className={inputClassName(Boolean(errors.category))}
              >
                {factCategories.map((category) => (
                  <option key={category} value={category}>
                    {factCategoryLabels[category]}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              htmlFor="fact-title"
              label={draft.category === "language" ? "Language" : "Title"}
              error={errors.title}
              errorId="fact-title-error"
            >
              <input
                id="fact-title"
                value={draft.title}
                aria-invalid={errors.title ? "true" : undefined}
                aria-describedby={errors.title ? "fact-title-error" : undefined}
                onChange={(event) => updateField("title", event.target.value)}
                className={inputClassName(Boolean(errors.title))}
              />
            </Field>
          </div>

          {draft.category === "language" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                htmlFor="fact-proficiency"
                label="Proficiency"
                error={errors.proficiency}
                errorId="fact-proficiency-error"
              >
                <select
                  id="fact-proficiency"
                  value={draft.proficiency}
                  aria-invalid={errors.proficiency ? "true" : undefined}
                  aria-describedby={errors.proficiency ? "fact-proficiency-error" : undefined}
                  onChange={(event) => {
                    setDraft((current) => ({
                      ...current,
                      proficiency: event.target.value as FactProficiency | "",
                    }));
                    if (errors.proficiency) {
                      setErrors((current) => ({ ...current, proficiency: undefined }));
                    }
                  }}
                  className={inputClassName(Boolean(errors.proficiency))}
                >
                  <option value="">Select proficiency (optional)</option>
                  {factProficiencies.map((level) => (
                    <option key={level} value={level}>
                      {factProficiencyLabels[level]}
                    </option>
                  ))}
                </select>
              </Field>

              <Field
                htmlFor="fact-proficiency-level"
                label="Level (optional)"
                error={errors.proficiencyLevel}
                errorId="fact-proficiency-level-error"
              >
                <input
                  id="fact-proficiency-level"
                  placeholder="C1, B2, YKI 4"
                  value={draft.proficiencyLevel}
                  aria-invalid={errors.proficiencyLevel ? "true" : undefined}
                  aria-describedby={
                    errors.proficiencyLevel ? "fact-proficiency-level-error" : undefined
                  }
                  onChange={(event) => updateField("proficiencyLevel", event.target.value)}
                  className={inputClassName(Boolean(errors.proficiencyLevel))}
                />
              </Field>
            </div>
          )}

          <Field
            htmlFor="fact-organization"
            label="Organization (optional)"
            hint="Kept on the server during AI job scoring; used locally for CVs and cover letters."
            hintId="fact-organization-hint"
            error={errors.organization}
            errorId="fact-organization-error"
          >
            <input
              id="fact-organization"
              value={draft.organization}
              aria-invalid={errors.organization ? "true" : undefined}
              aria-describedby={joinDescribedBy(
                "fact-organization-hint",
                errors.organization ? "fact-organization-error" : undefined,
              )}
              onChange={(event) => updateField("organization", event.target.value)}
              className={inputClassName(Boolean(errors.organization))}
            />
          </Field>

          <Field
            htmlFor="fact-summary"
            label="Summary"
            error={errors.summary}
            errorId="fact-summary-error"
          >
            <textarea
              id="fact-summary"
              rows={4}
              value={draft.summary}
              aria-invalid={errors.summary ? "true" : undefined}
              aria-describedby={errors.summary ? "fact-summary-error" : undefined}
              onChange={(event) => updateField("summary", event.target.value)}
              className={inputClassName(Boolean(errors.summary), "resize-y")}
            />
          </Field>

          {/* Collapsible optional details */}
          <div className="rounded-xl border border-border-subtle bg-surface-subtle/50">
            <button
              type="button"
              aria-expanded={moreExpanded}
              onClick={() => setMoreExpanded((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-ink-primary"
            >
              <span>More details (timing, outcomes, context, AI-safe org, skills)</span>
              {moreExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              )}
            </button>

            {moreExpanded && (
              <div className="space-y-4 border-t border-border-subtle p-4">
                <Field
                  htmlFor="fact-org-description"
                  label="AI-safe organization description (optional)"
                  hint="Industry, domain, or team scale without employer names, used when AI scoring runs."
                  hintId="fact-org-description-hint"
                  error={errors.organizationDescription}
                  errorId="fact-org-description-error"
                >
                  <input
                    id="fact-org-description"
                    value={draft.organizationDescription}
                    aria-invalid={errors.organizationDescription ? "true" : undefined}
                    aria-describedby={joinDescribedBy(
                      "fact-org-description-hint",
                      errors.organizationDescription ? "fact-org-description-error" : undefined,
                    )}
                    onChange={(event) => updateField("organizationDescription", event.target.value)}
                    className={inputClassName(Boolean(errors.organizationDescription))}
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    htmlFor="fact-outcomes"
                    label="Outcomes (optional)"
                    error={errors.outcomes}
                    errorId="fact-outcomes-error"
                  >
                    <textarea
                      id="fact-outcomes"
                      rows={2}
                      value={draft.outcomes}
                      aria-invalid={errors.outcomes ? "true" : undefined}
                      aria-describedby={errors.outcomes ? "fact-outcomes-error" : undefined}
                      onChange={(event) => updateField("outcomes", event.target.value)}
                      className={inputClassName(Boolean(errors.outcomes), "resize-y")}
                    />
                  </Field>

                  <Field
                    htmlFor="fact-context"
                    label="Context (optional)"
                    error={errors.context}
                    errorId="fact-context-error"
                  >
                    <textarea
                      id="fact-context"
                      rows={2}
                      value={draft.context}
                      aria-invalid={errors.context ? "true" : undefined}
                      aria-describedby={errors.context ? "fact-context-error" : undefined}
                      onChange={(event) => updateField("context", event.target.value)}
                      className={inputClassName(Boolean(errors.context), "resize-y")}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    htmlFor="fact-start-month"
                    label="Start month (optional)"
                    error={errors.startMonth}
                    errorId="fact-start-month-error"
                  >
                    <input
                      id="fact-start-month"
                      placeholder="YYYY-MM"
                      value={draft.startMonth}
                      aria-invalid={errors.startMonth ? "true" : undefined}
                      aria-describedby={errors.startMonth ? "fact-start-month-error" : undefined}
                      onChange={(event) => updateField("startMonth", event.target.value)}
                      className={inputClassName(Boolean(errors.startMonth))}
                    />
                  </Field>

                  <Field
                    htmlFor="fact-end-month"
                    label="End month (optional)"
                    error={errors.endMonth}
                    errorId="fact-end-month-error"
                  >
                    <input
                      id="fact-end-month"
                      placeholder="YYYY-MM"
                      value={draft.endMonth}
                      aria-invalid={errors.endMonth ? "true" : undefined}
                      aria-describedby={errors.endMonth ? "fact-end-month-error" : undefined}
                      onChange={(event) => updateField("endMonth", event.target.value)}
                      className={inputClassName(Boolean(errors.endMonth))}
                    />
                  </Field>

                  <Field
                    htmlFor="fact-duration"
                    label="Duration (optional)"
                    error={errors.duration}
                    errorId="fact-duration-error"
                  >
                    <input
                      id="fact-duration"
                      value={draft.duration}
                      aria-invalid={errors.duration ? "true" : undefined}
                      aria-describedby={errors.duration ? "fact-duration-error" : undefined}
                      onChange={(event) => updateField("duration", event.target.value)}
                      className={inputClassName(Boolean(errors.duration))}
                    />
                  </Field>

                  <Field
                    htmlFor="fact-recency"
                    label="Recency (optional)"
                    error={errors.recency}
                    errorId="fact-recency-error"
                  >
                    <input
                      id="fact-recency"
                      value={draft.recency}
                      aria-invalid={errors.recency ? "true" : undefined}
                      aria-describedby={errors.recency ? "fact-recency-error" : undefined}
                      onChange={(event) => updateField("recency", event.target.value)}
                      className={inputClassName(Boolean(errors.recency))}
                    />
                  </Field>
                </div>

                {skills.length > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-ink-primary">
                      Linked skills (optional)
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {skills.map((skill) => {
                        const checked = draft.skillIds.includes(skill.id);
                        return (
                          <label
                            key={skill.id}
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
                              onChange={() => toggleSkill(skill.id)}
                            />
                            {checked && <Check className="h-3 w-3" aria-hidden="true" />}
                            <span>
                              {skill.name}{" "}
                              <span className="opacity-70">
                                ({skillCategoryLabels[skill.category]})
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
              </div>
            )}
          </div>
        </form>
      </Drawer>
    </div>
  );
}
