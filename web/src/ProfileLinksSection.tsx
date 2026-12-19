import { useState } from "react";
import type { DragEvent, FormEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  GripVertical,
  Link2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Drawer } from "./components/ui/Drawer.tsx";
import { EmptyState } from "./components/ui/EmptyState.tsx";
import { Field, inputClassName } from "./components/ui/Field.tsx";
import { TogglePill } from "./components/ui/TogglePill.tsx";
import { parseSafeSourceUrl } from "./postings.ts";
import {
  moveProfileLink,
  reorderProfileLinksById,
  validateProfileLinkDraft,
  type ProfileLink,
  type ProfileLinkDraft,
  type ProfileLinkField,
} from "./profile.ts";
import {
  createProfileLink,
  deleteProfileLink,
  reorderProfileLinksApi,
  updateProfileLink,
} from "./profile-api.ts";

interface ProfileLinksSectionProps {
  links: ProfileLink[];
  busy: boolean;
  onLinksChanged: (links: ProfileLink[]) => void;
  onSessionExpired: () => void;
}

function emptyLinkDraft(): ProfileLinkDraft {
  return {
    label: "",
    url: "",
    includeOnCv: true,
    includeOnCoverLetter: true,
  };
}

export function ProfileLinksSection({
  links,
  busy,
  onLinksChanged,
  onSessionExpired,
}: ProfileLinksSectionProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<ProfileLinkDraft>(emptyLinkDraft);
  const [errors, setErrors] = useState<Partial<Record<ProfileLinkField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  function openAddDrawer() {
    setEditingId(null);
    setDraft(emptyLinkDraft());
    setErrors({});
    setFormError("");
    setDrawerOpen(true);
  }

  function openEditDrawer(link: ProfileLink) {
    setEditingId(link.id);
    setDraft({
      label: link.label,
      url: link.url,
      includeOnCv: link.includeOnCv,
      includeOnCoverLetter: link.includeOnCoverLetter,
    });
    setErrors({});
    setFormError("");
    setDrawerOpen(true);
  }

  function closeDrawer() {
    if (saving) return;
    setDrawerOpen(false);
    setEditingId(null);
    setErrors({});
    setFormError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateProfileLinkDraft(draft);
    if (!validation.ok) {
      setErrors(validation.fieldErrors);
      setFormError(validation.error);
      return;
    }

    setErrors({});
    setFormError("");
    setSaving(true);

    try {
      if (editingId === null) {
        const result = await createProfileLink(validation.value);
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (result.status === "validation-error") {
          setFormError(result.message);
          return;
        }
        onLinksChanged([...links, result.link]);
        setDrawerOpen(false);
        setStatusError(false);
        setStatusMessage(`Added link "${result.link.label}".`);
      } else {
        const result = await updateProfileLink(editingId, validation.value);
        if (result.status === "unauthenticated") {
          onSessionExpired();
          return;
        }
        if (result.status === "not-found") {
          onLinksChanged(links.filter((item) => item.id !== editingId));
          setDrawerOpen(false);
          setEditingId(null);
          setStatusError(true);
          setStatusMessage("That link was already removed.");
          return;
        }
        if (result.status === "validation-error") {
          setFormError(result.message);
          return;
        }
        onLinksChanged(links.map((item) => (item.id === editingId ? result.link : item)));
        setDrawerOpen(false);
        setEditingId(null);
        setStatusError(false);
        setStatusMessage(`Updated link "${result.link.label}".`);
      }
    } catch {
      setFormError("Could not save link.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(link: ProfileLink) {
    setDeletingId(link.id);
    setStatusError(false);

    try {
      const result = await deleteProfileLink(link.id);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onLinksChanged(links.filter((item) => item.id !== link.id));
        setStatusError(true);
        setStatusMessage("That link was already removed.");
        return;
      }
      onLinksChanged(links.filter((item) => item.id !== link.id));
      if (editingId === link.id) {
        setDrawerOpen(false);
        setEditingId(null);
      }
      setStatusError(false);
      setStatusMessage(`Removed link "${link.label}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not remove link.");
    } finally {
      setDeletingId(null);
    }
  }

  async function commitReorder(nextLinks: ProfileLink[], movedId: number, movedLabel: string) {
    const previousLinks = links;
    const newIndex = nextLinks.findIndex((item) => item.id === movedId);
    onLinksChanged(nextLinks);
    setReordering(true);
    setStatusError(false);

    try {
      const result = await reorderProfileLinksApi(nextLinks.map((item) => item.id));
      if (result.status === "unauthenticated") {
        onLinksChanged(previousLinks);
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        onLinksChanged(previousLinks);
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onLinksChanged(result.links);
      setStatusError(false);
      setStatusMessage(
        newIndex >= 0
          ? `Moved "${movedLabel}" to position ${newIndex + 1} of ${result.links.length}.`
          : "Link order saved.",
      );
    } catch {
      onLinksChanged(previousLinks);
      setStatusError(true);
      setStatusMessage("Could not save link order.");
    } finally {
      setReordering(false);
    }
  }

  function handleMoveButton(link: ProfileLink, direction: "up" | "down") {
    const nextLinks = moveProfileLink(links, link.id, direction);
    if (!nextLinks) return;
    void commitReorder(nextLinks, link.id, link.label);
  }

  function handleDragStart(event: DragEvent<HTMLLIElement>, linkId: number) {
    if (reordering || busy) {
      event.preventDefault();
      return;
    }
    setDraggedId(linkId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(linkId));
  }

  function handleDragOver(event: DragEvent<HTMLLIElement>, targetId: number) {
    if (draggedId === null || draggedId === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  }

  function handleDrop(event: DragEvent<HTMLLIElement>, targetId: number) {
    event.preventDefault();
    const rawId = draggedId ?? Number(event.dataTransfer.getData("text/plain"));
    setDraggedId(null);
    setDragOverId(null);
    if (!Number.isSafeInteger(rawId)) return;
    const draggedLink = links.find((item) => item.id === rawId);
    const nextLinks = reorderProfileLinksById(links, rawId, targetId);
    if (!draggedLink || !nextLinks) return;
    void commitReorder(nextLinks, draggedLink.id, draggedLink.label);
  }

  function handleDragEnd() {
    setDraggedId(null);
    setDragOverId(null);
  }

  const formId = "link-drawer-form";

  return (
    <div id="profile-links-section" className="space-y-4">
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-secondary">
          Drag rows to reorder how links appear on generated documents, or use the up/down arrows.
        </p>
        <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add link
        </Button>
      </div>

      {links.length === 0 ? (
        <EmptyState
          icon={<Link2 className="h-5 w-5" aria-hidden="true" />}
          title="No custom links saved yet"
          description="Add GitHub, LinkedIn, a portfolio, live project demos, or verification links."
          action={
            <Button variant="primary" size="sm" disabled={busy} onClick={openAddDrawer}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add your first link
            </Button>
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {links.map((link, index) => {
            const safeUrl = parseSafeSourceUrl(link.url);
            const isDragging = draggedId === link.id;
            const isDragOver = dragOverId === link.id;
            const isDeleting = deletingId === link.id;

            return (
              <li
                key={link.id}
                draggable={!reordering && !busy}
                onDragStart={(event) => handleDragStart(event, link.id)}
                onDragOver={(event) => handleDragOver(event, link.id)}
                onDragLeave={() => {
                  if (dragOverId === link.id) setDragOverId(null);
                }}
                onDrop={(event) => handleDrop(event, link.id)}
                onDragEnd={handleDragEnd}
                className={[
                  "flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-surface-card p-3.5 shadow-xs transition-colors",
                  !reordering && !busy ? "cursor-grab active:cursor-grabbing" : "",
                  isDragging ? "opacity-50" : "",
                  isDragOver
                    ? "border-accent bg-accent-soft/60"
                    : "border-border-subtle hover:border-border-strong",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <GripVertical
                    className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm font-semibold text-ink-primary">
                        {link.label}
                      </strong>
                      <Badge variant={link.includeOnCv ? "accent" : "neutral"}>
                        {link.includeOnCv ? "CV" : "Off CV"}
                      </Badge>
                      <Badge variant={link.includeOnCoverLetter ? "accent" : "neutral"}>
                        {link.includeOnCoverLetter ? "Cover letter" : "Off cover letter"}
                      </Badge>
                    </div>
                    <p className="truncate text-xs">
                      {safeUrl !== null ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-accent-ink hover:underline"
                        >
                          <span className="truncate">{link.url}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-ink-muted">{link.url} (link disabled)</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${link.label} up`}
                    title="Move up"
                    disabled={index === 0 || reordering || busy}
                    onClick={() => handleMoveButton(link, "up")}
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${link.label} down`}
                    title="Move down"
                    disabled={index === links.length - 1 || reordering || busy}
                    onClick={() => handleMoveButton(link, "down")}
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${link.label}`}
                    title="Edit"
                    disabled={busy || isDeleting}
                    onClick={() => openEditDrawer(link)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${link.label}`}
                    title="Remove"
                    disabled={busy || isDeleting}
                    onClick={() => void handleDelete(link)}
                    className="text-danger-ink hover:bg-danger-soft"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Drawer
        open={drawerOpen}
        title={editingId === null ? "Add link" : "Edit link"}
        subtitle="Choose where this link appears on your generated CV and cover letter."
        widthClass="max-w-md"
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
              {saving ? "Saving…" : editingId === null ? "Save link" : "Save changes"}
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

          <Field
            htmlFor="link-label"
            label="Label"
            error={errors.label}
            errorId="link-label-error"
          >
            <input
              id="link-label"
              name="label"
              placeholder="GitHub, Portfolio, LinkedIn"
              value={draft.label}
              aria-invalid={errors.label ? "true" : undefined}
              aria-describedby={errors.label ? "link-label-error" : undefined}
              onChange={(event) => {
                setDraft((current) => ({ ...current, label: event.target.value }));
                if (errors.label) {
                  setErrors((current) => ({ ...current, label: undefined }));
                }
              }}
              className={inputClassName(Boolean(errors.label))}
            />
          </Field>

          <Field
            htmlFor="link-url"
            label="URL"
            error={errors.url}
            errorId="link-url-error"
          >
            <input
              id="link-url"
              name="url"
              type="url"
              inputMode="url"
              placeholder="https://example.test/profile"
              value={draft.url}
              aria-invalid={errors.url ? "true" : undefined}
              aria-describedby={errors.url ? "link-url-error" : undefined}
              onChange={(event) => {
                setDraft((current) => ({ ...current, url: event.target.value }));
                if (errors.url) {
                  setErrors((current) => ({ ...current, url: undefined }));
                }
              }}
              className={inputClassName(Boolean(errors.url))}
            />
          </Field>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-ink-primary">Include on</legend>
            <div className="flex flex-wrap items-center gap-2">
              <TogglePill
                label="CV"
                checked={draft.includeOnCv}
                ariaLabel="Include on CV"
                onChange={(checked) =>
                  setDraft((current) => ({ ...current, includeOnCv: checked }))
                }
              />
              <TogglePill
                label="Cover letter"
                checked={draft.includeOnCoverLetter}
                ariaLabel="Include on cover letter"
                onChange={(checked) =>
                  setDraft((current) => ({ ...current, includeOnCoverLetter: checked }))
                }
              />
            </div>
          </fieldset>
        </form>
      </Drawer>
    </div>
  );
}
