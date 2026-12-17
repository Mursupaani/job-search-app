import { useState } from "react";
import type { DragEvent, FormEvent } from "react";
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
  const [showAddForm, setShowAddForm] = useState(false);
  const [addDraft, setAddDraft] = useState<ProfileLinkDraft>(emptyLinkDraft);
  const [addErrors, setAddErrors] = useState<Partial<Record<ProfileLinkField, string>>>({});
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<ProfileLinkDraft>(emptyLinkDraft);
  const [editErrors, setEditErrors] = useState<Partial<Record<ProfileLinkField, string>>>({});
  const [savingEdit, setSavingEdit] = useState(false);

  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateProfileLinkDraft(addDraft);
    if (!validation.ok) {
      setAddErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setAddErrors({});
    setAdding(true);
    setStatusError(false);
    setStatusMessage("Adding link…");

    try {
      const result = await createProfileLink(validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onLinksChanged([...links, result.link]);
      setAddDraft(emptyLinkDraft());
      setShowAddForm(false);
      setStatusError(false);
      setStatusMessage(`Added link "${result.link.label}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not add link.");
    } finally {
      setAdding(false);
    }
  }

  function startEditing(link: ProfileLink) {
    setEditingId(link.id);
    setEditDraft({
      label: link.label,
      url: link.url,
      includeOnCv: link.includeOnCv,
      includeOnCoverLetter: link.includeOnCoverLetter,
    });
    setEditErrors({});
    setStatusMessage("");
    setStatusError(false);
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>, linkId: number) {
    event.preventDefault();
    const validation = validateProfileLinkDraft(editDraft);
    if (!validation.ok) {
      setEditErrors(validation.fieldErrors);
      setStatusError(true);
      setStatusMessage(validation.error);
      return;
    }

    setEditErrors({});
    setSavingEdit(true);
    setStatusError(false);
    setStatusMessage("Saving link…");

    try {
      const result = await updateProfileLink(linkId, validation.value);
      if (result.status === "unauthenticated") {
        onSessionExpired();
        return;
      }
      if (result.status === "not-found") {
        onLinksChanged(links.filter((item) => item.id !== linkId));
        setEditingId(null);
        setStatusError(true);
        setStatusMessage("That link was already removed.");
        return;
      }
      if (result.status === "validation-error") {
        setStatusError(true);
        setStatusMessage(result.message);
        return;
      }
      onLinksChanged(links.map((item) => (item.id === linkId ? result.link : item)));
      setEditingId(null);
      setStatusError(false);
      setStatusMessage(`Updated link "${result.link.label}".`);
    } catch {
      setStatusError(true);
      setStatusMessage("Could not update link.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(link: ProfileLink) {
    setDeletingId(link.id);
    setStatusError(false);
    setStatusMessage(`Removing "${link.label}"…`);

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

  async function commitReorder(nextLinks: ProfileLink[], movedLabel: string) {
    const previousLinks = links;
    const newIndex = nextLinks.findIndex((item) => item.label === movedLabel);
    onLinksChanged(nextLinks);
    setReordering(true);
    setStatusError(false);
    setStatusMessage("Saving link order…");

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
    if (!nextLinks) {
      return;
    }
    void commitReorder(nextLinks, link.label);
  }

  function handleDragStart(event: DragEvent<HTMLLIElement>, linkId: number) {
    if (reordering || editingId !== null || busy) {
      event.preventDefault();
      return;
    }
    setDraggedId(linkId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(linkId));
  }

  function handleDragOver(event: DragEvent<HTMLLIElement>, targetId: number) {
    if (draggedId === null || draggedId === targetId) {
      return;
    }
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
    if (!Number.isSafeInteger(rawId)) {
      return;
    }
    const draggedLink = links.find((item) => item.id === rawId);
    const nextLinks = reorderProfileLinksById(links, rawId, targetId);
    if (!draggedLink || !nextLinks) {
      return;
    }
    void commitReorder(nextLinks, draggedLink.label);
  }

  function handleDragEnd() {
    setDraggedId(null);
    setDragOverId(null);
  }

  return (
    <section
      id="profile-links-section"
      className="profile-section"
      aria-labelledby="profile-links-heading"
    >
      <div className="profile-section-header">
        <div>
          <h3 id="profile-links-heading">Custom links ({links.length})</h3>
          <p className="section-subtitle">
            Add portfolio, GitHub, LinkedIn, or project links. Drag to reorder or use Move up and Move down.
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
          {showAddForm ? "Close" : "Add link"}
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
              <label htmlFor="new-link-label">Label</label>
              <input
                id="new-link-label"
                name="label"
                placeholder="GitHub, Portfolio, LinkedIn"
                value={addDraft.label}
                aria-invalid={addErrors.label ? "true" : undefined}
                aria-describedby={addErrors.label ? "new-link-label-error" : undefined}
                onChange={(event) => {
                  setAddDraft((current) => ({ ...current, label: event.target.value }));
                  if (addErrors.label) {
                    setAddErrors((current) => ({ ...current, label: undefined }));
                  }
                }}
              />
              {addErrors.label && (
                <p id="new-link-label-error" className="field-error" role="alert">
                  {addErrors.label}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="new-link-url">URL</label>
              <input
                id="new-link-url"
                name="url"
                type="url"
                inputMode="url"
                placeholder="https://example.test/profile"
                value={addDraft.url}
                aria-invalid={addErrors.url ? "true" : undefined}
                aria-describedby={addErrors.url ? "new-link-url-error" : undefined}
                onChange={(event) => {
                  setAddDraft((current) => ({ ...current, url: event.target.value }));
                  if (addErrors.url) {
                    setAddErrors((current) => ({ ...current, url: undefined }));
                  }
                }}
              />
              {addErrors.url && (
                <p id="new-link-url-error" className="field-error" role="alert">
                  {addErrors.url}
                </p>
              )}
            </div>
          </div>

          <div className="checkbox-row">
            <label className="checkbox-cell">
              <input
                type="checkbox"
                checked={addDraft.includeOnCv}
                onChange={(event) =>
                  setAddDraft((current) => ({ ...current, includeOnCv: event.target.checked }))
                }
              />
              <span>Include on CV</span>
            </label>
            <label className="checkbox-cell">
              <input
                type="checkbox"
                checked={addDraft.includeOnCoverLetter}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    includeOnCoverLetter: event.target.checked,
                  }))
                }
              />
              <span>Include on cover letter</span>
            </label>
          </div>

          <div className="button-row">
            <button type="submit" className="primary-button" disabled={adding || busy}>
              {adding ? "Saving…" : "Save link"}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={adding}
              onClick={() => {
                setShowAddForm(false);
                setAddDraft(emptyLinkDraft());
                setAddErrors({});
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

      {links.length === 0 ? (
        <p className="empty-state">No custom links saved yet.</p>
      ) : (
        <ul className="profile-list">
          {links.map((link, index) => {
            const safeUrl = parseSafeSourceUrl(link.url);
            const isEditing = editingId === link.id;
            const isDragging = draggedId === link.id;
            const isDragOver = dragOverId === link.id;
            const itemClasses = [
              "profile-item",
              "link-item",
              isDragging ? "link-item-dragging" : "",
              isDragOver ? "link-item-drag-over" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <li
                key={link.id}
                className={itemClasses}
                draggable={!reordering && !isEditing && !busy}
                onDragStart={(event) => handleDragStart(event, link.id)}
                onDragOver={(event) => handleDragOver(event, link.id)}
                onDragLeave={() => {
                  if (dragOverId === link.id) {
                    setDragOverId(null);
                  }
                }}
                onDrop={(event) => handleDrop(event, link.id)}
                onDragEnd={handleDragEnd}
              >
                {isEditing ? (
                  <form
                    className="inline-card-form"
                    noValidate
                    onSubmit={(event) => void handleEditSubmit(event, link.id)}
                  >
                    <div className="field-grid">
                      <div className="field">
                        <label htmlFor={`edit-link-label-${link.id}`}>Label</label>
                        <input
                          id={`edit-link-label-${link.id}`}
                          name="label"
                          value={editDraft.label}
                          aria-invalid={editErrors.label ? "true" : undefined}
                          aria-describedby={
                            editErrors.label ? `edit-link-label-error-${link.id}` : undefined
                          }
                          onChange={(event) => {
                            setEditDraft((current) => ({ ...current, label: event.target.value }));
                            if (editErrors.label) {
                              setEditErrors((current) => ({ ...current, label: undefined }));
                            }
                          }}
                        />
                        {editErrors.label && (
                          <p
                            id={`edit-link-label-error-${link.id}`}
                            className="field-error"
                            role="alert"
                          >
                            {editErrors.label}
                          </p>
                        )}
                      </div>

                      <div className="field">
                        <label htmlFor={`edit-link-url-${link.id}`}>URL</label>
                        <input
                          id={`edit-link-url-${link.id}`}
                          name="url"
                          type="url"
                          inputMode="url"
                          value={editDraft.url}
                          aria-invalid={editErrors.url ? "true" : undefined}
                          aria-describedby={
                            editErrors.url ? `edit-link-url-error-${link.id}` : undefined
                          }
                          onChange={(event) => {
                            setEditDraft((current) => ({ ...current, url: event.target.value }));
                            if (editErrors.url) {
                              setEditErrors((current) => ({ ...current, url: undefined }));
                            }
                          }}
                        />
                        {editErrors.url && (
                          <p
                            id={`edit-link-url-error-${link.id}`}
                            className="field-error"
                            role="alert"
                          >
                            {editErrors.url}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="checkbox-row">
                      <label className="checkbox-cell">
                        <input
                          type="checkbox"
                          checked={editDraft.includeOnCv}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              includeOnCv: event.target.checked,
                            }))
                          }
                        />
                        <span>Include on CV</span>
                      </label>
                      <label className="checkbox-cell">
                        <input
                          type="checkbox"
                          checked={editDraft.includeOnCoverLetter}
                          onChange={(event) =>
                            setEditDraft((current) => ({
                              ...current,
                              includeOnCoverLetter: event.target.checked,
                            }))
                          }
                        />
                        <span>Include on cover letter</span>
                      </label>
                    </div>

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
                        <span className="drag-handle" aria-hidden="true">
                          ::
                        </span>
                        <strong>{link.label}</strong>
                        <span className="badge">
                          {link.includeOnCv ? "CV" : "Off CV"}
                        </span>
                        <span className="badge">
                          {link.includeOnCoverLetter ? "Cover letter" : "Off cover letter"}
                        </span>
                      </div>
                      <p className="link-url-line">
                        {safeUrl !== null ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="posting-link"
                          >
                            {link.url}
                          </a>
                        ) : (
                          <span className="posting-link-inert">
                            {link.url} (link disabled)
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="button-row">
                      <button
                        type="button"
                        className="secondary-button small-button"
                        aria-label={`Move ${link.label} up`}
                        disabled={index === 0 || reordering || busy}
                        onClick={() => handleMoveButton(link, "up")}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button"
                        aria-label={`Move ${link.label} down`}
                        disabled={index === links.length - 1 || reordering || busy}
                        onClick={() => handleMoveButton(link, "down")}
                      >
                        Move down
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button"
                        disabled={busy || deletingId === link.id}
                        onClick={() => startEditing(link)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="secondary-button small-button danger-button"
                        disabled={busy || deletingId === link.id}
                        onClick={() => void handleDelete(link)}
                      >
                        {deletingId === link.id ? "Removing…" : "Remove"}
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
