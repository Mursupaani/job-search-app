import type { QueryExecutor } from "./db.ts";
import type { ContactSnapshot, DocumentLayout } from "./document-diff.ts";
import type { DocumentType } from "./documents.ts";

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
  contactSnapshot: ContactSnapshot;
  layout: DocumentLayout;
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

export async function validateSubmittedVersion(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
  versionId: number,
  expectedDocType: DocumentType,
): Promise<{ ok: true; versionId: number; documentId: number } | { ok: false; error: string }> {
  const res = await db.query<{ id: number; document_id: number; doc_type: DocumentType }>(
    `SELECT dv.id, dv.document_id, d.doc_type
     FROM document_versions dv
     JOIN documents d ON d.id = dv.document_id AND d.owner_id = dv.owner_id
     WHERE dv.id = $1 AND dv.owner_id = $2 AND d.posting_id = $3`,
    [versionId, ownerId, postingId],
  );
  const row = res.rows[0];
  if (!row) {
    return {
      ok: false,
      error: `Selected ${expectedDocType === "cv" ? "CV" : "cover letter"} version was not found for this posting.`,
    };
  }
  if (row.doc_type !== expectedDocType) {
    return {
      ok: false,
      error: `Selected version does not match document type ${expectedDocType}.`,
    };
  }
  return { ok: true, versionId: row.id, documentId: row.document_id };
}

function parseSnapshot(raw: unknown): ContactSnapshot {
  const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    fullName: typeof rec.fullName === "string" ? rec.fullName : "Candidate",
    location: typeof rec.location === "string" ? rec.location : null,
    email: typeof rec.email === "string" ? rec.email : null,
    phone: typeof rec.phone === "string" ? rec.phone : null,
    links: Array.isArray(rec.links)
      ? rec.links.filter(
          (l): l is { label: string; url: string } =>
            typeof l === "object" &&
            l !== null &&
            typeof (l as Record<string, unknown>).label === "string" &&
            typeof (l as Record<string, unknown>).url === "string",
        )
      : [],
  };
}

function parseLayout(raw: unknown): DocumentLayout {
  const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const fontFamily =
    rec.fontFamily === "sans" ||
    rec.fontFamily === "serif" ||
    rec.fontFamily === "mono" ||
    rec.fontFamily === "dejavu-sans" ||
    rec.fontFamily === "dejavu-serif"
      ? rec.fontFamily
      : "sans";
  const fontSizePt = typeof rec.fontSizePt === "number" && Number.isFinite(rec.fontSizePt) ? rec.fontSizePt : 10;
  const accentColorHex =
    typeof rec.accentColorHex === "string" && /^#[0-9a-f]{6}$/.test(rec.accentColorHex)
      ? rec.accentColorHex
      : "#1f4e79";
  return { fontFamily, fontSizePt, accentColorHex };
}

