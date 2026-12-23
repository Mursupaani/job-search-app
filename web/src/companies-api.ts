import type { BackgroundJobView, CompanyCloseMatch } from "./postings.ts";

export interface CompanySummarySource {
  type: "posting" | "user_notes";
  postingId?: number;
  label: string;
}

export interface CompanyJobSummary extends BackgroundJobView {}

export interface CompanyRecord {
  id: number;
  name: string;
  summary: string | null;
  summarySources: CompanySummarySource[];
  summaryGeneratedAt: string | null;
  summaryStatus: "none" | "ready" | "needs_more_info";
  extraNotes: string | null;
  createdAt: string;
  updatedAt: string;
  postingsCount: number;
  applicationsCount: number;
  activeSummaryJob?: CompanyJobSummary | null;
}

export interface CompanyPostingSummary {
  id: number;
  positionTitle: string | null;
  companyName: string | null;
  sourceUrl: string | null;
  appliedAt: string | null;
  passedAt: string | null;
  createdAt: string;
  outcome: string | null;
}

export interface CompanyApplicationSummary {
  id: number;
  postingId: number;
  companyName: string;
  positionTitle: string;
  appliedAt: string;
  hasSubmittedCv: boolean;
  hasSubmittedCoverLetter: boolean;
  cvDeletedAt: string | null;
  coverLetterDeletedAt: string | null;
  replies: Array<{ id: number; receivedAt: string; content: string; createdAt: string }>;
}

export interface CompanyDetail {
  company: CompanyRecord;
  postings: CompanyPostingSummary[];
  applications: CompanyApplicationSummary[];
  closeMatches: CompanyCloseMatch[];
  activeSummaryJob: CompanyJobSummary | null;
}

export async function fetchCompanies(): Promise<
  { status: "ok"; companies: CompanyRecord[] } | { status: "unauthenticated" } | { status: "error"; message: string }
> {
  const res = await fetch("/api/companies", { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { companies?: CompanyRecord[]; error?: string };
  if (!res.ok) return { status: "error", message: body.error ?? "Could not load companies." };
  return { status: "ok", companies: body.companies ?? [] };
}

export async function fetchCompanyDetail(
  companyId: number,
): Promise<{ status: "ok"; detail: CompanyDetail } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/companies/${companyId}`, { credentials: "same-origin" });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as CompanyDetail & { error?: string };
  if (!res.ok || !body.company) return { status: "error", message: body.error ?? "Could not load company." };
  return { status: "ok", detail: body };
}

export async function createCompany(payload: {
  name: string;
  extraNotes?: string | null;
}): Promise<
  | { status: "ok"; company: CompanyRecord; created: boolean; closeMatches: CompanyCloseMatch[] }
  | { status: "unauthenticated" }
  | { status: "error"; message: string }
> {
  const res = await fetch("/api/companies", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as {
    company?: CompanyRecord;
    created?: boolean;
    closeMatches?: CompanyCloseMatch[];
    error?: string;
  };
  if (!res.ok || !body.company) return { status: "error", message: body.error ?? "Could not save company." };
  return {
    status: "ok",
    company: body.company,
    created: Boolean(body.created),
    closeMatches: body.closeMatches ?? [],
  };
}

export async function updateCompany(
  companyId: number,
  payload: { name?: string; extraNotes?: string | null },
): Promise<{ status: "ok"; detail: CompanyDetail } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/companies/${companyId}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as CompanyDetail & { error?: string };
  if (!res.ok || !body.company) return { status: "error", message: body.error ?? "Could not update company." };
  return { status: "ok", detail: body };
}

export async function mergeCompanies(
  sourceCompanyId: number,
  targetCompanyId: number,
): Promise<{ status: "ok"; detail: CompanyDetail } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/companies/${sourceCompanyId}/merge`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetCompanyId }),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as CompanyDetail & { error?: string };
  if (!res.ok || !body.company) return { status: "error", message: body.error ?? "Could not merge companies." };
  return { status: "ok", detail: body };
}

export async function generateCompanySummary(
  companyId: number,
  extraNotes?: string | null,
): Promise<{ status: "ok"; job: CompanyJobSummary } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/companies/${companyId}/generate-summary`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(extraNotes !== undefined ? { extraNotes } : {}),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  const body = (await res.json().catch(() => ({}))) as { job?: CompanyJobSummary; error?: string };
  if (!res.ok || !body.job) return { status: "error", message: body.error ?? "Could not queue company summary." };
  return { status: "ok", job: body.job };
}

export async function suggestCompanies(name: string): Promise<
  { status: "ok"; exactMatch: { id: number; name: string } | null; closeMatches: CompanyCloseMatch[] }
  | { status: "unauthenticated" }
  | { status: "error" }
> {
  const res = await fetch(`/api/companies/suggest?name=${encodeURIComponent(name)}`, {
    credentials: "same-origin",
  });
  if (res.status === 401) return { status: "unauthenticated" };
  if (!res.ok) return { status: "error" };
  const body = (await res.json()) as {
    exactMatch: { id: number; name: string } | null;
    closeMatches: CompanyCloseMatch[];
  };
  return { status: "ok", ...body };
}

export async function relinkPostingCompany(
  postingId: number,
  companyId: number | null,
): Promise<{ status: "ok" } | { status: "unauthenticated" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/postings/${postingId}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companyId }),
  });
  if (res.status === 401) return { status: "unauthenticated" };
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { status: "error", message: body.error ?? "Could not update company link." };
  }
  return { status: "ok" };
}
