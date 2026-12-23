import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPostingFromHtml, importPostingFromUrl } from "../src/posting-url-import.ts";
import { createFictionalAccount } from "./fictional-account.ts";

const appOrigin = "https://127.0.0.1:3000";

test("extractPostingFromHtml extracts Schema.org JobPosting JSON-LD with @graph, HTML description, and metadata", () => {
  const html = `<!doctype html>
  <html lang="en">
    <head>
      <title>Ignored Site Title</title>
      <script type="application/ld+json; charset=utf-8">
        {
          "@context": "https://schema.org",
          "@graph": [
            { "@type": "Organization", "name": "Job Board" },
            {
              "@type": ["JobPosting", "Thing"],
              "title": "Senior Backend Engineer",
              "hiringOrganization": { "@type": "Organization", "name": "Northwind Example Oy" },
              "description": "<p>Build reliable APIs &amp; backend services for our fictional hiring platform serving teams across Europe.</p><ul><li>TypeScript and Node.js</li><li>PostgreSQL schema design</li><li>Automated security testing</li></ul><p>Hybrid work in Helsinki with flexible hours and strong engineering ownership.</p>",
              "jobLocation": {
                "@type": "Place",
                "address": { "addressLocality": "Helsinki", "addressCountry": "FI" }
              },
              "employmentType": ["FULL_TIME"],
              "datePosted": "2026-12-01",
              "validThrough": "2026-12-31",
              "baseSalary": {
                "@type": "MonetaryAmount",
                "currency": "EUR",
                "value": { "minValue": 5500, "maxValue": 6500, "unitText": "MONTH" }
              }
            }
          ]
        }
      </script>
    </head>
    <body><main><p>Ignored body text</p></main></body>
  </html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/backend");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "json_ld");
  assert.equal(result.sourceUrl, "https://careers.example.test/roles/backend");
  assert.equal(result.positionTitle, "Senior Backend Engineer");
  assert.equal(result.companyName, "Northwind Example Oy");
  assert.match(result.originalText, /Build reliable APIs & backend services/);
  assert.match(result.originalText, /- TypeScript and Node\.js/);
  assert.match(result.originalText, /- PostgreSQL schema design/);
  assert.match(result.originalText, /Location: Helsinki, FI/);
  assert.match(result.originalText, /Employment type: FULL_TIME/);
  assert.match(result.originalText, /Date posted: 2026-12-01/);
  assert.match(result.originalText, /Valid through: 2026-12-31/);
  assert.match(result.originalText, /Base salary: 5500–6500 EUR \/ MONTH/);
  assert.equal(result.partialWarning, null);
});

test("extractPostingFromHtml handles root JSON-LD array, malformed JSON-LD, and https://schema.org/JobPosting type", () => {
  const html = `<!doctype html>
  <html><head>
    <script type="application/ld+json">{ not valid json }</script>
    <script type="application/ld+json">
      [
        {
          "@type": "https://schema.org/JobPosting",
          "title": "  Data\\nEngineer  ",
          "hiringOrganization": "Fictional Data Oy",
          "description": "<p>Join our fictional analytics team to build clean, well-tested pipelines using SQL, Python, and cloud-native tooling.</p>",
          "jobLocationType": "TELECOMMUTE"
        }
      ]
    </script>
  </head><body></body></html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/data");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "json_ld");
  assert.equal(result.positionTitle, "Data Engineer");
  assert.equal(result.companyName, "Fictional Data Oy");
  assert.match(result.originalText, /Location: TELECOMMUTE/);
  assert.ok(result.partialWarning !== null);
});

