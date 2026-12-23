import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  computePostingEvidenceFingerprint,
  parseCvExtractResponse,
  parsePostingAssessmentResponse,
} from "../src/assessment-schemas.ts";
import { closePool, getPool } from "../src/db.ts";
import {
  applyCvExtractAiResponse,
  applyPostingAssessmentAiResponse,
  handleProfileOrPreferenceEvidenceChange,
  recalculatePostingAssessment,
} from "../src/posting-assessments.ts";

describe("posting-assessments schemas and persistence", () => {
  const pool = getPool();
  let ownerId: number;
  let postingId: number;
  let salaryPrefId: number;

  before(async () => {
    const accRes = await pool.query<{ id: number }>(
      "INSERT INTO accounts DEFAULT VALUES RETURNING id",
    );
    ownerId = accRes.rows[0].id;
    await pool.query(
      "INSERT INTO profiles (account_id, display_name) VALUES ($1, 'Aino Test')",
      [ownerId],
    );
    await pool.query(
      "INSERT INTO matching_settings (account_id, skills_minimum, interests_minimum, practical_fit_minimum) VALUES ($1, 0.7, 0.7, 0.7)",
      [ownerId],
    );
    await pool.query(
      `INSERT INTO skills (account_id, name, category, source, confirmed, confirmed_at)
       VALUES ($1, 'TypeScript', 'technical', 'manual', true, CURRENT_TIMESTAMP)`,
      [ownerId],
    );
    const prefRes = await pool.query<{ id: number }>(
      `INSERT INTO preferences (
         account_id, pool, label, criterion_key, status, preference_value,
         value_type, target_value, zero_score_value, numeric_unit
       )
       VALUES ($1, 'core_practical', 'Salary', 'salary', 'decided', 1.0, 'numeric_range', 5000, 3000, 'EUR/month')
       RETURNING id`,
      [ownerId],
    );
    salaryPrefId = prefRes.rows[0].id;

    const postingRes = await pool.query<{ id: number }>(
      `INSERT INTO job_postings (owner_id, original_text)
       VALUES ($1, 'Fictional TypeScript backend developer role. Salary 4400 EUR/month. Lunch voucher included.')
       RETURNING id`,
      [ownerId],
    );
    postingId = postingRes.rows[0].id;
  });

  after(async () => {
    await closePool();
  });

  it("parses valid and rejects malformed AI JSON responses", () => {
    const bad = parsePostingAssessmentResponse("not-json");
    assert.equal(bad.ok, false);

    const good = parsePostingAssessmentResponse(
      JSON.stringify({
        postingIsComplete: true,
        summary: "Backend TypeScript role.",
        companyName: "Northwind Example Oy",
        positionTitle: "Backend Developer",
        location: "Helsinki",
        workArrangement: "hybrid",
        salaryRange: "4400 EUR/month",
        contractType: "permanent",
        publicationDate: "2026-12-01",
        applicationDeadlineDate: "2027-01-15",
        hintsAtUnstatedBenefits: false,
        benefits: [{ name: "Lunch voucher", condition: "Full-time staff" }],
        unseenPostedBenefits: ["Lunch voucher"],
        skills: [
          { name: "TypeScript", importance: "essential", match: "full", postingEvidence: "TypeScript required." },
          { name: "GraphQL", importance: "bonus", match: "gap", postingEvidence: "GraphQL is a plus." },
        ],
        preferenceRatings: [
          {
            preferenceId: salaryPrefId,
            pool: "core_practical",
            label: "Salary",
            criterionKey: "salary",
            numericValue: 4400,
            numericUnit: "EUR/month",
            postingEvidence: "Salary 4400 EUR/month.",
          },
        ],
      }),
    );
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(good.data.applicationDeadlineDate, "2027-01-15");
      assert.equal(good.data.skills.length, 2);
    }

    const cvBad = parseCvExtractResponse("{}");
    assert.equal(cvBad.ok, false);

    const fenced = parsePostingAssessmentResponse(
      '```json\n{"postingIsComplete":false,"incompletenessReason":"Description stops mid-sentence.","benefits":[],"skills":[],"preferenceRatings":[]}\n```',
    );
    assert.equal(fenced.ok, true);
    if (fenced.ok) {
      assert.equal(fenced.data.incompletenessReason, "Description stops mid-sentence.");
    }
  });

  it("computes identical evidence fingerprint across settings-only changes", () => {
    const base = {
      originalText: "Role text",
      isCompleteOverride: false,
      confirmedSkills: [{ id: 1, name: "TypeScript", category: "technical", proficiency: "Proficient" }],
      confirmedFacts: [],
      preferences: [
        { id: 1, pool: "core_practical", label: "Salary", criterionKey: "salary", valueType: "numeric_range", status: "decided" },
      ],
    };
    const fp1 = computePostingEvidenceFingerprint(base);
    const fp2 = computePostingEvidenceFingerprint(base);
    assert.equal(fp1.length, 32);
    assert.equal(fp1.equals(fp2), true);

    const fpChanged = computePostingEvidenceFingerprint({
      ...base,
      confirmedSkills: [...base.confirmedSkills, { id: 2, name: "SQL", category: "technical", proficiency: null }],
    });
    assert.equal(fp1.equals(fpChanged), false);
  });

  it("persists AI posting assessment and recalculates locally on weight/minimum/detail changes", async () => {
    const payload = JSON.stringify({
      postingIsComplete: true,
      summary: "Backend TypeScript role.",
      companyName: "Northwind Example Oy",
      positionTitle: "Backend Developer",
      location: "Helsinki",
      workArrangement: "hybrid",
      salaryRange: "4400 EUR/month",
      contractType: "permanent",
      publicationDate: "2026-12-01",
      applicationDeadlineDate: "2027-01-15",
      hintsAtUnstatedBenefits: false,
      benefits: [{ name: "Lunch voucher", condition: null }],
      unseenPostedBenefits: ["Lunch voucher"],
      skills: [
        { name: "TypeScript", importance: "essential", match: "full" },
        { name: "GraphQL", importance: "bonus", match: "gap" },
      ],
      preferenceRatings: [
        {
          preferenceId: salaryPrefId,
          pool: "core_practical",
          label: "Salary",
          criterionKey: "salary",
          numericValue: 4400,
          numericUnit: "EUR/month",
        },
      ],
    });

    const applied = await applyPostingAssessmentAiResponse(pool, ownerId, postingId, null, payload);
    assert.deepEqual(applied, { ok: true, skippedFrozen: false, outcome: "needs_review" });

    // Skills score = 2/3 = 0.6667 (< 0.7), practical = (4400-3000)/2000 = 0.7 (>= 0.7) -> needs_review
    // Raise essential skill weight from 2 to 3 -> 3/4 = 0.75 (>= 0.7) -> match!
    await pool.query(
      "UPDATE matching_settings SET essential_skill_weight = 3.0 WHERE account_id = $1",
      [ownerId],
    );
    const recalculated = await recalculatePostingAssessment(pool, ownerId, postingId);
    assert.ok(recalculated);
    assert.equal(recalculated.skills.value, 0.75);
    assert.equal(recalculated.practicalFit.value, 0.7);
    assert.equal(recalculated.outcome, "match");

    // Confirming salary_value locally overrides numeric evidence without AI call.
    await pool.query(
      `UPDATE job_postings SET user_confirmed_details = '{"salary_value": 5000}'::jsonb WHERE id = $1`,
      [postingId],
    );
    const recalcSalary = await recalculatePostingAssessment(pool, ownerId, postingId);
    assert.ok(recalcSalary);
    assert.equal(recalcSalary.practicalFit.value, 1);
  });

  it("marks stale when auto_reassess is OFF and coalesces 15s debounced job when ON", async () => {
    await pool.query(
      "INSERT INTO account_ai_settings (account_id, auto_reassess_on_profile_change) VALUES ($1, false) ON CONFLICT (account_id) DO UPDATE SET auto_reassess_on_profile_change = false",
      [ownerId],
    );
    const offRes = await handleProfileOrPreferenceEvidenceChange(pool, ownerId);
    assert.equal(offRes.autoReassessEnabled, false);
    assert.equal(offRes.staleCount, 1);
    assert.equal(offRes.queuedJobIds.length, 0);

    await pool.query(
      "UPDATE account_ai_settings SET auto_reassess_on_profile_change = true WHERE account_id = $1",
      [ownerId],
    );
    const on1 = await handleProfileOrPreferenceEvidenceChange(pool, ownerId);
    const on2 = await handleProfileOrPreferenceEvidenceChange(pool, ownerId);
    assert.equal(on1.queuedJobIds.length, 1);
    assert.deepEqual(on2.queuedJobIds, on1.queuedJobIds);
    // Job should be debounced in the future (~15s).
    const jobRes = await pool.query<{ is_future: boolean }>(
      "SELECT (run_after > CURRENT_TIMESTAMP + INTERVAL '5 seconds') AS is_future FROM background_jobs WHERE id = $1",
      [on1.queuedJobIds[0]],
    );
    assert.equal(jobRes.rows[0].is_future, true);
  });

  it("freezes applied postings against recalculation and in-flight AI overwrites", async () => {
    await pool.query(
      "UPDATE job_postings SET applied_at = CURRENT_TIMESTAMP WHERE id = $1",
      [postingId],
    );
    const recalc = await recalculatePostingAssessment(pool, ownerId, postingId);
    assert.equal(recalc, null);

    const overwrite = await applyPostingAssessmentAiResponse(
      pool,
      ownerId,
      postingId,
      null,
      JSON.stringify({
        postingIsComplete: false,
        benefits: [],
        skills: [],
        preferenceRatings: [],
      }),
    );
    assert.deepEqual(overwrite, { ok: true, skippedFrozen: true });
  });

  it("persists cv_extract rows as unconfirmed with extraction_note, casefold dedup, and skill links", async () => {
    const cvJson = JSON.stringify({
      skills: [
        { name: "typescript", category: "technical", extractionNote: "Matches existing skill case-insensitively." },
        { name: "PostgreSQL", category: "technical", proficiency: "4/5", extractionNote: "Shown as a visual bar; verify level." },
      ],
      facts: [
        {
          category: "experience",
          title: "Backend Intern",
          organization: "Test Oy",
          summary: "Built REST APIs with TypeScript and PostgreSQL.",
          startMonth: "2024-05",
          endMonth: "2024-08",
          skillNames: ["TypeScript", "PostgreSQL", "Docker"],
          extractionNote: "Month boundaries inferred from two-column layout.",
        },
      ],
    });
    const res = await applyCvExtractAiResponse(pool, ownerId, cvJson);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.skillsReused, 1); // typescript matched existing TypeScript
      assert.equal(res.skillsCreated, 2); // PostgreSQL + Docker
      assert.equal(res.factsCreated, 1);
      assert.equal(res.linksCreated, 3);
    }

    const factRow = await pool.query<{ source: string; confirmed: boolean; extraction_note: string | null }>(
      "SELECT source, confirmed, extraction_note FROM career_facts WHERE account_id = $1 AND title = 'Backend Intern'",
      [ownerId],
    );
    assert.equal(factRow.rows[0].source, "cv_extract");
    assert.equal(factRow.rows[0].confirmed, false);
    assert.match(factRow.rows[0].extraction_note ?? "", /two-column layout/i);

    const skillRow = await pool.query<{ confirmed: boolean; extraction_note: string | null }>(
      "SELECT confirmed, extraction_note FROM skills WHERE account_id = $1 AND name = 'PostgreSQL'",
      [ownerId],
    );
    assert.equal(skillRow.rows[0].confirmed, false);
    assert.match(skillRow.rows[0].extraction_note ?? "", /visual bar/i);
  });
});
