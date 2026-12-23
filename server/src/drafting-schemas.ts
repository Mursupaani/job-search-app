import type { DocumentLanguage } from "./typst-templates.ts";

export const WRITING_STYLES = [
  "formal",
  "relaxed",
  "playful",
  "direct_and_concise",
  "warm_and_personable",
  "confident_and_results_focused",
] as const;

export type WritingStyle = (typeof WRITING_STYLES)[number];

export const WRITING_STYLE_LABELS: Readonly<Record<WritingStyle, string>> = Object.freeze({
  formal: "Formal",
  relaxed: "Relaxed",
  playful: "Playful",
  direct_and_concise: "Direct and concise",
  warm_and_personable: "Warm and personable",
  confident_and_results_focused: "Confident and results-focused",
});

export function isWritingStyle(value: unknown): value is WritingStyle {
  return typeof value === "string" && (WRITING_STYLES as readonly string[]).includes(value);
}

export function isDocumentLanguage(value: unknown): value is DocumentLanguage {
  return value === "en" || value === "fi";
}

const FINNISH_MARKERS = new Set([
  "ja", "on", "ei", "tai", "mutta", "sekä", "että", "joka", "jotka", "kanssa",
  "meillä", "meille", "sinulla", "sinusta", "haemme", "etsimme", "tehtävä",
  "tehtävässä", "osaaminen", "kokemus", "työ", "tarjoamme", "hakemus",
  "palkka", "edut", "työpaikka", "kieli", "suomi", "suomea", "englanti",
  "voit", "ole", "myös", "hyvä", "vahva", "kehittäjä", "tiimi", "tiimissä",
  "asiakas", "projektit", "koulutus", "vaatimukset", "arvostamme",
]);

const ENGLISH_MARKERS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "you", "your", "our",
  "are", "will", "have", "has", "role", "position", "team", "experience",
  "skills", "required", "requirements", "responsibilities", "looking", "seeking",
  "apply", "application", "salary", "benefits", "company", "work", "working",
  "strong", "good", "knowledge", "engineering", "developer", "build", "design",
  "languages", "english", "finnish", "about", "what", "who", "we",
]);

/**
 * Detects posting language from explicit application-language cues first, then
 * lexical marker ratios between Finnish and English. Returns `'ambiguous'` when
 * the posting is roughly evenly split so the caller can ask the user to choose.
 */
export function detectPostingLanguage(text: string): DocumentLanguage | "ambiguous" {
  const lower = text.toLowerCase();

  // Explicit application language cues take priority.
  if (
    /\b(?:application(?:s)?|cv|cover letter|resume)\s+(?:in|must be in|should be in|in either)\s+finnish\b/.test(lower) &&
    !/\benglish\b/.test(lower.slice(Math.max(0, lower.indexOf("finnish") - 25), lower.indexOf("finnish") + 25))
  ) {
    return "fi";
  }
  if (
    /\b(?:application(?:s)?|cv|cover letter|resume)\s+(?:in|must be in|should be in)\s+english\b/.test(lower) &&
    !/\bfinnish\b/.test(lower.slice(Math.max(0, lower.indexOf("english") - 25), lower.indexOf("english") + 25))
  ) {
    return "en";
  }
  if (/\b(?:hakemus|ansioluettelo|cv)\s+suomeksi\b/.test(lower)) {
    return "fi";
  }
  if (/\b(?:hakemus|ansioluettelo|cv)\s+englanniksi\b/.test(lower)) {
    return "en";
  }

  const tokens = lower.match(/[a-zäöå]+/g) ?? [];
  let fiCount = 0;
  let enCount = 0;
  for (const token of tokens) {
    if (FINNISH_MARKERS.has(token)) fiCount += 1;
    if (ENGLISH_MARKERS.has(token)) enCount += 1;
  }

  const total = fiCount + enCount;
  if (total === 0) {
    return "ambiguous";
  }
  const fiRatio = fiCount / total;
  if (fiRatio >= 0.62) {
    return "fi";
  }
  if (fiRatio <= 0.38) {
    return "en";
  }
  return "ambiguous";
}

function styleGuidance(style: WritingStyle): string {
  switch (style) {
    case "formal":
      return "Use a polished, respectful, and formal professional tone.";
    case "relaxed":
      return "Use a calm, approachable, natural conversational tone without slang.";
    case "playful":
      return "Use a lightly energetic, personable tone while staying credible and clear.";
    case "direct_and_concise":
      return "Use short, concrete, high-signal sentences with zero filler.";
    case "warm_and_personable":
      return "Use a warm, human, empathetic tone that highlights genuine enthusiasm.";
    case "confident_and_results_focused":
      return "Use an assertive, outcome-oriented tone emphasizing concrete impact.";
  }
}

export const CV_DRAFT_SYSTEM_INSTRUCTION =
  "You tailor structured CVs strictly from the user's approved career profile facts and the target job posting. Never invent employers, titles, dates, degrees, certifications, metrics, or skills that are not present in the provided facts. Keep official names, spelling, and capitalization of tools, frameworks, libraries, and products verbatim. Write all surrounding prose in the requested language.";

export const COVER_LETTER_DRAFT_SYSTEM_INSTRUCTION =
  "You write tailored cover letters strictly from the user's approved career profile facts and the target job posting. You may expand on relevant approved examples omitted from the CV. Never invent qualifications, dates, metrics, or contact details (leave sender identity out of the body). Keep official names, spelling, and capitalization of tools, frameworks, libraries, and products verbatim. Write all surrounding prose in the requested language.";