test("extractPostingFromHtml falls back to readable HTML container and strips chrome", () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Job Board Site</title>
      <style>.hidden { display: none; }</style>
    </head>
    <body>
      <header><nav>Home Jobs Login</nav></header>
      <main>
        <h1>Platform Developer</h1>
        <script>window.__SECRET__ = "ignore me";</script>
        <p>We are looking for a Platform Developer to maintain our fictional cloud infrastructure, CI pipelines, and observability tooling.</p>
        <ul>
          <li>Docker and Linux fundamentals</li>
          <li>Automated deployment workflows</li>
          <li>Clear technical documentation</li>
        </ul>
        <p>You will collaborate closely with product engineers to keep deployments fast, reliable, and easy to inspect across environments.</p>
      </main>
      <aside>Related jobs you might like</aside>
      <footer>Copyright 2026 Fictional Board</footer>
    </body>
  </html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/platform");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "html_fallback");
  assert.equal(result.positionTitle, "Platform Developer");
  assert.equal(result.companyName, null);
  assert.match(result.originalText, /Docker and Linux fundamentals/);
  assert.doesNotMatch(result.originalText, /Home Jobs Login/);
  assert.doesNotMatch(result.originalText, /ignore me/);
  assert.doesNotMatch(result.originalText, /Related jobs you might like/);
  assert.doesNotMatch(result.originalText, /Copyright 2026/);
  assert.equal(result.partialWarning, null);
});

test("extractPostingFromHtml preserves JSON-LD title and company when falling back for description", () => {
  const html = `<!doctype html>
  <html>
    <head>
      <script type="application/ld+json">
        {
          "@type": "JobPosting",
          "title": "Security Analyst",
          "hiringOrganization": { "name": "Example Shield Oy" },
          "datePosted": "2026-12-10"
        }
      </script>
    </head>
    <body>
      <article>
        <p>Help our fictional security team triage alerts, strengthen application defenses, and review infrastructure configurations across web services.</p>
        <p>This is a full-time role with flexible remote options within Finland and collaborative code review practices.</p>
      </article>
    </body>
  </html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/security");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "html_fallback");
  assert.equal(result.positionTitle, "Security Analyst");
  assert.equal(result.companyName, "Example Shield Oy");
  assert.match(result.originalText, /Date posted: 2026-12-10/);
});

test("extractPostingFromHtml rejects bot challenges, login walls, and empty JS shells", () => {
  const challenge = extractPostingFromHtml(
    "<html><body><div class='cf-browser-verification'>Just a moment... Checking your browser before accessing the site.</div></body></html>",
    "https://careers.example.test/roles/1",
  );
  assert.equal(challenge.ok, false);
  if (!challenge.ok) {
    assert.equal(challenge.code, "bot_challenge");
    assert.ok(challenge.fallbackHint.length > 0);
  }

  const loginWall = extractPostingFromHtml(
    "<html><body><main><p>Please sign in to view this job posting and continue your application.</p><form><input type='password' /></form></main></body></html>",
    "https://careers.example.test/roles/2",
  );
  assert.equal(loginWall.ok, false);
  if (!loginWall.ok) {
    assert.equal(loginWall.code, "login_wall");
    assert.ok(loginWall.fallbackHint.length > 0);
  }

  const jsShell = extractPostingFromHtml(
    "<html><body><div id='root'></div><noscript>Please enable JavaScript to run this app.</noscript></body></html>",
    "https://careers.example.test/roles/3",
  );
  assert.equal(jsShell.ok, false);
  if (!jsShell.ok) {
    assert.equal(jsShell.code, "empty_content");
    assert.ok(jsShell.fallbackHint.length > 0);
  }
});

test("extractPostingFromHtml truncates overly long descriptions with partialWarning", () => {
  const longText = "Long job posting paragraph content. ".repeat(2000);
  const html = `<html><body><main><p>${longText}</p></main></body></html>`;
  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/long");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.originalText.length, 50_000);
  assert.match(result.partialWarning ?? "", /truncated/i);
});

test("extractPostingFromHtml includes supplementary JSON-LD sections, omits duplicate text and unavailable salary", () => {
  const html = `<!doctype html>
  <html><head>
    <script type="application/ld+json">
      {
        "@type": "JobPosting",
        "title": "Junior Fullstack Developer",
        "hiringOrganization": { "name": "Example Consulting Oy" },
        "description": "<p>Start your career building real software with our fictional engineering team in Helsinki.</p><p>You will work across frontend and backend services and collaborate with product designers.</p>",
        "qualifications": "<p><b>What you bring</b></p><ul><li>2+ years of work experience in fullstack development</li><li>Working skills in React.js or a similar frontend framework</li></ul>",
        "responsibilities": "Custom Software Engineering Team Lead/Consultant",
        "skills": ["Software Engineering", "React.js"],
        "experienceRequirements": { "@type": "OccupationalExperienceRequirements", "monthsOfExperience": "60-120" },
        "educationRequirements": { "@type": "EducationalOccupationalCredential", "credentialCategory": "bachelor degree" },
        "jobBenefits": "<p>Flexible hybrid work and comprehensive health coverage.</p>",
        "baseSalary": {
          "@type": "MonetaryAmount",
          "currency": "unavailable",
          "value": { "@type": "QuantitativeValue", "value": "unavailable", "unitText": "unavailable" }
        }
      }
    </script>
  </head><body></body></html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/fullstack");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "json_ld");
  assert.match(result.originalText, /Qualifications:\nWhat you bring/);
  assert.match(result.originalText, /- 2\+ years of work experience in fullstack development/);
  assert.match(result.originalText, /- Working skills in React\.js or a similar frontend framework/);
  assert.match(result.originalText, /Responsibilities:\nCustom Software Engineering Team Lead\/Consultant/);
  assert.match(result.originalText, /Skills: Software Engineering, React\.js/);
  assert.match(result.originalText, /Experience requirements: 60-120 months/);
  assert.match(result.originalText, /Education requirements: bachelor degree/);
  assert.match(result.originalText, /Benefits:\nFlexible hybrid work and comprehensive health coverage\./);
  assert.doesNotMatch(result.originalText, /Base salary:/i);
  assert.doesNotMatch(result.originalText, /unavailable/i);
});

