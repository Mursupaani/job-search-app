import type { CoverLetterContent, DocumentLanguage, TypstFontFamilyKey } from "./cover-letter-tiptap.ts";

export type DocumentType = "cv" | "cover_letter";
export type WritingStyle =
  | "formal"
  | "relaxed"
  | "playful"
  | "direct_and_concise"
  | "warm_and_personable"
  | "confident_and_results_focused";

export const WRITING_STYLE_OPTIONS: ReadonlyArray<{ key: WritingStyle; label: string }> = [
  { key: "direct_and_concise", label: "Direct and concise" },
  { key: "formal", label: "Formal" },
  { key: "relaxed", label: "Relaxed" },
  { key: "playful", label: "Playful" },
  { key: "warm_and_personable", label: "Warm and personable" },
  { key: "confident_and_results_focused", label: "Confident and results-focused" },
];

export interface CvExperienceItem {
  title: string;
  organization?: string | null;
  period?: string | null;
  location?: string | null;
  bullets: string[];
}

export interface CvEducationItem {
  degree: string;
  institution?: string | null;
  period?: string | null;
  details?: string | null;
}

export interface CvLanguageItem {
  language: string;
  proficiency?: string | null;
}

export interface CvContent {
  headline: string | null;
  summary: string | null;
  experience: CvExperienceItem[];
  skills: string[];
  education: CvEducationItem[];
  languages: CvLanguageItem[];
}

export interface DocumentLayout {
  fontFamily: TypstFontFamilyKey;
  fontSizePt: number;
  accentColorHex: string;
}

export interface DocumentTemplateRecord extends DocumentLayout {
  docType: DocumentType;
  writingStyle: WritingStyle;
  layoutOptions: Record<string, unknown>;
  updatedAt: string | null;
}

export interface CvSemanticDiff {
  headline: { status: string; before: string | null; after: string | null };
  summary: { status: string; before: string | null; after: string | null };
  skills: { added: string[]; removed: string[] };
  experience: Array<{
    key: string;
    status: string;
    title: string;
    organization: string | null;
    period: string | null;
    addedBullets: string[];
    removedBullets: string[];
  }>;
  education: { added: string[]; removed: string[] };
  languages: { added: string[]; removed: string[] };
  hasChanges: boolean;
}

export interface ConsistencyFinding {
  severity: "conflict" | "warning";
  category: string;
  summary: string;
  cvExcerpt: string;
  coverLetterExcerpt: string;
  profileEvidence: string;
}

export interface DocumentVersionRecord {
  id: number;
  documentId: number;
  versionNumber: number;
  source: string;
  language: DocumentLanguage;
  writingStyle: WritingStyle;
  content: CvContent | CoverLetterContent;
  layout: DocumentLayout;
  changeSummary: string | null;
  parentVersionId: number | null;
  createdAt: string;
}

export interface DocumentRecord {
  id: number;
  postingId: number;
  docType: DocumentType;
  language: DocumentLanguage;
  writingStyle: WritingStyle;
  currentVersionId: number | null;
  baselineVersionId: number | null;
  lastReviewedVersionId: number | null;
  consistencyStatus: "unchecked" | "checking" | "clean" | "conflicts" | "failed";
  consistencyFindings: ConsistencyFinding[];
  consistencyCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
  currentVersion: DocumentVersionRecord | null;
  baselineVersion: DocumentVersionRecord | null;
  lastReviewedVersion: DocumentVersionRecord | null;
  cvDiff: CvSemanticDiff | null;
  versionsCount: number;
}

export interface StartingPointOption {
  documentId: number;
  postingId: number;
  docType: DocumentType;
  language: DocumentLanguage;
  label: string;
  updatedAt: string;
}

export interface PostingDraftsResponse {
  documents: DocumentRecord[];
  detectedLanguage: DocumentLanguage | "ambiguous";
  activeJobs: Array<{
    id: number;
    jobType: string;
    status: string;
    errorMessage: string | null;
    aiRequestAttemptId: string | null;
  }>;
  startingPoints: StartingPointOption[];
  templates: { cv: DocumentTemplateRecord; coverLetter: DocumentTemplateRecord };
}

