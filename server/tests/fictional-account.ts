import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { hashPassword } from "../src/account-password.ts";

export interface CreateFictionalAccountOptions {
  seedProfile?: boolean;
  role?: "admin" | "member";
}

async function seedFictionalProfile(client: Client, accountId: number): Promise<void> {
  await client.query(
    `INSERT INTO profiles (
       account_id, display_name, headline, introduction, contact_email, phone,
       city, country, street_address
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      accountId,
      "Aino Example",
      "Junior Full-Stack Developer",
      "Software developer focused on TypeScript APIs, PostgreSQL schemas, and accessible React interfaces.",
      "aino.applications@example.test",
      "+358 00 000 0000",
      "Helsinki",
      "Finland",
      "10 Example Street",
    ],
  );

  await client.query(
    `INSERT INTO profile_links (account_id, label, url, include_on_cv, include_on_cover_letter, sort_order)
     VALUES
       ($1, 'GitHub', 'https://github.example.test/aino-example', true, true, 0),
       ($1, 'Portfolio', 'https://aino.example.test', true, false, 1)`,
    [accountId],
  );

  const skillResult = await client.query<{ id: number; name: string }>(
    `INSERT INTO skills (account_id, name, category, proficiency, notes, source, confirmed, confirmed_at)
     VALUES
       ($1, 'TypeScript', 'technical', 'Proficient', 'Strict Node.js HTTP APIs and React components.', 'manual', true, CURRENT_TIMESTAMP),
       ($1, 'PostgreSQL', 'technical', 'Intermediate', 'Relational schemas, constraints, and parameterized SQL.', 'manual', true, CURRENT_TIMESTAMP),
       ($1, 'Technical documentation', 'professional', 'Proficient', 'Clear ADRs, runbooks, and API specs.', 'manual', true, CURRENT_TIMESTAMP)
     RETURNING id, name`,
    [accountId],
  );
  const skillIdsByName = new Map(skillResult.rows.map((row) => [row.name, row.id]));

  const factResult = await client.query<{ id: number; title: string }>(
    `INSERT INTO career_facts (
       account_id, category, title, organization, organization_description,
       summary, outcomes, context, start_month, end_month, duration, recency,
       proficiency, proficiency_level, source, confirmed, confirmed_at
     )
     VALUES
       (
         $1, 'experience', 'Junior Software Developer', 'Northwind Example Oy',
         'Nordic logistics SaaS company (~40 engineers)',
         'Built TypeScript HTTP endpoints, PostgreSQL migrations, and automated integration tests.',
         'Reduced manual order-status checks by 30%.',
         '6-person product engineering team',
         '2024-01', '2025-08', '1 year 8 months', 'Recent',
         NULL, NULL, 'manual', true, CURRENT_TIMESTAMP
       ),
       (
         $1, 'language', 'Finnish', NULL, NULL,
         'Native working and technical communication language.',
         NULL, NULL, NULL, NULL, NULL, NULL,
         'native', NULL, 'manual', true, CURRENT_TIMESTAMP
       ),
       (
         $1, 'language', 'English', NULL, NULL,
         'Daily engineering collaboration, code reviews, and technical documentation.',
         NULL, NULL, NULL, NULL, NULL, NULL,
         'fluent', 'C1', 'manual', true, CURRENT_TIMESTAMP
       ),
       (
         $1, 'project', 'Seed Inventory Tracker', NULL, NULL,
         'Personal web app for cataloging community seed packets with PostgreSQL persistence.',
         'Deployed locally with Docker Compose and TLS.',
         'Solo side project',
         '2025-09', NULL, NULL, 'Current',
         NULL, NULL, 'cv_extract', false, NULL
       ),
       (
         $1, 'hobby', 'Community seed library', NULL, NULL,
         'Organize seasonal seed swaps and maintain catalog labels.',
         NULL, NULL, NULL, NULL, NULL, NULL,
         NULL, NULL, 'manual', true, CURRENT_TIMESTAMP
       )
     RETURNING id, title`,
    [accountId],
  );
  const factIdsByTitle = new Map(factResult.rows.map((row) => [row.title, row.id]));

  const links: Array<[string, string]> = [
    ["Junior Software Developer", "TypeScript"],
    ["Junior Software Developer", "PostgreSQL"],
    ["Junior Software Developer", "Technical documentation"],
    ["Seed Inventory Tracker", "TypeScript"],
    ["Seed Inventory Tracker", "PostgreSQL"],
  ];

  for (const [factTitle, skillName] of links) {
    const factId = factIdsByTitle.get(factTitle);
    const skillId = skillIdsByName.get(skillName);
    if (factId !== undefined && skillId !== undefined) {
      await client.query(
        `INSERT INTO career_fact_skills (account_id, fact_id, skill_id) VALUES ($1, $2, $3)`,
        [accountId, factId, skillId],
      );
    }
  }
}

async function seedFictionalMemberProfile(client: Client, accountId: number): Promise<void> {
  await client.query(
    `INSERT INTO profiles (
       account_id, display_name, headline, introduction, contact_email, phone,
       city, country, street_address
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      accountId,
      "Mika Example",
      "Backend Software Developer",
      "Developer focused on Go services, PostgreSQL tuning, and developer tooling.",
      "mika.applications@example.test",
      "+358 00 000 0001",
      "Tampere",
      "Finland",
      "20 Sample Avenue",
    ],
  );

  await client.query(
    `INSERT INTO profile_links (account_id, label, url, include_on_cv, include_on_cover_letter, sort_order)
     VALUES ($1, 'GitHub', 'https://github.example.test/mika-example', true, false, 0)`,
    [accountId],
  );

  const skillResult = await client.query<{ id: number; name: string }>(
    `INSERT INTO skills (account_id, name, category, proficiency, notes, source, confirmed, confirmed_at)
     VALUES
       ($1, 'Go', 'technical', 'Proficient', 'Concurrent HTTP services and CLI tooling.', 'manual', true, CURRENT_TIMESTAMP),
       ($1, 'PostgreSQL', 'technical', 'Proficient', 'Query tuning, indexing, and transactional integrity.', 'manual', true, CURRENT_TIMESTAMP)
     RETURNING id, name`,
    [accountId],
  );
  const skillIdsByName = new Map(skillResult.rows.map((row) => [row.name, row.id]));

  const factResult = await client.query<{ id: number; title: string }>(
    `INSERT INTO career_facts (
       account_id, category, title, organization, organization_description,
       summary, outcomes, context, start_month, end_month, duration, recency,
       proficiency, proficiency_level, source, confirmed, confirmed_at
     )
     VALUES
       (
         $1, 'experience', 'Backend Developer', 'Fjord Example Oy',
         'Nordic data tooling company (~30 engineers)',
         'Built Go microservices and optimized PostgreSQL reporting queries.',
         'Cut weekly reporting query latency by 40%.',
         '5-person platform team',
         '2023-03', '2025-06', '2 years 3 months', 'Recent',
         NULL, NULL, 'manual', true, CURRENT_TIMESTAMP
       ),
       (
         $1, 'language', 'English', NULL, NULL,
         'Daily engineering collaboration and technical documentation.',
         NULL, NULL, NULL, NULL, NULL, NULL,
         'fluent', 'C1', 'manual', true, CURRENT_TIMESTAMP
       )
     RETURNING id, title`,
    [accountId],
  );
  const factIdsByTitle = new Map(factResult.rows.map((row) => [row.title, row.id]));

  const factId = factIdsByTitle.get("Backend Developer");
  for (const skillName of ["Go", "PostgreSQL"]) {
    const skillId = skillIdsByName.get(skillName);
    if (factId !== undefined && skillId !== undefined) {
      await client.query(
        `INSERT INTO career_fact_skills (account_id, fact_id, skill_id) VALUES ($1, $2, $3)`,
        [accountId, factId, skillId],
      );
    }
  }
}