test("extractPostingFromHtml merges non-duplicate HTML body sections into JSON-LD output and ignores JSON null metadata", () => {
  const html = `<!doctype html>
  <html><head>
    <script type="application/ld+json">
      {
        "@type": "JobPosting",
        "title": "Senior Backend Engineer",
        "hiringOrganization": { "name": "Northwind Example Oy" },
        "description": "<p>Build reliable backend APIs for our fictional hiring platform serving teams across Europe.</p><p>Collaborate with product designers and QA engineers on accessible features.</p>",
        "experienceRequirements": { "@type": "OccupationalExperienceRequirements", "monthsOfExperience": null },
        "baseSalary": {
          "@type": "MonetaryAmount",
          "currency": "EUR",
          "value": { "@type": "QuantitativeValue", "minValue": null, "maxValue": null, "value": null, "unitText": "MONTH" }
        }
      }
    </script>
  </head><body>
    <main>
      <p>Build reliable backend APIs for our fictional hiring platform serving teams across Europe.</p>
      <button>Apply</button>
      <div class="accordion-panel" aria-hidden="true">
        <h2>Additional Information</h2>
        <p>All employment decisions are made without regard to protected characteristics under applicable local law.</p>
      </div>
      <div class="accordion-panel" aria-hidden="true">
        <h2>About the Company</h2>
        <p>Northwind Example Oy builds fictional developer tools with a distributed engineering team focused on reliability and craft.</p>
      </div>
    </main>
  </body></html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/merge");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "json_ld");
  const dupMatches = result.originalText.match(/Build reliable backend APIs for our fictional hiring platform/g) ?? [];
  assert.equal(dupMatches.length, 1);
  assert.match(result.originalText, /Additional Information/);
  assert.match(result.originalText, /All employment decisions are made without regard/);
  assert.match(result.originalText, /About the Company/);
  assert.match(result.originalText, /Northwind Example Oy builds fictional developer tools/);
  assert.doesNotMatch(result.originalText, /\bnull\b/i);
  assert.doesNotMatch(result.originalText, /^Apply$/m);
});

test("extractPostingFromHtml does not duplicate JSON-LD supplementary text already in description", () => {
  const html = `<!doctype html>
  <html><head>
    <script type="application/ld+json">
      {
        "@type": "JobPosting",
        "title": "Backend Engineer",
        "description": "<p>Build reliable backend APIs for our fictional platform across Europe.</p><p>Required skills include TypeScript and PostgreSQL with automated testing.</p>",
        "qualifications": "<p>Required skills include TypeScript and PostgreSQL with automated testing.</p>"
      }
    </script>
  </head><body></body></html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/backend-dup");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const matches = result.originalText.match(/Required skills include TypeScript and PostgreSQL/g) ?? [];
  assert.equal(matches.length, 1);
});

