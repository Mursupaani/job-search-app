import { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import {
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_OPTIONS,
  TEXT_COLOR_OPTIONS,
  type TypstFontFamilyKey,
} from "./cover-letter-tiptap.ts";
import {
  approveDocument,
  deleteDocument,
  saveDocumentVersion,
  updateDefaultTemplate,
  WRITING_STYLE_OPTIONS,
  type CvContent,
  type DocumentLayout,
  type DocumentRecord,
  type WritingStyle,
} from "./documents-api.ts";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Badge } from "./components/ui/Badge.tsx";
import { Button } from "./components/ui/Button.tsx";
import { inputClassName } from "./components/ui/Field.tsx";

interface CvEditorPanelProps {
  document: DocumentRecord;
  onUpdated: (doc: DocumentRecord) => void;
  onDeleted: () => void;
  onTemplateUpdated: () => void;
  onSessionExpired: () => void;
}

export function CvEditorPanel({
  document,
  onUpdated,
  onDeleted,
  onTemplateUpdated,
  onSessionExpired,
}: CvEditorPanelProps) {
  const initialContent = document.currentVersion?.content as CvContent | undefined;
  const initialLayout = document.currentVersion?.layout ?? {
    fontFamily: "sans" as TypstFontFamilyKey,
    fontSizePt: 10,
    accentColorHex: "#1f4e79",
  };

  const [content, setContent] = useState<CvContent>(
    initialContent ?? { headline: null, summary: null, experience: [], skills: [], education: [], languages: [] },
  );
  const [layout, setLayout] = useState<DocumentLayout>(initialLayout);
  const [writingStyle, setWritingStyle] = useState<WritingStyle>(document.writingStyle);
  const [skillsText, setSkillsText] = useState((initialContent?.skills ?? []).join(", "));
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [showDiff, setShowDiff] = useState(true);
  const [confirmReplaceTemplate, setConfirmReplaceTemplate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function handleSave() {
    setSaving(true);
    setError("");
    setStatusMessage("");
    const parsedSkills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextContent: CvContent = { ...content, skills: parsedSkills };
    try {
      const res = await saveDocumentVersion(document.id, {
        content: nextContent,
        layout,
        writingStyle,
        changeSummary: "Saved user edits.",
      });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") {
        setError(res.message);
        return;
      }
      onUpdated(res.document);
      setStatusMessage(
        res.wordingChanged
          ? `Saved v${res.document.currentVersion?.versionNumber ?? ""}. Consistency check queued.`
          : `Saved v${res.document.currentVersion?.versionNumber ?? ""} (layout/style only — no AI check).`,
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleApprove() {
    setSaving(true);
    setError("");
    try {
      const res = await approveDocument(document.id);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else {
        onUpdated(res.document);
        setStatusMessage("Draft approved as the new review baseline.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleReplaceTemplate() {
    setSaving(true);
    setError("");
    try {
      const res = await updateDefaultTemplate("cv", { ...layout, writingStyle });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else {
        setConfirmReplaceTemplate(false);
        setStatusMessage("Default CV template updated.");
        onTemplateUpdated();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setSaving(true);
    setError("");
    try {
      const res = await deleteDocument(document.id);
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else onDeleted();
    } finally {
      setSaving(false);
    }
  }

  const diff = document.cvDiff;
  const isApproved =
    document.lastReviewedVersionId !== null &&
    document.lastReviewedVersionId === document.currentVersionId;

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {statusMessage && <AlertBanner variant="success">{statusMessage}</AlertBanner>}

      {document.currentVersion?.changeSummary && (
        <div className="rounded-lg border border-border-subtle bg-surface-subtle/60 p-3 text-xs text-ink-secondary">
          <span className="font-semibold text-ink-primary">Change summary: </span>
          {document.currentVersion.changeSummary}
        </div>
      )}

      {diff && (
        <div className="rounded-lg border border-border-subtle bg-surface-card p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-ink-primary">
                Semantic diff vs. {document.lastReviewedVersion && document.lastReviewedVersion.id !== document.currentVersionId ? `v${document.lastReviewedVersion.versionNumber} (last reviewed)` : `v${document.baselineVersion?.versionNumber ?? 1} (baseline)`}
              </span>
              <Badge variant={diff.hasChanges ? "warning" : "neutral"}>
                {diff.hasChanges ? "Changed" : "Identical"}
              </Badge>
            </div>
            <button
              type="button"
              className="text-xs font-medium text-accent-ink hover:underline"
              onClick={() => setShowDiff((v) => !v)}
            >
              {showDiff ? "Hide diff" : "Show diff"}
            </button>
          </div>
          {showDiff && diff.hasChanges && (
            <div className="mt-2 space-y-2 text-xs">
              {diff.summary.status !== "unchanged" && (
                <div>
                  <span className="font-semibold text-ink-primary">Summary: </span>
                  {diff.summary.before && (
                    <span className="line-through text-danger-ink mr-2">{diff.summary.before}</span>
                  )}
                  {diff.summary.after && (
                    <span className="text-positive-ink">{diff.summary.after}</span>
                  )}
                </div>
              )}
              {(diff.skills.added.length > 0 || diff.skills.removed.length > 0) && (
                <div>
                  <span className="font-semibold text-ink-primary">Skills: </span>
                  {diff.skills.added.map((s) => (
                    <span key={`add-${s}`} className="mr-1 rounded bg-positive-soft px-1.5 py-0.5 text-positive-ink">+{s}</span>
                  ))}
                  {diff.skills.removed.map((s) => (
                    <span key={`rem-${s}`} className="mr-1 rounded bg-danger-soft px-1.5 py-0.5 text-danger-ink">−{s}</span>
                  ))}
                </div>
              )}
              {diff.experience.filter((e) => e.status !== "unchanged").map((exp) => (
                <div key={exp.key} className="rounded border border-border-subtle p-2">
                  <div className="font-medium text-ink-primary">
                    {exp.title}{exp.organization ? ` — ${exp.organization}` : ""} ({exp.status})
                  </div>
                  {exp.removedBullets.map((b, i) => (
                    <div key={`r-${i}`} className="text-danger-ink">− {b}</div>
                  ))}
                  {exp.addedBullets.map((b, i) => (
                    <div key={`a-${i}`} className="text-positive-ink">+ {b}</div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Layout & writing style */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 p-3 sm:grid-cols-4">
        <label className="text-xs text-ink-secondary">
          Font
          <select
            className={`${inputClassName} mt-1 text-xs`}
            value={layout.fontFamily}
            onChange={(e) => setLayout((l) => ({ ...l, fontFamily: e.target.value as TypstFontFamilyKey }))}
          >
            {FONT_FAMILY_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-secondary">
          Size (pt)
          <select
            className={`${inputClassName} mt-1 text-xs`}
            value={String(layout.fontSizePt)}
            onChange={(e) => setLayout((l) => ({ ...l, fontSizePt: Number(e.target.value) }))}
          >
            {FONT_SIZE_OPTIONS.map((sz) => (
              <option key={sz} value={String(sz)}>{sz} pt</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-secondary">
          Accent color
          <select
            className={`${inputClassName} mt-1 text-xs`}
            value={layout.accentColorHex}
            onChange={(e) => setLayout((l) => ({ ...l, accentColorHex: e.target.value }))}
          >
            {TEXT_COLOR_OPTIONS.map((c) => (
              <option key={c.hex} value={c.hex}>{c.label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-secondary">
          Writing style
          <select
            className={`${inputClassName} mt-1 text-xs`}
            value={writingStyle}
            onChange={(e) => setWritingStyle(e.target.value as WritingStyle)}
          >
            {WRITING_STYLE_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>{opt.label}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Structured CV fields */}
      <div className="space-y-3">
        <label className="block text-xs font-medium text-ink-secondary">
          Headline
          <input
            type="text"
            className={`${inputClassName} mt-1 text-sm`}
            value={content.headline ?? ""}
            onChange={(e) => setContent((c) => ({ ...c, headline: e.target.value || null }))}
          />
        </label>
        <label className="block text-xs font-medium text-ink-secondary">
          Summary
          <textarea
            rows={3}
            className={`${inputClassName} mt-1 text-sm`}
            value={content.summary ?? ""}
            onChange={(e) => setContent((c) => ({ ...c, summary: e.target.value || null }))}
          />
        </label>
        <label className="block text-xs font-medium text-ink-secondary">
          Skills (comma-separated)
          <input
            type="text"
            className={`${inputClassName} mt-1 text-sm`}
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
          />
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-primary">Experience</span>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setContent((c) => ({
                  ...c,
                  experience: [...c.experience, { title: "", organization: "", period: "", location: "", bullets: [""] }],
                }))
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add role
            </Button>
          </div>
          {content.experience.map((exp, idx) => (
            <div key={idx} className="space-y-2 rounded-lg border border-border-subtle p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Title"
                  className={`${inputClassName} text-xs`}
                  value={exp.title}
                  onChange={(e) =>
                    setContent((c) => ({
                      ...c,
                      experience: c.experience.map((item, i) => (i === idx ? { ...item, title: e.target.value } : item)),
                    }))
                  }
                />
                <input
                  type="text"
                  placeholder="Organization"
                  className={`${inputClassName} text-xs`}
                  value={exp.organization ?? ""}
                  onChange={(e) =>
                    setContent((c) => ({
                      ...c,
                      experience: c.experience.map((item, i) => (i === idx ? { ...item, organization: e.target.value || null } : item)),
                    }))
                  }
                />
                <input
                  type="text"
                  placeholder="Period"
                  className={`${inputClassName} text-xs`}
                  value={exp.period ?? ""}
                  onChange={(e) =>
                    setContent((c) => ({
                      ...c,
                      experience: c.experience.map((item, i) => (i === idx ? { ...item, period: e.target.value || null } : item)),
                    }))
                  }
                />
              </div>
              <textarea
                rows={3}
                placeholder="One bullet per line"
                className={`${inputClassName} text-xs`}
                value={exp.bullets.join("\n")}
                onChange={(e) =>
                  setContent((c) => ({
                    ...c,
                    experience: c.experience.map((item, i) =>
                      i === idx ? { ...item, bullets: e.target.value.split("\n") } : item,
                    ),
                  }))
                }
              />
              <button
                type="button"
                className="text-xs text-danger-ink hover:underline"
                onClick={() =>
                  setContent((c) => ({
                    ...c,
                    experience: c.experience.filter((_, i) => i !== idx),
                  }))
                }
              >
                Remove role
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
        <Button type="button" disabled={saving} onClick={handleSave}>
          {saving ? "Saving..." : "Save CV version"}
        </Button>
        <Button type="button" variant="secondary" disabled={saving || isApproved} onClick={handleApprove}>
          <Check className="h-3.5 w-3.5" /> {isApproved ? "Approved" : "Approve draft"}
        </Button>
        {!confirmReplaceTemplate ? (
          <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmReplaceTemplate(true)}>
            Set as default template
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-md border border-warning-border bg-warning-soft px-2 py-1 text-xs text-warning-ink">
            Replace default CV layout?
            <button type="button" className="font-semibold underline" onClick={handleReplaceTemplate}>Replace default</button>
            <button type="button" className="hover:underline" onClick={() => setConfirmReplaceTemplate(false)}>Cancel</button>
          </span>
        )}
        {!confirmDelete ? (
          <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete CV
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-md border border-danger-border bg-danger-soft px-2 py-1 text-xs text-danger-ink">
            Delete saved CV?
            <button type="button" className="font-semibold underline" onClick={handleDelete}>Confirm delete</button>
            <button type="button" className="hover:underline" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        )}
      </div>
    </div>
  );
}
