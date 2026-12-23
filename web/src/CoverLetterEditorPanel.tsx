import { useState } from "react";
import { Extension, Mark } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Copy,
  Eraser,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  blocksToTipTapDoc,
  coverLetterToPlainText,
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_OPTIONS,
  sanitizeLinkUrl,
  SPACE_AFTER_OPTIONS,
  TEXT_COLOR_OPTIONS,
  tipTapDocToBlocks,
  type CoverLetterContent,
  type TipTapNode,
  type TypstFontFamilyKey,
  type TypstParagraphAlign,
} from "./cover-letter-tiptap.ts";
import {
  deleteDocument,
  saveDocumentVersion,
  updateDefaultTemplate,
  WRITING_STYLE_OPTIONS,
  type DocumentLayout,
  type DocumentRecord,
  type WritingStyle,
} from "./documents-api.ts";
import { AlertBanner } from "./components/ui/AlertBanner.tsx";
import { Button } from "./components/ui/Button.tsx";
import { inputClassName } from "./components/ui/Field.tsx";

const COLOR_CLASS_MAP: Record<string, string> = {
  "#1f2933": "cl-color-charcoal",
  "#102a43": "cl-color-navy",
  "#1f4e79": "cl-color-slate",
  "#0f766e": "cl-color-teal",
  "#7c2d12": "cl-color-umber",
  "#486581": "cl-color-muted",
};

const RunStyleMark = Mark.create({
  name: "runStyle",
  addAttributes() {
    return {
      fontFamily: { default: null },
      fontSizePt: { default: null },
      colorHex: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-run-style]" }];
  },
  renderHTML({ HTMLAttributes }) {
    const classes: string[] = [];
    if (HTMLAttributes.fontFamily) classes.push(`cl-font-${HTMLAttributes.fontFamily}`);
    if (HTMLAttributes.fontSizePt) {
      classes.push(`cl-size-${String(HTMLAttributes.fontSizePt).replace(".", "-")}`);
    }
    if (HTMLAttributes.colorHex && COLOR_CLASS_MAP[String(HTMLAttributes.colorHex).toLowerCase()]) {
      classes.push(COLOR_CLASS_MAP[String(HTMLAttributes.colorHex).toLowerCase()]!);
    }
    return ["span", { "data-run-style": "1", class: classes.join(" ") }, 0];
  },
});

const ParagraphLayoutExtension = Extension.create({
  name: "paragraphLayout",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          align: {
            default: "left",
            renderHTML: (attrs) => ({ class: `cl-align-${attrs.align ?? "left"}` }),
          },
          indentLevel: {
            default: 0,
            renderHTML: (attrs) => {
              const lvl = Number(attrs.indentLevel ?? 0);
              return lvl > 0 ? { class: `cl-indent-${Math.min(4, Math.max(0, lvl))}` } : {};
            },
          },
          spaceAfterPt: {
            default: 8,
            renderHTML: (attrs) => ({ class: `cl-space-${attrs.spaceAfterPt ?? 8}` }),
          },
        },
      },
    ];
  },
});

interface CoverLetterEditorPanelProps {
  document: DocumentRecord;
  onUpdated: (doc: DocumentRecord) => void;
  onDeleted: () => void;
  onTemplateUpdated: () => void;
  onSessionExpired: () => void;
}

