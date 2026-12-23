import type { QueryExecutor } from "./db.ts";
import { parseCompanySummaryResponse } from "./company-summary-schema.ts";

export type CompanySummaryStatus = "none" | "ready" | "needs_more_info";

export interface CompanySummarySource {
  type: "posting" | "user_notes";
  postingId?: number;
  label: string;
}

export interface CompanyCloseMatch {
  id: number;
  name: string;
  reason: "normalized_match" | "contains" | "similar_name";
}

export interface CompanyRecord {
  id: number;
  name: string;
  summary: string | null;
  summarySources: CompanySummarySource[];
  summaryGeneratedAt: string | null;
  summaryStatus: CompanySummaryStatus;
  extraNotes: string | null;
  createdAt: string;
  updatedAt: string;
  postingsCount: number;
  applicationsCount: number;
}

const CORPORATE_SUFFIXES = new Set([
  "oy",
  "oyj",
  "ab",
  "inc",
  "incorporated",
  "ltd",
  "limited",
  "llc",
  "gmbh",
  "ag",
  "as",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "sa",
  "bv",
  "nv",
  "fi",
  "group",
  "technologies",
  "technology",
  "software",
  "solutions",
]);

/** Normalizes a company name for fuzzy duplicate detection (ignores case, punctuation, and legal suffixes). */
export function normalizeCompanyNameForMatch(name: string): string {
  const cleaned = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim();
  if (!cleaned) return "";
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && CORPORATE_SUFFIXES.has(tokens[tokens.length - 1]!)) {
    tokens.pop();
  }
  return tokens.join(" ");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  if (Math.abs(a.length - b.length) > 4) return 99;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j]!;
  }
  return prev[b.length]!;
}

/** Computes close-match duplicate candidates against a list of existing companies for the same owner. */
export function findCloseCompanyMatches(
  candidateName: string,
  existing: Array<{ id: number; name: string }>,
  excludeCompanyId?: number,
): CompanyCloseMatch[] {
  const candidateExact = candidateName.normalize("NFKC").toLowerCase().trim();
  const candidateNorm = normalizeCompanyNameForMatch(candidateName);
  if (!candidateNorm) return [];

  const matches: CompanyCloseMatch[] = [];
  for (const row of existing) {
    if (excludeCompanyId !== undefined && row.id === excludeCompanyId) continue;
    const rowExact = row.name.normalize("NFKC").toLowerCase().trim();
    if (rowExact === candidateExact) continue; // exact case-insensitive match is handled separately
    const rowNorm = normalizeCompanyNameForMatch(row.name);
    if (!rowNorm) continue;

    if (rowNorm === candidateNorm) {
      matches.push({ id: row.id, name: row.name, reason: "normalized_match" });
      continue;
    }

    const shorter = rowNorm.length <= candidateNorm.length ? rowNorm : candidateNorm;
    const longer = rowNorm.length <= candidateNorm.length ? candidateNorm : rowNorm;
    if (shorter.length >= 4 && longer.includes(shorter)) {
      matches.push({ id: row.id, name: row.name, reason: "contains" });
      continue;
    }

    const maxLen = Math.max(rowNorm.length, candidateNorm.length);
    const dist = levenshteinDistance(rowNorm, candidateNorm);
    const allowedDist = maxLen >= 10 ? 3 : maxLen >= 6 ? 2 : 1;
    if (maxLen >= 4 && dist <= allowedDist) {
      matches.push({ id: row.id, name: row.name, reason: "similar_name" });
    }
  }

  return matches.slice(0, 5);
}

interface CompanyRow {
  id: number;
  name: string;
  summary: string | null;
  summary_sources: CompanySummarySource[];
  summary_generated_at: Date | null;
  summary_status: CompanySummaryStatus;
  extra_notes: string | null;
  created_at: Date;
  updated_at: Date;
  postings_count?: string | number;
  applications_count?: string | number;
}

export function serializeCompanyRow(row: CompanyRow): CompanyRecord {
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    summarySources: Array.isArray(row.summary_sources) ? row.summary_sources : [],
    summaryGeneratedAt: row.summary_generated_at ? row.summary_generated_at.toISOString() : null,
    summaryStatus: row.summary_status,
    extraNotes: row.extra_notes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    postingsCount: Number(row.postings_count ?? 0),
    applicationsCount: Number(row.applications_count ?? 0),
  };
}