export async function listApplicationsForOwner(
  db: QueryExecutor,
  ownerId: number,
): Promise<ApplicationListItem[]> {
  const res = await db.query<{
    id: number;
    posting_id: number;
    company_id: number | null;
    applied_at: Date;
    company_name: string;
    position_title: string;
    posting_summary: string | null;
    submitted_cv_version_id: number | null;
    submitted_cover_letter_version_id: number | null;
    cv_version_number: number | null;
    cover_letter_version_number: number | null;
    cv_document_id: number | null;
    cover_letter_document_id: number | null;
    cv_deleted_at: Date | null;
    cover_letter_deleted_at: Date | null;
    cv_photo_updated_after_submission: boolean;
    replies_count: string;
    latest_reply_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT a.id, a.posting_id, a.company_id, a.applied_at, a.company_name, a.position_title,
            a.posting_summary, a.submitted_cv_version_id, a.submitted_cover_letter_version_id,
            cv.version_number AS cv_version_number,
            cv.document_id AS cv_document_id,
            cl.version_number AS cover_letter_version_number,
            cl.document_id AS cover_letter_document_id,
            a.cv_deleted_at, a.cover_letter_deleted_at, a.cv_photo_updated_after_submission,
            (SELECT count(*) FROM application_replies ar WHERE ar.application_id = a.id AND ar.owner_id = a.owner_id) AS replies_count,
            (SELECT max(ar.received_at) FROM application_replies ar WHERE ar.application_id = a.id AND ar.owner_id = a.owner_id) AS latest_reply_at,
            a.created_at, a.updated_at
     FROM applications a
     LEFT JOIN document_versions cv ON cv.id = a.submitted_cv_version_id AND cv.owner_id = a.owner_id
     LEFT JOIN document_versions cl ON cl.id = a.submitted_cover_letter_version_id AND cl.owner_id = a.owner_id
     WHERE a.owner_id = $1
     ORDER BY a.applied_at DESC, a.id DESC`,
    [ownerId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    postingId: r.posting_id,
    companyId: r.company_id,
    appliedAt: r.applied_at.toISOString(),
    companyName: r.company_name,
    positionTitle: r.position_title,
    postingSummary: r.posting_summary,
    submittedCvVersionId: r.submitted_cv_version_id,
    submittedCoverLetterVersionId: r.submitted_cover_letter_version_id,
    cvVersionNumber: r.cv_version_number,
    coverLetterVersionNumber: r.cover_letter_version_number,
    cvDocumentId: r.cv_document_id,
    coverLetterDocumentId: r.cover_letter_document_id,
    cvDeletedAt: r.cv_deleted_at ? r.cv_deleted_at.toISOString() : null,
    coverLetterDeletedAt: r.cover_letter_deleted_at ? r.cover_letter_deleted_at.toISOString() : null,
    cvPhotoUpdatedAfterSubmission: r.cv_photo_updated_after_submission,
    repliesCount: Number(r.replies_count ?? 0),
    latestReplyAt: r.latest_reply_at ? r.latest_reply_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  }));
}

async function loadSubmittedVersionSummary(
  db: QueryExecutor,
  ownerId: number,
  versionId: number | null,
): Promise<SubmittedDocumentSummary | null> {
  if (versionId === null) return null;
  const res = await db.query<{
    id: number;
    document_id: number;
    version_number: number;
    language: "en" | "fi";
    writing_style: string;
    contact_snapshot_json: unknown;
    layout_json: unknown;
    created_at: Date;
  }>(
    `SELECT id, document_id, version_number, language, writing_style,
            contact_snapshot_json, layout_json, created_at
     FROM document_versions
     WHERE id = $1 AND owner_id = $2`,
    [versionId, ownerId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    documentId: row.document_id,
    versionId: row.id,
    versionNumber: row.version_number,
    language: row.language,
    writingStyle: row.writing_style,
    createdAt: row.created_at.toISOString(),
    contactSnapshot: parseSnapshot(row.contact_snapshot_json),
    layout: parseLayout(row.layout_json),
    pdfUrl: `/api/documents/${row.document_id}/versions/${row.id}/pdf`,
  };
}

export async function loadApplicationById(
  db: QueryExecutor,
  ownerId: number,
  applicationId: number,
): Promise<ApplicationDetail | null> {
  const list = await db.query<{
    id: number;
    posting_id: number;
    company_id: number | null;
    applied_at: Date;
    company_name: string;
    position_title: string;
    posting_summary: string | null;
    submitted_cv_version_id: number | null;
    submitted_cover_letter_version_id: number | null;
    cv_version_number: number | null;
    cover_letter_version_number: number | null;
    cv_document_id: number | null;
    cover_letter_document_id: number | null;
    cv_deleted_at: Date | null;
    cover_letter_deleted_at: Date | null;
    cv_photo_updated_after_submission: boolean;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT a.id, a.posting_id, a.company_id, a.applied_at, a.company_name, a.position_title,
            a.posting_summary, a.submitted_cv_version_id, a.submitted_cover_letter_version_id,
            cv.version_number AS cv_version_number,
            cv.document_id AS cv_document_id,
            cl.version_number AS cover_letter_version_number,
            cl.document_id AS cover_letter_document_id,
            a.cv_deleted_at, a.cover_letter_deleted_at, a.cv_photo_updated_after_submission,
            a.created_at, a.updated_at
     FROM applications a
     LEFT JOIN document_versions cv ON cv.id = a.submitted_cv_version_id AND cv.owner_id = a.owner_id
     LEFT JOIN document_versions cl ON cl.id = a.submitted_cover_letter_version_id AND cl.owner_id = a.owner_id
     WHERE a.id = $1 AND a.owner_id = $2`,
    [applicationId, ownerId],
  );
  const r = list.rows[0];
  if (!r) return null;

  const repliesRes = await db.query<{
    id: number;
    application_id: number;
    received_at: Date;
    content: string;
    created_at: Date;
  }>(
    `SELECT id, application_id, received_at, content, created_at
     FROM application_replies
     WHERE application_id = $1 AND owner_id = $2
     ORDER BY received_at ASC, id ASC`,
    [applicationId, ownerId],
  );
  const replies: ApplicationReplyRecord[] = repliesRes.rows.map((rep) => ({
    id: rep.id,
    applicationId: rep.application_id,
    receivedAt: rep.received_at.toISOString(),
    content: rep.content,
    createdAt: rep.created_at.toISOString(),
  }));

  const [submittedCv, submittedCoverLetter] = await Promise.all([
    loadSubmittedVersionSummary(db, ownerId, r.submitted_cv_version_id),
    loadSubmittedVersionSummary(db, ownerId, r.submitted_cover_letter_version_id),
  ]);

  return {
    id: r.id,
    postingId: r.posting_id,
    companyId: r.company_id,
    appliedAt: r.applied_at.toISOString(),
    companyName: r.company_name,
    positionTitle: r.position_title,
    postingSummary: r.posting_summary,
    submittedCvVersionId: r.submitted_cv_version_id,
    submittedCoverLetterVersionId: r.submitted_cover_letter_version_id,
    cvVersionNumber: r.cv_version_number,
    coverLetterVersionNumber: r.cover_letter_version_number,
    cvDocumentId: r.cv_document_id,
    coverLetterDocumentId: r.cover_letter_document_id,
    cvDeletedAt: r.cv_deleted_at ? r.cv_deleted_at.toISOString() : null,
    coverLetterDeletedAt: r.cover_letter_deleted_at ? r.cover_letter_deleted_at.toISOString() : null,
    cvPhotoUpdatedAfterSubmission: r.cv_photo_updated_after_submission,
    repliesCount: replies.length,
    latestReplyAt: replies.length > 0 ? replies[replies.length - 1]!.receivedAt : null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    submittedCv,
    submittedCoverLetter,
    replies,
  };
}
