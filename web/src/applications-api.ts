export interface ApplicationReplyRecord {
  id: number;
  applicationId: number;
  receivedAt: string;
  content: string;
  createdAt: string;
}

export interface SubmittedDocumentSummary {
  documentId: number;
  versionId: number;
  versionNumber: number;
  language: "en" | "fi";
  writingStyle: string;
  createdAt: string;
  contactSnapshot: {
    fullName: string;
    location: string | null;
    email: string | null;
    phone: string | null;
    links: Array<{ label: string; url: string }>;
  };
  layout: {
    fontFamily: string;
    fontSizePt: number;
    accentColorHex: string;
  };
  pdfUrl: string;
}

export interface ApplicationListItem {
  id: number;
  postingId: number;
  companyId: number | null;
  appliedAt: string;
  companyName: string;
  positionTitle: string;
  postingSummary: string | null;
  submittedCvVersionId: number | null;
  submittedCoverLetterVersionId: number | null;
  cvVersionNumber: number | null;
  coverLetterVersionNumber: number | null;
  cvDocumentId: number | null;
  coverLetterDocumentId: number | null;
  cvDeletedAt: string | null;
  coverLetterDeletedAt: string | null;
  cvPhotoUpdatedAfterSubmission: boolean;
  repliesCount: number;
  latestReplyAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationDetail extends ApplicationListItem {
  submittedCv: SubmittedDocumentSummary | null;
  submittedCoverLetter: SubmittedDocumentSummary | null;
  replies: ApplicationReplyRecord[];
}

export async function fetchApplications(): Promise<
  { status: "ok"; applications: ApplicationListItem[] } | { status: "unauthenticated" } | { status: "error"; message: string }
> {
  const res = await fetch("/api/applications", { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { applications?: ApplicationListItem[]; error?: string };
  if (!res.ok) return { status: "error", message: body.error ?? "Could not load applications." };
  return { status: "ok", applications: body.applications ?? [] };
}

export async function fetchApplicationDetail(
  applicationId: number,
): Promise<{ status: "ok"; application: ApplicationDetail } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/applications/${applicationId}`, { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { application?: ApplicationDetail; error?: string };
  if (!res.ok || !body.application) return { status: "error", message: body.error ?? "Could not load application." };
  return { status: "ok", application: body.application };
}

export async function markPostingAppliedWithSnapshot(
  postingId: number,
  payload: {
    appliedAt?: string | null;
    cvVersionId?: number | null;
    coverLetterVersionId?: number | null;
    companyName?: string | null;
    positionTitle?: string | null;
    summary?: string | null;
  },
): Promise<{ status: "ok"; applicationId: number | null } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/postings/${postingId}/mark-applied`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { applicationId?: number | null; error?: string };
  if (!res.ok) return { status: "error", message: body.error ?? "Could not mark posting as applied." };
  return { status: "ok", applicationId: body.applicationId ?? null };
}

export async function logApplicationReply(
  applicationId: number,
  payload: { receivedAt?: string | null; content: string },
): Promise<{ status: "ok"; reply: ApplicationReplyRecord } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/applications/${applicationId}/replies`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { reply?: ApplicationReplyRecord; error?: string };
  if (!res.ok || !body.reply) return { status: "error", message: body.error ?? "Could not log reply." };
  return { status: "ok", reply: body.reply };
}

export async function deleteApplicationReply(
  applicationId: number,
  replyId: number,
): Promise<{ status: "ok" } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/applications/${applicationId}/replies/${replyId}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (res.status === 401) return { status: "unauthenticated" };
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { status: "error", message: body.error ?? "Could not delete reply." };
  }
  return { status: "ok" };
}

export async function deleteSubmittedDocument(
  applicationId: number,
  docType: "cv" | "cover_letter",
): Promise<{ status: "ok"; application: ApplicationDetail } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/applications/${applicationId}/submitted-documents/${docType}`, {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: true }),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { application?: ApplicationDetail; error?: string };
  if (!res.ok || !body.application) {
    return { status: "error", message: body.error ?? "Could not delete submitted document." };
  }
  return { status: "ok", application: body.application };
}