export async function createFictionalAccount(
  username = "fictional-pilot",
  email = "Fictional.Pilot@Example.test",
  options: CreateFictionalAccountOptions = {},
) {
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query("BEGIN");
    const role = options.role ?? "member";
    const inserted = await client.query<{ id: number }>(
      "INSERT INTO accounts (username, sign_in_email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id",
      [username, email, passwordHash, role],
    );
    if (options.seedProfile) {
      await seedFictionalProfile(client, inserted.rows[0].id);
    }
    await client.query("COMMIT");
    return { username, email, password };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

interface FictionalSeedSpec {
  username: string;
  email: string;
  role: "admin" | "member";
  roleLabel: string;
  usernameLabel: string;
  emailLabel: string;
  passwordLabel: string;
  seedProfile: (client: Client, accountId: number) => Promise<void>;
}

const FICTIONAL_ACCOUNTS: FictionalSeedSpec[] = [
  {
    username: "fictional-pilot",
    email: "Fictional.Pilot@Example.test",
    role: "admin",
    roleLabel: "Admin",
    usernameLabel: "Fictional username",
    emailLabel: "Fictional email",
    passwordLabel: "Disposable password",
    seedProfile: seedFictionalProfile,
  },
  {
    username: "fictional-member",
    email: "Fictional.Member@Example.test",
    role: "member",
    roleLabel: "Member",
    usernameLabel: "Fictional member username",
    emailLabel: "Fictional member email",
    passwordLabel: "Fictional member password",
    seedProfile: seedFictionalMemberProfile,
  },
];

export async function ensureFictionalAccounts(
  options: { resetPasswords?: boolean } = {},
): Promise<string[]> {
  const lines: string[] = [];
  const client = new Client({ connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    for (const spec of FICTIONAL_ACCOUNTS) {
      await client.query("BEGIN");
      try {
        const existing = await client.query<{ id: number }>(
          "SELECT id FROM accounts WHERE username = $1",
          [spec.username],
        );
        if (existing.rows.length === 0) {
          const password = randomBytes(24).toString("base64url");
          const passwordHash = await hashPassword(password);
          const inserted = await client.query<{ id: number }>(
            "INSERT INTO accounts (username, sign_in_email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id",
            [spec.username, spec.email, passwordHash, spec.role],
          );
          await spec.seedProfile(client, inserted.rows[0].id);
          await client.query("COMMIT");
          lines.push(
            `${spec.usernameLabel}: ${spec.username}`,
            `${spec.emailLabel}: ${spec.email}`,
            `${spec.passwordLabel}: ${password}`,
          );
        } else if (options.resetPasswords) {
          const password = randomBytes(24).toString("base64url");
          const passwordHash = await hashPassword(password);
          const accountId = existing.rows[0].id;
          await client.query(
            "UPDATE accounts SET password_hash = $1 WHERE id = $2",
            [passwordHash, accountId],
          );
          await client.query("DELETE FROM sessions WHERE account_id = $1", [accountId]);
          await client.query("COMMIT");
          lines.push(
            `${spec.usernameLabel}: ${spec.username}`,
            `${spec.emailLabel}: ${spec.email}`,
            `${spec.passwordLabel}: ${password}`,
          );
        } else {
          await client.query("COMMIT");
          lines.push(
            `${spec.roleLabel} account already exists: ${spec.username} (re-run with --reset-passwords to rotate its disposable password)`,
          );
        }
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    }
    return lines;
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let resetPasswords = false;
  if (args.length === 1 && args[0] === "--reset-passwords") {
    resetPasswords = true;
  } else if (args.length > 0) {
    console.error("Usage: node tests/fictional-account.ts [--reset-passwords]");
    process.exit(1);
  }
  const outputLines = await ensureFictionalAccounts({ resetPasswords });
  console.log(outputLines.join("\n"));
}