export async function listOwnerCompanyNames(
  db: QueryExecutor,
  ownerId: number,
): Promise<Array<{ id: number; name: string }>> {
  const res = await db.query<{ id: number; name: string }>(
    `SELECT id, name FROM companies WHERE owner_id = $1 ORDER BY name ASC, id ASC`,
    [ownerId],
  );
  return res.rows;
}

/**
 * Finds an existing company by case-folded name (`pg_unicode_fast`) or creates one.
 * Always returns close-match candidates so the UI can prompt the user to merge duplicates.
 */
export async function findOrCreateCompanyByName(
  db: QueryExecutor,
  ownerId: number,
  rawName: string,
): Promise<{
  company: CompanyRecord;
  created: boolean;
  closeMatches: CompanyCloseMatch[];
}> {
  const name = rawName.trim().slice(0, 200);
  const existingRes = await db.query<CompanyRow>(
    `SELECT id, name, summary, summary_sources, summary_generated_at, summary_status,
            extra_notes, created_at, updated_at
     FROM companies
     WHERE owner_id = $1 AND casefold(name COLLATE "pg_unicode_fast") = casefold($2::text COLLATE "pg_unicode_fast")
     LIMIT 1`,
    [ownerId, name],
  );
  let row = existingRes.rows[0];
  let created = false;
  if (!row) {
    const insertRes = await db.query<CompanyRow>(
      `INSERT INTO companies (owner_id, name)
       VALUES ($1, $2)
       ON CONFLICT (owner_id, casefold(name COLLATE "pg_unicode_fast")) DO NOTHING
       RETURNING id, name, summary, summary_sources, summary_generated_at, summary_status,
                 extra_notes, created_at, updated_at`,
      [ownerId, name],
    );
    if (insertRes.rows[0]) {
      row = insertRes.rows[0];
      created = true;
    } else {
      const refetchRes = await db.query<CompanyRow>(
        `SELECT id, name, summary, summary_sources, summary_generated_at, summary_status,
                extra_notes, created_at, updated_at
         FROM companies
         WHERE owner_id = $1 AND casefold(name COLLATE "pg_unicode_fast") = casefold($2::text COLLATE "pg_unicode_fast")
         LIMIT 1`,
        [ownerId, name],
      );
      row = refetchRes.rows[0]!;
    }
  }

  const allCompanies = await listOwnerCompanyNames(db, ownerId);
  const closeMatches = findCloseCompanyMatches(name, allCompanies, row.id);
  return {
    company: serializeCompanyRow(row),
    created,
    closeMatches,
  };
}

export async function enqueueCompanySummaryJob(
  db: QueryExecutor,
  ownerId: number,
  companyId: number,
): Promise<number> {
  const existing = await db.query<{ id: number }>(
    `SELECT id
     FROM background_jobs
     WHERE owner_id = $1 AND company_id = $2 AND job_type = 'company_summary'
       AND status IN (
         'queued', 'preparing', 'awaiting_user', 'ready_to_dispatch',
         'queued_budget', 'queued_pricing', 'queued_fx', 'dispatching'
       )
     LIMIT 1`,
    [ownerId, companyId],
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }
  const inserted = await db.query<{ id: number }>(
    `INSERT INTO background_jobs (owner_id, job_type, company_id, status, run_after)
     VALUES ($1, 'company_summary', $2, 'queued', CURRENT_TIMESTAMP)
     RETURNING id`,
    [ownerId, companyId],
  );
  return inserted.rows[0]!.id;
}

export async function applyCompanySummaryAiResponse(
  db: QueryExecutor,
  ownerId: number,
  companyId: number,
  rawJsonText: string,
  sources: CompanySummarySource[],
): Promise<
  | { ok: true; status: "ready" | "needs_more_info"; reason: string | null }
  | { ok: false; error: string }
> {
  const parsed = parseCompanySummaryResponse(rawJsonText);
  if (!parsed.ok) return parsed;

  const { status, summary, reason } = parsed.data;
  const updateRes = await db.query(
    `UPDATE companies
     SET summary = $3,
         summary_sources = $4::jsonb,
         summary_generated_at = CURRENT_TIMESTAMP,
         summary_status = $5,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND owner_id = $2`,
    [companyId, ownerId, summary, JSON.stringify(sources), status],
  );
  if ((updateRes.rowCount ?? 0) === 0) {
    return { ok: false, error: "Company not found." };
  }
  return { ok: true, status, reason };
}