export const CONSISTENCY_CHECK_SYSTEM_INSTRUCTION =
  "You compare CV and/or cover-letter draft wording against the user's approved career profile facts (and against each other when both drafts are provided). Report factual conflicts or unsupported claims regarding dates, titles, qualifications, skills, or responsibilities. Return an empty findings array when everything is consistent.";

export const CV_DRAFT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "experience", "skills", "education", "languages", "changeSummary"],
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    experience: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "bullets"],
        properties: {
          title: { type: "string" },
          organization: { type: "string" },
          period: { type: "string" },
          location: { type: "string" },
          bullets: { type: "array", items: { type: "string" } },
        },
      },
    },
    skills: { type: "array", items: { type: "string" } },
    education: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["degree"],
        properties: {
          degree: { type: "string" },
          institution: { type: "string" },
          period: { type: "string" },
          details: { type: "string" },
        },
      },
    },
    languages: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["language"],
        properties: {
          language: { type: "string" },
          proficiency: { type: "string" },
        },
      },
    },
    changeSummary: { type: "string" },
  },
};

export const COVER_LETTER_DRAFT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "paragraphs", "changeSummary"],
  properties: {
    subject: { type: "string" },
    recipientLines: { type: "array", items: { type: "string" } },
    paragraphs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "items"],
        properties: {
          type: { type: "string", enum: ["paragraph", "bullet_list", "numbered_list"] },
          text: { type: "string" },
          items: { type: "array", items: { type: "string" } },
        },
      },
    },
    changeSummary: { type: "string" },
  },
};

export const CONSISTENCY_CHECK_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["findings"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "category", "summary", "cvExcerpt", "coverLetterExcerpt", "profileEvidence"],
        properties: {
          severity: { type: "string", enum: ["conflict", "warning"] },
          category: { type: "string", enum: ["dates", "titles", "qualifications", "skills", "responsibilities", "other"] },
          summary: { type: "string" },
          cvExcerpt: { type: "string" },
          coverLetterExcerpt: { type: "string" },
          profileEvidence: { type: "string" },
        },
      },
    },
  },
};

export function buildCvDraftPrompt(params: {
  language: DocumentLanguage;
  writingStyle: WritingStyle;
  redactedPostingText: string;
  redactedProfileText: string;
  redactedStartingCvJson?: string | null;
}): string {
  const langLabel = params.language === "fi" ? "Finnish (fi)" : "English (en)";
  const parts = [
    `Target language: ${langLabel}`,
    `Writing style: ${WRITING_STYLE_LABELS[params.writingStyle]} — ${styleGuidance(params.writingStyle)}`,
    `Task: Produce a tailored CV JSON strictly supported by the approved career profile facts below. Include a brief changeSummary explaining what was emphasized or adjusted for this role.`,
    `Do NOT include personal contact details (email, phone, street address, links, photo). Do NOT invent facts.`,
    "",
    "=== APPROVED CAREER PROFILE FACTS (REDACTED) ===",
    params.redactedProfileText,
    "",
    "=== JOB POSTING (REDACTED) ===",
    params.redactedPostingText,
  ];
  if (params.redactedStartingCvJson) {
    parts.push(
      "",
      "=== STARTING CV VERSION (TAILOR FROM THIS; REPLACE OLD-ROLE WORDING) ===",
      params.redactedStartingCvJson,
    );
  }
  return parts.join("\n");
}

export function buildCoverLetterDraftPrompt(params: {
  language: DocumentLanguage;
  writingStyle: WritingStyle;
  redactedPostingText: string;
  redactedProfileText: string;
  redactedCvWording?: string | null;
  redactedStartingLetterJson?: string | null;
}): string {
  const langLabel = params.language === "fi" ? "Finnish (fi)" : "English (en)";
  const parts = [
    `Target language: ${langLabel}`,
    `Writing style: ${WRITING_STYLE_LABELS[params.writingStyle]} — ${styleGuidance(params.writingStyle)}`,
    `Task: Write a tailored cover letter as structured paragraphs/lists strictly supported by the approved career profile facts below. Include a brief changeSummary.`,
    `Do NOT invent facts or include placeholder contact info (name, email, phone, address). Replace any previous recipient/company wording if adapting a starting letter.`,
    "",
    "=== APPROVED CAREER PROFILE FACTS (REDACTED) ===",
    params.redactedProfileText,
    "",
    "=== JOB POSTING (REDACTED) ===",
    params.redactedPostingText,
  ];
  if (params.redactedCvWording) {
    parts.push(
      "",
      "=== TAILORED CV DRAFT WORDING (STAY CONSISTENT; MAY EXPAND ON OTHER APPROVED EXAMPLES) ===",
      params.redactedCvWording,
    );
  }
  if (params.redactedStartingLetterJson) {
    parts.push(
      "",
      "=== STARTING COVER LETTER (ADAPT AND REPLACE OLD-ROLE WORDING) ===",
      params.redactedStartingLetterJson,
    );
  }
  return parts.join("\n");
}

export function buildConsistencyCheckPrompt(params: {
  redactedProfileText: string;
  redactedCvWording?: string | null;
  redactedCoverLetterWording?: string | null;
}): string {
  const parts = [
    "Task: Cross-check the provided draft(s) against the approved career profile facts and against each other (when both exist). Focus on claims about dates, titles, qualifications, skills, and responsibilities. Leave findings empty if everything is consistent.",
    "",
    "=== APPROVED CAREER PROFILE FACTS (REDACTED) ===",
    params.redactedProfileText,
  ];
  if (params.redactedCvWording) {
    parts.push("", "=== CV DRAFT ===", params.redactedCvWording);
  }
  if (params.redactedCoverLetterWording) {
    parts.push("", "=== COVER LETTER DRAFT ===", params.redactedCoverLetterWording);
  }
  return parts.join("\n");
}