export async function fetchPostingDocuments(
  postingId: number,
): Promise<{ status: "ok"; data: PostingDraftsResponse } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/postings/${postingId}/documents`, { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { status: "error", message: body.error ?? "Could not load drafts." };
  }
  return { status: "ok", data: (await res.json()) as PostingDraftsResponse };
}

export async function generatePostingDocuments(
  postingId: number,
  payload: {
    target: "cv" | "cover_letter" | "both";
    language?: DocumentLanguage;
    cvWritingStyle?: WritingStyle;
    coverLetterWritingStyle?: WritingStyle;
    startingCvDocumentId?: number | null;
    startingCoverLetterDocumentId?: number | null;
    proceedDespiteReview?: boolean;
  },
): Promise<{ status: "ok"; queuedJobIds: number[] } | { status: "unauthenticated" } | { status: "error"; code?: string; message: string }> {
  const res = await fetch(`/api/postings/${postingId}/documents/generate`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { queuedJobIds?: number[]; code?: string; error?: string };
  if (!res.ok) {
    return { status: "error", code: body.code, message: body.error ?? "Could not start drafting." };
  }
  return { status: "ok", queuedJobIds: body.queuedJobIds ?? [] };
}

export async function saveDocumentVersion(
  documentId: number,
  payload: {
    content: CvContent | CoverLetterContent;
    layout: DocumentLayout;
    writingStyle?: WritingStyle;
    changeSummary?: string | null;
  },
): Promise<{ status: "ok"; document: DocumentRecord; wordingChanged: boolean } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/documents/${documentId}/versions`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { document?: DocumentRecord; wordingChanged?: boolean; error?: string };
  if (!res.ok || !body.document) {
    return { status: "error", message: body.error ?? "Could not save draft." };
  }
  return { status: "ok", document: body.document, wordingChanged: Boolean(body.wordingChanged) };
}

export async function approveDocument(
  documentId: number,
): Promise<{ status: "ok"; document: DocumentRecord } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/documents/${documentId}/approve`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { document?: DocumentRecord; error?: string };
  if (!res.ok || !body.document) {
    return { status: "error", message: body.error ?? "Could not approve draft." };
  }
  return { status: "ok", document: body.document };
}

export async function changeDocumentLanguage(
  documentId: number,
  language: DocumentLanguage,
): Promise<{ status: "ok" } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/documents/${documentId}/change-language`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language }),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { status: "error", message: body.error ?? "Could not change language." };
  }
  return { status: "ok" };
}

export interface DocumentVersionSummaryItem {
  id: number;
  versionNumber: number;
  source: string;
  language: DocumentLanguage;
  createdAt: string;
  isSubmitted: boolean;
}

export async function listDocumentVersions(
  documentId: number,
): Promise<{ status: "ok"; versions: DocumentVersionSummaryItem[] } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/documents/${documentId}/versions`, { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { versions?: DocumentVersionSummaryItem[]; error?: string };
  if (!res.ok) {
    return { status: "error", message: body.error ?? "Could not load document versions." };
  }
  return { status: "ok", versions: body.versions ?? [] };
}

export async function deleteDocument(
  documentId: number,
): Promise<{ status: "ok"; preservedSubmittedVersions: number } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/documents/${documentId}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { preservedSubmittedVersions?: number; error?: string };
  if (!res.ok) {
    return { status: "error", message: body.error ?? "Could not delete document." };
  }
  return { status: "ok", preservedSubmittedVersions: body.preservedSubmittedVersions ?? 0 };
}

export async function updateDefaultTemplate(
  docType: DocumentType,
  payload: DocumentLayout & { writingStyle: WritingStyle },
): Promise<{ status: "ok"; template: DocumentTemplateRecord } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/document-templates/${docType}`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { template?: DocumentTemplateRecord; error?: string };
  if (!res.ok || !body.template) {
    return { status: "error", message: body.error ?? "Could not update default template." };
  }
  return { status: "ok", template: body.template };
}

export function getDocumentPdfUrl(documentId: number, versionId: number, download = false): string {
  return `/api/documents/${documentId}/versions/${versionId}/pdf${download ? "?download=1" : ""}`;
}