export function CoverLetterEditorPanel({
  document,
  onUpdated,
  onDeleted,
  onTemplateUpdated,
  onSessionExpired,
}: CoverLetterEditorPanelProps) {
  const initialContent = (document.currentVersion?.content as CoverLetterContent | undefined) ?? {
    dateText: null,
    recipientLines: [],
    subject: null,
    blocks: [],
  };
  const initialLayout = document.currentVersion?.layout ?? {
    fontFamily: "sans" as TypstFontFamilyKey,
    fontSizePt: 10.5,
    accentColorHex: "#1f4e79",
  };

  const [dateText, setDateText] = useState(initialContent.dateText ?? "");
  const [recipientText, setRecipientText] = useState(initialContent.recipientLines.join("\n"));
  const [subject, setSubject] = useState(initialContent.subject ?? "");
  const [layout, setLayout] = useState<DocumentLayout>(initialLayout);
  const [writingStyle, setWritingStyle] = useState<WritingStyle>(document.writingStyle);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmReplaceTemplate, setConfirmReplaceTemplate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        link: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: false,
        HTMLAttributes: { rel: "noopener noreferrer nofollow", class: "cl-link" },
      }),
      RunStyleMark,
      ParagraphLayoutExtension,
    ],
    content: blocksToTipTapDoc(initialContent.blocks),
    editorProps: {
      attributes: {
        class: "min-h-[260px] rounded-b-lg border border-t-0 border-border-subtle bg-surface-card p-4 text-sm text-ink-primary focus:outline-none",
      },
    },
  });

  function buildCurrentContent(): CoverLetterContent {
    const json = (editor?.getJSON() ?? { type: "doc", content: [] }) as TipTapNode;
    return {
      dateText: dateText.trim() || null,
      recipientLines: recipientText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
      subject: subject.trim() || null,
      blocks: tipTapDocToBlocks(json),
    };
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    setStatusMessage("");
    try {
      const res = await saveDocumentVersion(document.id, {
        content: buildCurrentContent(),
        layout,
        writingStyle,
        changeSummary: "Saved cover letter edits.",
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
          : `Saved v${res.document.currentVersion?.versionNumber ?? ""} (formatting only — no AI check).`,
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyLetter() {
    const text = coverLetterToPlainText(buildCurrentContent());
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  function applyLink() {
    if (!editor) return;
    const trimmed = linkUrlInput.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setLinkInputOpen(false);
      return;
    }
    const safe = sanitizeLinkUrl(trimmed);
    if (!safe) {
      setError("Only https://, http://, and mailto: links are allowed.");
      return;
    }
    setError("");
    editor.chain().focus().setLink({ href: safe }).run();
    setLinkUrlInput("");
    setLinkInputOpen(false);
  }

  function setParagraphAlign(align: TypstParagraphAlign) {
    editor?.chain().focus().updateAttributes("paragraph", { align }).run();
  }

  function adjustIndent(delta: number) {
    if (!editor) return;
    const current = Number(editor.getAttributes("paragraph").indentLevel ?? 0);
    const next = Math.min(4, Math.max(0, current + delta));
    editor.chain().focus().updateAttributes("paragraph", { indentLevel: next }).run();
  }

  function setParagraphSpacing(spaceAfterPt: number) {
    editor?.chain().focus().updateAttributes("paragraph", { spaceAfterPt }).run();
  }

  function applyRunStyle(patch: { fontFamily?: string; fontSizePt?: number; colorHex?: string }) {
    if (!editor) return;
    const existing = editor.getAttributes("runStyle") as Record<string, unknown>;
    editor.chain().focus().setMark("runStyle", { ...existing, ...patch }).run();
  }

  async function handleReplaceTemplate() {
    setSaving(true);
    setError("");
    try {
      const res = await updateDefaultTemplate("cover_letter", { ...layout, writingStyle });
      if (res.status === "unauthenticated") return onSessionExpired();
      if (res.status === "error") setError(res.message);
      else {
        setConfirmReplaceTemplate(false);
        setStatusMessage("Default cover-letter template updated.");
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

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {statusMessage && <AlertBanner variant="success">{statusMessage}</AlertBanner>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs text-ink-secondary">
          Date
          <input
            type="text"
            className={`${inputClassName} mt-1 text-xs`}
            value={dateText}
            onChange={(e) => setDateText(e.target.value)}
            placeholder="YYYY-MM-DD"
          />
        </label>
        <label className="text-xs text-ink-secondary">
          Subject
          <input
            type="text"
            className={`${inputClassName} mt-1 text-xs`}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>
      </div>
      <label className="block text-xs text-ink-secondary">
        Recipient (one line per row)
        <textarea
          rows={2}
          className={`${inputClassName} mt-1 text-xs`}
          value={recipientText}
          onChange={(e) => setRecipientText(e.target.value)}
        />
      </label>

      {/* Default template style row */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 p-3 sm:grid-cols-4">
        <label className="text-xs text-ink-secondary">
          Default font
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
          Base size (pt)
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

      {/* Rich-text toolbar */}
      <div>
        <div className="flex flex-wrap items-center gap-1 rounded-t-lg border border-border-subtle bg-surface-subtle p-2 text-xs">
          <button type="button" title="Undo" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().undo().run()}>
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Redo" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().redo().run()}>
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <span className="mx-1 h-4 w-px bg-border-subtle" />
          <button type="button" title="Bold" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().toggleBold().run()}>
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Italic" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().toggleItalic().run()}>
            <Italic className="h-3.5 w-3.5" />
          </button>
          <select
            aria-label="Selection font family"
            className="rounded border border-border-subtle bg-surface-card px-1 py-0.5 text-xs"
            defaultValue=""
            onChange={(e) => e.target.value && applyRunStyle({ fontFamily: e.target.value })}
          >
            <option value="">Font</option>
            {FONT_FAMILY_OPTIONS.map((f) => (
              <option key={f.key} value={f.key}>{f.label}</option>
            ))}
          </select>
          <select
            aria-label="Selection font size"
            className="rounded border border-border-subtle bg-surface-card px-1 py-0.5 text-xs"
            defaultValue=""
            onChange={(e) => e.target.value && applyRunStyle({ fontSizePt: Number(e.target.value) })}
          >
            <option value="">Size</option>
            {FONT_SIZE_OPTIONS.map((sz) => (
              <option key={sz} value={String(sz)}>{sz} pt</option>
            ))}
          </select>
          <select
            aria-label="Selection text color"
            className="rounded border border-border-subtle bg-surface-card px-1 py-0.5 text-xs"
            defaultValue=""
            onChange={(e) => e.target.value && applyRunStyle({ colorHex: e.target.value })}
          >
            <option value="">Color</option>
            {TEXT_COLOR_OPTIONS.map((c) => (
              <option key={c.hex} value={c.hex}>{c.label}</option>
            ))}
          </select>
          <span className="mx-1 h-4 w-px bg-border-subtle" />
          <button type="button" title="Align left" className="rounded p-1 hover:bg-surface-hover" onClick={() => setParagraphAlign("left")}>
            <AlignLeft className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Align center" className="rounded p-1 hover:bg-surface-hover" onClick={() => setParagraphAlign("center")}>
            <AlignCenter className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Align right" className="rounded p-1 hover:bg-surface-hover" onClick={() => setParagraphAlign("right")}>
            <AlignRight className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Justify" className="rounded p-1 hover:bg-surface-hover" onClick={() => setParagraphAlign("justify")}>
            <AlignJustify className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Decrease indent" className="rounded p-1 hover:bg-surface-hover" onClick={() => adjustIndent(-1)}>
            <IndentDecrease className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Increase indent" className="rounded p-1 hover:bg-surface-hover" onClick={() => adjustIndent(1)}>
            <IndentIncrease className="h-3.5 w-3.5" />
          </button>
          <select
            aria-label="Paragraph spacing"
            className="rounded border border-border-subtle bg-surface-card px-1 py-0.5 text-xs"
            defaultValue=""
            onChange={(e) => e.target.value && setParagraphSpacing(Number(e.target.value))}
          >
            <option value="">Spacing</option>
            {SPACE_AFTER_OPTIONS.map((pt) => (
              <option key={pt} value={String(pt)}>{pt} pt</option>
            ))}
          </select>
          <span className="mx-1 h-4 w-px bg-border-subtle" />
          <button type="button" title="Bullet list" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().toggleBulletList().run()}>
            <List className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Numbered list" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
            <ListOrdered className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Insert link" className="rounded p-1 hover:bg-surface-hover" onClick={() => setLinkInputOpen((v) => !v)}>
            <Link2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Clear formatting" className="rounded p-1 hover:bg-surface-hover" onClick={() => editor?.chain().focus().unsetAllMarks().run()}>
            <Eraser className="h-3.5 w-3.5" />
          </button>
        </div>

        {linkInputOpen && (
          <div className="flex items-center gap-2 border-x border-border-subtle bg-surface-subtle/60 px-2 py-1.5 text-xs">
            <input
              type="text"
              className={`${inputClassName} flex-1 text-xs`}
              placeholder="https://example.com or mailto:user@example.com"
              value={linkUrlInput}
              onChange={(e) => setLinkUrlInput(e.target.value)}
            />
            <Button type="button" variant="secondary" onClick={applyLink}>Apply link</Button>
            <button type="button" className="text-ink-secondary hover:underline" onClick={() => setLinkInputOpen(false)}>Cancel</button>
          </div>
        )}

        <EditorContent editor={editor} />
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
        <Button type="button" disabled={saving} onClick={handleSave}>
          {saving ? "Saving..." : "Save cover letter"}
        </Button>
        <Button type="button" variant="secondary" onClick={handleCopyLetter}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy letter"}
        </Button>
        {!confirmReplaceTemplate ? (
          <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmReplaceTemplate(true)}>
            Set as default template
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-md border border-warning-border bg-warning-soft px-2 py-1 text-xs text-warning-ink">
            Replace default cover-letter layout?
            <button type="button" className="font-semibold underline" onClick={handleReplaceTemplate}>Replace default</button>
            <button type="button" className="hover:underline" onClick={() => setConfirmReplaceTemplate(false)}>Cancel</button>
          </span>
        )}
        {!confirmDelete ? (
          <Button type="button" variant="secondary" disabled={saving} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete cover letter
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-md border border-danger-border bg-danger-soft px-2 py-1 text-xs text-danger-ink">
            Delete saved cover letter?
            <button type="button" className="font-semibold underline" onClick={handleDelete}>Confirm delete</button>
            <button type="button" className="hover:underline" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        )}
      </div>
    </div>
  );
}
