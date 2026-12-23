import type { QueryExecutor } from "./db.ts";
import {
  computeCvDiff,
  coverLetterToPlainText,
  normalizeCoverLetterContent,
  normalizeCvContent,
  normalizeDocumentLayout,
  type ContactSnapshot,
  type CoverLetterContent,
  type CvContent,
  type CvSemanticDiff,
  type DocumentLayout,
} from "./document-diff.ts";
import { isWritingStyle, type WritingStyle } from "./drafting-schemas.ts";
import {
  buildCoverLetterTypstSource,
  buildCvTypstSource,
  type CoverLetterBlock,
  type DocumentLanguage,
} from "./typst-templates.ts";

export type DocumentType = "cv" | "cover_letter";
export type DocumentVersionSource =
  | "base_profile"
  | "ai_draft"
  | "user_edit"
  | "starting_point_copy";
export type ConsistencyStatus = "unchecked" | "checking" | "clean" | "conflicts" | "failed";

export interface ConsistencyFinding {
  severity: "conflict" | "warning";
  category: "dates" | "titles" | "qualifications" | "skills" | "responsibilities" | "other";
  summary: string;
  cvExcerpt: string;
  coverLetterExcerpt: string;
  profileEvidence: string;
}

export interface DocumentTemplateRecord {
  docType: DocumentType;
  fontFamily: DocumentLayout["fontFamily"];
  fontSizePt: number;
  accentColorHex: string;
  writingStyle: WritingStyle;
  layoutOptions: Record<string, unknown>;
  updatedAt: string | null;
}