test("extractPostingFromHtml HTML fallback preserves collapsed accordion panels marked aria-hidden", () => {
  const html = `<!doctype html>
  <html><body>
    <main>
      <h1>Software Developer</h1>
      <section>
        <p>Join our fictional product engineering team to build accessible web applications used every day.</p>
      </section>
      <div class="accordion-panel" aria-hidden="true">
        <h2>Qualifications</h2>
        <ul>
          <li>Experience with TypeScript, React, and relational databases</li>
          <li>Strong focus on clean testing and maintainable APIs</li>
        </ul>
      </div>
    </main>
  </body></html>`;

  const result = extractPostingFromHtml(html, "https://careers.example.test/roles/accordion");
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.method, "html_fallback");
  assert.match(result.originalText, /Experience with TypeScript, React, and relational databases/);
  assert.match(result.originalText, /Strong focus on clean testing and maintainable APIs/);
});

test("importPostingFromUrl returns fallbackHint on denylisted or invalid URLs", async () => {
  const result = await importPostingFromUrl("https://www.linkedin.com/jobs/view/123456");
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "unsupported_host");
    assert.ok(result.fallbackHint.length > 0);
  }
});

test("POST /api/postings/import-url enforces auth, CSRF, method, content-type, and SSRF validation without DB writes", async () => {
  const wrongMethod = await fetch(`${appOrigin}/api/postings/import-url`, {
    method: "GET",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "POST");

  const unauthenticated = await fetch(`${appOrigin}/api/postings/import-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: appOrigin },
    body: JSON.stringify({ url: "https://example.test/job" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(unauthenticated.status, 401);

  const account = createFictionalAccount("fictional-importer", "Fictional.Importer@Example.test");
  const { password } = await account;
  const signInResponse = await fetch(`${appOrigin}/auth/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: appOrigin },
    body: JSON.stringify({ identifier: "fictional-importer", password }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(signInResponse.status, 204);
  const setCookie = signInResponse.headers.get("set-cookie");
  assert.ok(setCookie);
  const cookie = setCookie.split(";", 1)[0];

  const badCookie = await fetch(`${appOrigin}/api/postings/import-url`, {
    method: "POST",
    headers: {
      Cookie: "job_search_session=invalid-token",
      "Content-Type": "application/json",
      Origin: appOrigin,
    },
    body: JSON.stringify({ url: "https://example.test/job" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(badCookie.status, 401);

  const crossOrigin = await fetch(`${appOrigin}/api/postings/import-url`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
      Origin: "https://evil.example.test",
    },
    body: JSON.stringify({ url: "https://example.test/job" }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(crossOrigin.status, 403);

  const nonJson = await fetch(`${appOrigin}/api/postings/import-url`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "text/plain",
      Origin: appOrigin,
    },
    body: "https://example.test/job",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(nonJson.status, 415);

  const beforeListRes = await fetch(`${appOrigin}/api/postings`, {
    headers: { Cookie: cookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(beforeListRes.status, 200);
  const beforeList = (await beforeListRes.json()) as { postings: unknown[] };

  for (const [url, expectedCode] of [
    ["", "invalid_url"],
    ["http://careers.example.test/role", "invalid_url"],
    ["https://www.linkedin.com/jobs/view/123", "unsupported_host"],
    ["https://127.0.0.1/admin", "blocked_address"],
  ] as const) {
    const res = await fetch(`${appOrigin}/api/postings/import-url`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "Content-Type": "application/json",
        Origin: appOrigin,
      },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, 422, `expected 422 for ${url}`);
    const payload = (await res.json()) as { code?: string; error?: string; fallbackHint?: string };
    assert.equal(payload.code, expectedCode);
    assert.ok(payload.error && payload.error.length > 0);
    assert.ok(payload.fallbackHint && payload.fallbackHint.length > 0);
  }

  const afterListRes = await fetch(`${appOrigin}/api/postings`, {
    headers: { Cookie: cookie },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(afterListRes.status, 200);
  const afterList = (await afterListRes.json()) as { postings: unknown[] };
  assert.equal(afterList.postings.length, beforeList.postings.length);
});