export interface DocumentVersionRecord {
  id: number;
  documentId: number;
  versionNumber: number;
  source: DocumentVersionSource;
  language: DocumentLanguage;
  writingStyle: WritingStyle;
  content: CvContent | CoverLetterContent;
  layout: DocumentLayout;
  contactSnapshot: ContactSnapshot;
  typstSource: string;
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
  consistencyStatus: ConsistencyStatus;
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

const DEFAULT_CV_LAYOUT: DocumentLayout = {
  fontFamily: "sans",
  fontSizePt: 10,
  accentColorHex: "#1f4e79",
};

const DEFAULT_COVER_LETTER_LAYOUT: DocumentLayout = {
  fontFamily: "sans",
  fontSizePt: 10.5,
  accentColorHex: "#1f4e79",
};

export function defaultLayoutForDocType(docType: DocumentType): DocumentLayout {
  return docType === "cv" ? { ...DEFAULT_CV_LAYOUT } : { ...DEFAULT_COVER_LETTER_LAYOUT };
}

export async function loadDocumentTemplate(
  db: QueryExecutor,
  ownerId: number,
  docType: DocumentType,
): Promise<DocumentTemplateRecord> {
  const res = await db.query<{
    font_family: string;
    font_size_pt: string;
    accent_color_hex: string;
    writing_style: string;
    layout_options: Record<string, unknown>;
    updated_at: Date;
  }>(
    `SELECT font_family, font_size_pt, accent_color_hex, writing_style, layout_options, updated_at
     FROM document_templates
     WHERE owner_id = $1 AND doc_type = $2`,
    [ownerId, docType],
  );
  const row = res.rows[0];
  if (!row) {
    const def = defaultLayoutForDocType(docType);
    return {
      docType,
      fontFamily: def.fontFamily,
      fontSizePt: def.fontSizePt,
      accentColorHex: def.accentColorHex,
      writingStyle: "direct_and_concise",
      layoutOptions: {},
      updatedAt: null,
    };
  }
  const layout = normalizeDocumentLayout(
    {
      fontFamily: row.font_family,
      fontSizePt: Number(row.font_size_pt),
      accentColorHex: row.accent_color_hex,
    },
    docType === "cv" ? 10 : 10.5,
  );
  return {
    docType,
    fontFamily: layout.fontFamily,
    fontSizePt: layout.fontSizePt,
    accentColorHex: layout.accentColorHex,
    writingStyle: isWritingStyle(row.writing_style) ? row.writing_style : "direct_and_concise",
    layoutOptions: row.layout_options ?? {},
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function upsertDocumentTemplate(
  db: QueryExecutor,
  ownerId: number,
  docType: DocumentType,
  input: {
    fontFamily?: unknown;
    fontSizePt?: unknown;
    accentColorHex?: unknown;
    writingStyle?: unknown;
    layoutOptions?: unknown;
  },
): Promise<DocumentTemplateRecord> {
  const existing = await loadDocumentTemplate(db, ownerId, docType);
  const layout = normalizeDocumentLayout(
    {
      fontFamily: input.fontFamily ?? existing.fontFamily,
      fontSizePt: input.fontSizePt ?? existing.fontSizePt,
      accentColorHex: input.accentColorHex ?? existing.accentColorHex,
    },
    docType === "cv" ? 10 : 10.5,
  );
  const writingStyle: WritingStyle = isWritingStyle(input.writingStyle)
    ? input.writingStyle
    : existing.writingStyle;
  const layoutOptions =
    typeof input.layoutOptions === "object" && input.layoutOptions !== null && !Array.isArray(input.layoutOptions)
      ? (input.layoutOptions as Record<string, unknown>)
      : existing.layoutOptions;

  const res = await db.query<{ updated_at: Date }>(
    `INSERT INTO document_templates (
        owner_id, doc_type, font_family, font_size_pt, accent_color_hex, writing_style, layout_options
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (owner_id, doc_type) DO UPDATE SET
        font_family = EXCLUDED.font_family,
        font_size_pt = EXCLUDED.font_size_pt,
        accent_color_hex = EXCLUDED.accent_color_hex,
        writing_style = EXCLUDED.writing_style,
        layout_options = EXCLUDED.layout_options,
        updated_at = CURRENT_TIMESTAMP
     RETURNING updated_at`,
    [
      ownerId,
      docType,
      layout.fontFamily,
      layout.fontSizePt,
      layout.accentColorHex,
      writingStyle,
      JSON.stringify(layoutOptions),
    ],
  );
  return {
    docType,
    fontFamily: layout.fontFamily,
    fontSizePt: layout.fontSizePt,
    accentColorHex: layout.accentColorHex,
    writingStyle,
    layoutOptions,
    updatedAt: res.rows[0]?.updated_at.toISOString() ?? null,
  };
}

/** Captures the user's selected contact details and links for a CV or cover letter snapshot. */
export async function captureContactSnapshot(
  db: QueryExecutor,
  ownerId: number,
  docType: DocumentType,
): Promise<{ snapshot: ContactSnapshot; headline: string | null; introduction: string | null }> {
  const profileRes = await db.query<{
    display_name: string;
    headline: string | null;
    introduction: string | null;
    contact_email: string | null;
    phone: string | null;
    city: string | null;
    country: string | null;
    street_address: string | null;
    include_email_on_cv: boolean;
    include_email_on_cover_letter: boolean;
    include_phone_on_cv: boolean;
    include_phone_on_cover_letter: boolean;
    include_city_on_cv: boolean;
    include_city_on_cover_letter: boolean;
    include_country_on_cv: boolean;
    include_country_on_cover_letter: boolean;
    include_street_address_on_cv: boolean;
    include_street_address_on_cover_letter: boolean;
  }>(
    `SELECT display_name, headline, introduction, contact_email, phone, city, country, street_address,
            include_email_on_cv, include_email_on_cover_letter,
            include_phone_on_cv, include_phone_on_cover_letter,
            include_city_on_cv, include_city_on_cover_letter,
            include_country_on_cv, include_country_on_cover_letter,
            include_street_address_on_cv, include_street_address_on_cover_letter
     FROM profiles
     WHERE account_id = $1`,
    [ownerId],
  );
  const p = profileRes.rows[0];
  const isCv = docType === "cv";

  const locationParts: string[] = [];
  if (p) {
    if ((isCv ? p.include_street_address_on_cv : p.include_street_address_on_cover_letter) && p.street_address?.trim()) {
      locationParts.push(p.street_address.trim());
    }
    if ((isCv ? p.include_city_on_cv : p.include_city_on_cover_letter) && p.city?.trim()) {
      locationParts.push(p.city.trim());
    }
    if ((isCv ? p.include_country_on_cv : p.include_country_on_cover_letter) && p.country?.trim()) {
      locationParts.push(p.country.trim());
    }
  }

  const linksRes = await db.query<{ label: string; url: string }>(
    `SELECT label, url
     FROM profile_links
     WHERE account_id = $1
       AND ${isCv ? "include_on_cv" : "include_on_cover_letter"} = true
     ORDER BY sort_order ASC, id ASC`,
    [ownerId],
  );

  return {
    snapshot: {
      fullName: p?.display_name?.trim() || "Candidate",
      location: locationParts.length > 0 ? locationParts.join(", ") : null,
      email: p && (isCv ? p.include_email_on_cv : p.include_email_on_cover_letter) ? p.contact_email?.trim() || null : null,
      phone: p && (isCv ? p.include_phone_on_cv : p.include_phone_on_cover_letter) ? p.phone?.trim() || null : null,
      links: linksRes.rows.map((l) => ({ label: l.label, url: l.url })),
    },
    headline: p?.headline?.trim() || null,
    introduction: p?.introduction?.trim() || null,
  };
}

/** Builds a base CV content snapshot strictly from confirmed career facts and skills. */
export async function buildBaseCvFromProfile(
  db: QueryExecutor,
  ownerId: number,
): Promise<{ content: CvContent; contactSnapshot: ContactSnapshot }> {
  const { snapshot, headline, introduction } = await captureContactSnapshot(db, ownerId, "cv");
  const factsRes = await db.query<{
    category: string;
    title: string;
    organization: string | null;
    summary: string;
    outcomes: string | null;
    start_month: string | null;
    end_month: string | null;
    proficiency: string | null;
    proficiency_level: string | null;
  }>(
    `SELECT category, title, organization, summary, outcomes, start_month, end_month, proficiency, proficiency_level
     FROM career_facts
     WHERE account_id = $1 AND confirmed = true
     ORDER BY COALESCE(end_month, '9999-12') DESC, COALESCE(start_month, '0000-01') DESC, id ASC`,
    [ownerId],
  );
  const skillsRes = await db.query<{ name: string }>(
    `SELECT name
     FROM skills
     WHERE account_id = $1 AND confirmed = true
     ORDER BY category ASC, name ASC`,
    [ownerId],
  );

  const experience = factsRes.rows
    .filter((f) => f.category === "experience" || f.category === "project" || f.category === "volunteering")
    .map((f) => {
      const period = f.start_month
        ? `${f.start_month} – ${f.end_month ?? "Present"}`
        : f.end_month ?? null;
      const bullets = [f.summary, ...(f.outcomes ? [f.outcomes] : [])]
        .map((b) => b.trim())
        .filter(Boolean);
      return {
        title: f.title,
        organization: f.organization,
        period,
        location: null,
        bullets,
      };
    });

  const education = factsRes.rows
    .filter((f) => f.category === "education" || f.category === "certification")
    .map((f) => {
      const period = f.start_month
        ? `${f.start_month} – ${f.end_month ?? "Present"}`
        : f.end_month ?? null;
      return {
        degree: f.title,
        institution: f.organization,
        period,
        details: f.summary.trim() || null,
      };
    });

  const languages = factsRes.rows
    .filter((f) => f.category === "language")
    .map((f) => ({
      language: f.title,
      proficiency: f.proficiency_level?.trim() || f.proficiency?.trim() || null,
    }));

  return {
    content: {
      headline,
      summary: introduction,
      experience,
      skills: skillsRes.rows.map((s) => s.name),
      education,
      languages,
    },
    contactSnapshot: snapshot,
  };
}

export function buildTypstForVersion(params: {
  docType: DocumentType;
  language: DocumentLanguage;
  content: CvContent | CoverLetterContent;
  layout: DocumentLayout;
  contactSnapshot: ContactSnapshot;
}): string {
  if (params.docType === "cv") {
    const cv = params.content as CvContent;
    return buildCvTypstSource({
      language: params.language,
      fullName: params.contactSnapshot.fullName,
      headline: cv.headline,
      location: params.contactSnapshot.location,
      email: params.contactSnapshot.email,
      phone: params.contactSnapshot.phone,
      links: params.contactSnapshot.links,
      summary: cv.summary,
      experience: cv.experience,
      skills: cv.skills,
      education: cv.education,
      languages: cv.languages,
      fontFamily: params.layout.fontFamily,
      fontSizePt: params.layout.fontSizePt,
      accentColorHex: params.layout.accentColorHex,
    });
  }
  const letter = params.content as CoverLetterContent;
  return buildCoverLetterTypstSource({
    language: params.language,
    senderName: params.contactSnapshot.fullName,
    senderLocation: params.contactSnapshot.location,
    senderEmail: params.contactSnapshot.email,
    senderPhone: params.contactSnapshot.phone,
    senderLinks: params.contactSnapshot.links,
    dateText: letter.dateText,
    recipientLines: letter.recipientLines,
    subject: letter.subject,
    blocks: letter.blocks,
    fontFamily: params.layout.fontFamily,
    fontSizePt: params.layout.fontSizePt,
    accentColorHex: params.layout.accentColorHex,
  });
}

interface DocumentVersionRow {
  id: number;
  document_id: number;
  version_number: number;
  source: DocumentVersionSource;
  language: DocumentLanguage;
  writing_style: WritingStyle;
  content_json: unknown;
  layout_json: unknown;
  contact_snapshot_json: unknown;
  typst_source: string;
  change_summary: string | null;
  parent_version_id: number | null;
  created_at: Date;
}

function serializeVersionRow(docType: DocumentType, row: DocumentVersionRow): DocumentVersionRecord {
  const layout = normalizeDocumentLayout(row.layout_json, docType === "cv" ? 10 : 10.5);
  const content =
    docType === "cv"
      ? normalizeCvContent(row.content_json)
      : normalizeCoverLetterContent(row.content_json);
  const rawContact =
    typeof row.contact_snapshot_json === "object" && row.contact_snapshot_json !== null
      ? (row.contact_snapshot_json as Record<string, unknown>)
      : {};
  const contactSnapshot: ContactSnapshot = {
    fullName: typeof rawContact.fullName === "string" ? rawContact.fullName : "Candidate",
    location: typeof rawContact.location === "string" ? rawContact.location : null,
    email: typeof rawContact.email === "string" ? rawContact.email : null,
    phone: typeof rawContact.phone === "string" ? rawContact.phone : null,
    links: Array.isArray(rawContact.links)
      ? rawContact.links
          .filter((l): l is { label: string; url: string } =>
            typeof l === "object" && l !== null && typeof (l as Record<string, unknown>).label === "string" && typeof (l as Record<string, unknown>).url === "string",
          )
      : [],
  };
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    source: row.source,
    language: row.language,
    writingStyle: row.writing_style,
    content,
    layout,
    contactSnapshot,
    typstSource: row.typst_source,
    changeSummary: row.change_summary,
    parentVersionId: row.parent_version_id,
    createdAt: row.created_at.toISOString(),
  };
}

export async function insertDocumentVersion(
  db: QueryExecutor,
  params: {
    documentId: number;
    ownerId: number;
    docType: DocumentType;
    source: DocumentVersionSource;
    language: DocumentLanguage;
    writingStyle: WritingStyle;
    content: CvContent | CoverLetterContent;
    layout: DocumentLayout;
    contactSnapshot: ContactSnapshot;
    changeSummary?: string | null;
    parentVersionId?: number | null;
  },
): Promise<DocumentVersionRecord> {
  const nextNumRes = await db.query<{ next_num: number }>(
    `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_num
     FROM document_versions
     WHERE document_id = $1 AND owner_id = $2`,
    [params.documentId, params.ownerId],
  );
  const versionNumber = Number(nextNumRes.rows[0]?.next_num ?? 1);
  const typstSource = buildTypstForVersion({
    docType: params.docType,
    language: params.language,
    content: params.content,
    layout: params.layout,
    contactSnapshot: params.contactSnapshot,
  });
  const trimmedSummary = params.changeSummary?.trim().slice(0, 4000) || null;

  const insertRes = await db.query<DocumentVersionRow>(
    `INSERT INTO document_versions (
        document_id, owner_id, version_number, source, language, writing_style,
        content_json, layout_json, contact_snapshot_json, typst_source,
        change_summary, parent_version_id
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12)
     RETURNING id, document_id, version_number, source, language, writing_style,
               content_json, layout_json, contact_snapshot_json, typst_source,
               change_summary, parent_version_id, created_at`,
    [
      params.documentId,
      params.ownerId,
      versionNumber,
      params.source,
      params.language,
      params.writingStyle,
      JSON.stringify(params.content),
      JSON.stringify(params.layout),
      JSON.stringify(params.contactSnapshot),
      typstSource,
      trimmedSummary,
      params.parentVersionId ?? null,
    ],
  );
  return serializeVersionRow(params.docType, insertRes.rows[0]!);
}

export async function getOrCreateDocument(
  db: QueryExecutor,
  params: {
    ownerId: number;
    postingId: number;
    docType: DocumentType;
    language: DocumentLanguage;
    writingStyle: WritingStyle;
  },
): Promise<{ id: number; currentVersionId: number | null; baselineVersionId: number | null }> {
  const existing = await db.query<{
    id: number;
    current_version_id: number | null;
    baseline_version_id: number | null;
  }>(
    `SELECT id, current_version_id, baseline_version_id
     FROM documents
     WHERE posting_id = $1 AND owner_id = $2 AND doc_type = $3`,
    [params.postingId, params.ownerId, params.docType],
  );
  if (existing.rows[0]) {
    await db.query(
      `UPDATE documents
       SET language = $2, writing_style = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [existing.rows[0].id, params.language, params.writingStyle],
    );
    return {
      id: existing.rows[0].id,
      currentVersionId: existing.rows[0].current_version_id,
      baselineVersionId: existing.rows[0].baseline_version_id,
    };
  }
  const inserted = await db.query<{ id: number }>(
    `INSERT INTO documents (owner_id, posting_id, doc_type, language, writing_style)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [params.ownerId, params.postingId, params.docType, params.language, params.writingStyle],
  );
  return { id: inserted.rows[0]!.id, currentVersionId: null, baselineVersionId: null };
}

export async function loadDocumentById(
  db: QueryExecutor,
  ownerId: number,
  documentId: number,
): Promise<DocumentRecord | null> {
  const docRes = await db.query<{
    id: number;
    posting_id: number;
    doc_type: DocumentType;
    language: DocumentLanguage;
    writing_style: WritingStyle;
    current_version_id: number | null;
    baseline_version_id: number | null;
    last_reviewed_version_id: number | null;
    consistency_status: ConsistencyStatus;
    consistency_findings: ConsistencyFinding[];
    consistency_checked_at: Date | null;
    created_at: Date;
    updated_at: Date;
    versions_count: string;
  }>(
    `SELECT d.id, d.posting_id, d.doc_type, d.language, d.writing_style,
            d.current_version_id, d.baseline_version_id, d.last_reviewed_version_id,
            d.consistency_status, d.consistency_findings, d.consistency_checked_at,
            d.created_at, d.updated_at,
            (SELECT count(*) FROM document_versions v WHERE v.document_id = d.id) AS versions_count
     FROM documents d
     WHERE d.id = $1 AND d.owner_id = $2`,
    [documentId, ownerId],
  );
  const doc = docRes.rows[0];
  if (!doc) return null;

  const versionIds = [
    doc.current_version_id,
    doc.baseline_version_id,
    doc.last_reviewed_version_id,
  ].filter((v): v is number => v !== null);
  const versionsMap = new Map<number, DocumentVersionRecord>();
  if (versionIds.length > 0) {
    const vRes = await db.query<DocumentVersionRow>(
      `SELECT id, document_id, version_number, source, language, writing_style,
              content_json, layout_json, contact_snapshot_json, typst_source,
              change_summary, parent_version_id, created_at
       FROM document_versions
       WHERE owner_id = $1 AND id = ANY($2::int[])`,
      [ownerId, versionIds],
    );
    for (const row of vRes.rows) {
      versionsMap.set(row.id, serializeVersionRow(doc.doc_type, row));
    }
  }

  const currentVersion = doc.current_version_id ? versionsMap.get(doc.current_version_id) ?? null : null;
  const baselineVersion = doc.baseline_version_id ? versionsMap.get(doc.baseline_version_id) ?? null : null;
  const lastReviewedVersion = doc.last_reviewed_version_id ? versionsMap.get(doc.last_reviewed_version_id) ?? null : null;

  // For revisions after approval, diff against lastReviewedVersion; otherwise baselineVersion.
  const diffRef = lastReviewedVersion && lastReviewedVersion.id !== currentVersion?.id
    ? lastReviewedVersion
    : baselineVersion;
  const cvDiff =
    doc.doc_type === "cv" && currentVersion && diffRef
      ? computeCvDiff(diffRef.content as CvContent, currentVersion.content as CvContent)
      : null;

  return {
    id: doc.id,
    postingId: doc.posting_id,
    docType: doc.doc_type,
    language: doc.language,
    writingStyle: doc.writing_style,
    currentVersionId: doc.current_version_id,
    baselineVersionId: doc.baseline_version_id,
    lastReviewedVersionId: doc.last_reviewed_version_id,
    consistencyStatus: doc.consistency_status,
    consistencyFindings: Array.isArray(doc.consistency_findings) ? doc.consistency_findings : [],
    consistencyCheckedAt: doc.consistency_checked_at ? doc.consistency_checked_at.toISOString() : null,
    createdAt: doc.created_at.toISOString(),
    updatedAt: doc.updated_at.toISOString(),
    currentVersion,
    baselineVersion,
    lastReviewedVersion,
    cvDiff,
    versionsCount: Number(doc.versions_count ?? 0),
  };
}

export async function listDocumentsForPosting(
  db: QueryExecutor,
  ownerId: number,
  postingId: number,
): Promise<DocumentRecord[]> {
  const res = await db.query<{ id: number }>(
    `SELECT id FROM documents WHERE owner_id = $1 AND posting_id = $2 AND current_version_id IS NOT NULL ORDER BY doc_type ASC`,
    [ownerId, postingId],
  );
  const docs: DocumentRecord[] = [];
  for (const row of res.rows) {
    const doc = await loadDocumentById(db, ownerId, row.id);
    if (doc) docs.push(doc);
  }
  return docs;
}

export async function listDocumentVersions(
  db: QueryExecutor,
  ownerId: number,
  documentId: number,
): Promise<Array<{ id: number; versionNumber: number; source: DocumentVersionSource; language: DocumentLanguage; createdAt: string; isSubmitted: boolean }>> {
  const res = await db.query<{
    id: number;
    version_number: number;
    source: DocumentVersionSource;
    language: DocumentLanguage;
    created_at: Date;
    is_submitted: boolean;
  }>(
    `SELECT dv.id, dv.version_number, dv.source, dv.language, dv.created_at,
            EXISTS (
              SELECT 1 FROM applications a
              WHERE a.owner_id = dv.owner_id
                AND (a.submitted_cv_version_id = dv.id OR a.submitted_cover_letter_version_id = dv.id)
            ) AS is_submitted
     FROM document_versions dv
     WHERE dv.owner_id = $1 AND dv.document_id = $2
     ORDER BY dv.version_number DESC, dv.id DESC`,
    [ownerId, documentId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    versionNumber: r.version_number,
    source: r.source,
    language: r.language,
    createdAt: r.created_at.toISOString(),
    isSubmitted: r.is_submitted,
  }));
}

export async function listStartingPoints(
  db: QueryExecutor,
  ownerId: number,
  excludePostingId: number,
): Promise<StartingPointOption[]> {
  const res = await db.query<{
    id: number;
    posting_id: number;
    doc_type: DocumentType;
    language: DocumentLanguage;
    company_name: string | null;
    position_title: string | null;
    updated_at: Date;
  }>(
    `SELECT d.id, d.posting_id, d.doc_type, d.language,
            jp.company_name, jp.position_title, d.updated_at
     FROM documents d
     JOIN job_postings jp ON jp.id = d.posting_id AND jp.owner_id = d.owner_id
     WHERE d.owner_id = $1
       AND d.posting_id <> $2
       AND d.current_version_id IS NOT NULL
     ORDER BY d.updated_at DESC
     LIMIT 30`,
    [ownerId, excludePostingId],
  );
  return res.rows.map((row) => ({
    documentId: row.id,
    postingId: row.posting_id,
    docType: row.doc_type,
    language: row.language,
    label: [row.position_title, row.company_name].filter(Boolean).join(" — ") || `Posting #${row.posting_id}`,
    updatedAt: row.updated_at.toISOString(),
  }));
}

export function extractDocumentWordingText(
  docType: DocumentType,
  content: CvContent | CoverLetterContent,
): string {
  if (docType === "cover_letter") {
    const letter = content as CoverLetterContent;
    // Omit ISO dateText header from AI prompts (it triggers phone/ID digit redaction and is metadata).
    return coverLetterToPlainText({ ...letter, dateText: null });
  }
  const cv = content as CvContent;
  const parts: string[] = [];
  if (cv.headline) parts.push(`Headline: ${cv.headline}`);
  if (cv.summary) parts.push(`Summary: ${cv.summary}`);
  for (const exp of cv.experience) {
    parts.push(`Experience: ${exp.title} | ${exp.organization ?? ""} | ${exp.period ?? ""} | ${exp.location ?? ""}`);
    for (const b of exp.bullets) parts.push(`- ${b}`);
  }
  if (cv.skills.length > 0) parts.push(`Skills: ${cv.skills.join(", ")}`);
  for (const edu of cv.education) {
    parts.push(`Education: ${edu.degree} | ${edu.institution ?? ""} | ${edu.period ?? ""} | ${edu.details ?? ""}`);
  }
  for (const lang of cv.languages) {
    parts.push(`Language: ${lang.language} (${lang.proficiency ?? ""})`);
  }
  return parts.join("\n");
}

export async function applyCvDraftAiResponse(
  db: QueryExecutor,
  params: {
    ownerId: number;
    postingId: number;
    language: DocumentLanguage;
    writingStyle: WritingStyle;
    startingDocumentId?: number | null;
    rawJsonText: string;
  },
): Promise<{ documentId: number; versionId: number }> {
  const parsed = JSON.parse(params.rawJsonText) as Record<string, unknown>;
  const content = normalizeCvContent(parsed);
  const changeSummary = typeof parsed.changeSummary === "string" ? parsed.changeSummary.trim() : null;
  const template = await loadDocumentTemplate(db, params.ownerId, "cv");
  const layout: DocumentLayout = {
    fontFamily: template.fontFamily,
    fontSizePt: template.fontSizePt,
    accentColorHex: template.accentColorHex,
  };
  const { snapshot } = await captureContactSnapshot(db, params.ownerId, "cv");
  const doc = await getOrCreateDocument(db, {
    ownerId: params.ownerId,
    postingId: params.postingId,
    docType: "cv",
    language: params.language,
    writingStyle: params.writingStyle,
  });

  let baselineVersionId = doc.baselineVersionId;
  if (!baselineVersionId && !doc.currentVersionId) {
    if (params.startingDocumentId) {
      const startDoc = await loadDocumentById(db, params.ownerId, params.startingDocumentId);
      if (startDoc && startDoc.docType === "cv" && startDoc.currentVersion) {
        const copied = await insertDocumentVersion(db, {
          documentId: doc.id,
          ownerId: params.ownerId,
          docType: "cv",
          source: "starting_point_copy",
          language: startDoc.currentVersion.language,
          writingStyle: startDoc.currentVersion.writingStyle,
          content: startDoc.currentVersion.content,
          layout: startDoc.currentVersion.layout,
          contactSnapshot: snapshot,
          changeSummary: "Starting point copied from previous CV.",
        });
        baselineVersionId = copied.id;
      }
    }
    if (!baselineVersionId) {
      const base = await buildBaseCvFromProfile(db, params.ownerId);
      const baseVer = await insertDocumentVersion(db, {
        documentId: doc.id,
        ownerId: params.ownerId,
        docType: "cv",
        source: "base_profile",
        language: params.language,
        writingStyle: params.writingStyle,
        content: base.content,
        layout,
        contactSnapshot: base.contactSnapshot,
        changeSummary: "Base CV created from approved career profile.",
      });
      baselineVersionId = baseVer.id;
    }
  }

  const version = await insertDocumentVersion(db, {
    documentId: doc.id,
    ownerId: params.ownerId,
    docType: "cv",
    source: "ai_draft",
    language: params.language,
    writingStyle: params.writingStyle,
    content,
    layout,
    contactSnapshot: snapshot,
    changeSummary,
    parentVersionId: doc.currentVersionId ?? baselineVersionId,
  });

  await db.query(
    `UPDATE documents
     SET current_version_id = $2,
         baseline_version_id = COALESCE(baseline_version_id, $3),
         consistency_status = 'unchecked',
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [doc.id, version.id, baselineVersionId],
  );
  return { documentId: doc.id, versionId: version.id };
}

export async function applyCoverLetterDraftAiResponse(
  db: QueryExecutor,
  params: {
    ownerId: number;
    postingId: number;
    language: DocumentLanguage;
    writingStyle: WritingStyle;
    rawJsonText: string;
  },
): Promise<{ documentId: number; versionId: number }> {
  const parsed = JSON.parse(params.rawJsonText) as Record<string, unknown>;
  const rawParagraphs = Array.isArray(parsed.paragraphs) ? parsed.paragraphs : [];
  const blocks: CoverLetterBlock[] = [];
  for (const item of rawParagraphs) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === "paragraph" && typeof rec.text === "string" && rec.text.trim()) {
      blocks.push({
        type: "paragraph",
        align: "left",
        indentLevel: 0,
        spaceAfterPt: 8,
        runs: [{ text: rec.text.trim() }],
      });
    } else if ((rec.type === "bullet_list" || rec.type === "numbered_list") && Array.isArray(rec.items)) {
      const items = rec.items
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .map((s) => [{ text: s.trim() }]);
      if (items.length > 0) {
        blocks.push({ type: rec.type, items, spaceAfterPt: 8 });
      }
    }
  }
  const content = normalizeCoverLetterContent({
    dateText: new Date().toISOString().slice(0, 10),
    recipientLines: Array.isArray(parsed.recipientLines) ? parsed.recipientLines : [],
    subject: typeof parsed.subject === "string" ? parsed.subject : null,
    blocks,
  });
  const changeSummary = typeof parsed.changeSummary === "string" ? parsed.changeSummary.trim() : null;
  const template = await loadDocumentTemplate(db, params.ownerId, "cover_letter");
  const layout: DocumentLayout = {
    fontFamily: template.fontFamily,
    fontSizePt: template.fontSizePt,
    accentColorHex: template.accentColorHex,
  };
  const { snapshot } = await captureContactSnapshot(db, params.ownerId, "cover_letter");
  const doc = await getOrCreateDocument(db, {
    ownerId: params.ownerId,
    postingId: params.postingId,
    docType: "cover_letter",
    language: params.language,
    writingStyle: params.writingStyle,
  });
  const version = await insertDocumentVersion(db, {
    documentId: doc.id,
    ownerId: params.ownerId,
    docType: "cover_letter",
    source: "ai_draft",
    language: params.language,
    writingStyle: params.writingStyle,
    content,
    layout,
    contactSnapshot: snapshot,
    changeSummary,
    parentVersionId: doc.currentVersionId,
  });
  await db.query(
    `UPDATE documents
     SET current_version_id = $2,
         baseline_version_id = COALESCE(baseline_version_id, $2),
         consistency_status = 'unchecked',
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [doc.id, version.id],
  );
  return { documentId: doc.id, versionId: version.id };
}

export async function applyConsistencyCheckAiResponse(
  db: QueryExecutor,
  params: {
    ownerId: number;
    postingId: number;
    rawJsonText: string;
  },
): Promise<{ status: ConsistencyStatus; findingsCount: number }> {
  const parsed = JSON.parse(params.rawJsonText) as { findings?: unknown };
  const rawFindings = Array.isArray(parsed.findings) ? parsed.findings : [];
  const findings: ConsistencyFinding[] = [];
  for (const item of rawFindings.slice(0, 30)) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const summary = typeof rec.summary === "string" ? rec.summary.trim().slice(0, 1000) : "";
    if (!summary) continue;
    findings.push({
      severity: rec.severity === "conflict" ? "conflict" : "warning",
      category:
        rec.category === "dates" ||
        rec.category === "titles" ||
        rec.category === "qualifications" ||
        rec.category === "skills" ||
        rec.category === "responsibilities"
          ? rec.category
          : "other",
      summary,
      cvExcerpt: typeof rec.cvExcerpt === "string" ? rec.cvExcerpt.trim().slice(0, 1000) : "",
      coverLetterExcerpt: typeof rec.coverLetterExcerpt === "string" ? rec.coverLetterExcerpt.trim().slice(0, 1000) : "",
      profileEvidence: typeof rec.profileEvidence === "string" ? rec.profileEvidence.trim().slice(0, 1000) : "",
    });
  }
  const status: ConsistencyStatus = findings.length > 0 ? "conflicts" : "clean";
  await db.query(
    `UPDATE documents
     SET consistency_status = $3,
         consistency_findings = $4::jsonb,
         consistency_checked_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE owner_id = $1 AND posting_id = $2`,
    [params.ownerId, params.postingId, status, JSON.stringify(findings)],
  );
  return { status, findingsCount: findings.length };
}

export async function enqueueDraftingJob(
  db: QueryExecutor,
  params: {
    ownerId: number;
    postingId: number;
    jobType: "cv_draft" | "cover_letter_draft" | "consistency_check";
    inputPayload?: Record<string, unknown>;
  },
): Promise<number> {
  const existing = await db.query<{ id: number }>(
    `SELECT id
     FROM background_jobs
     WHERE owner_id = $1 AND posting_id = $2 AND job_type = $3
       AND status IN (
         'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
         'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
       )
     LIMIT 1`,
    [params.ownerId, params.postingId, params.jobType],
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }
  const inserted = await db.query<{ id: number }>(
    `INSERT INTO background_jobs (owner_id, job_type, posting_id, status, input_payload, run_after)
     VALUES ($1, $2, $3, 'queued', $4::jsonb, CURRENT_TIMESTAMP)
     RETURNING id`,
    [
      params.ownerId,
      params.jobType,
      params.postingId,
      JSON.stringify(params.inputPayload ?? {}),
    ],
  );
  return inserted.rows[0]!.id;
}
