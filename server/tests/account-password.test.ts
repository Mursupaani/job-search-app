import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Client } from "pg";
import {
  createConcurrencyLimiter,
  hashPassword,
  PasswordHashBusyError,
  verifyAccountPassword,
} from "../src/account-password.ts";

test("verify a fictional account password using PostgreSQL", async (t) => {
  const client = new Client({ connectionTimeoutMillis: 5000 });
  t.after(() => client.end());
  await client.connect();

  const username = "fictional-greenhouse-2";
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);
  const insertAccount = "INSERT INTO accounts (username, password_hash) VALUES ($1, $2) RETURNING id";
  const { rows: [account] } = await client.query<{ id: number }>(
    insertAccount,
    [username, passwordHash],
  );

  await t.test("a username and password work before an email is set", async () => {
    assert.equal(await verifyAccountPassword(client, username, password), account.id);
  });

  const email = "Fictional.Greenhouse@Example.com";
  await client.query("UPDATE accounts SET sign_in_email = $1 WHERE id = $2", [email, account.id]);

  await t.test("the username and either email capitalization resolve to the same account", async () => {
    for (const identifier of [username, email, "fictional.greenhouse@example.COM"]) {
      assert.equal(await verifyAccountPassword(client, identifier, password), account.id);
    }
    const { rows: [stored] } = await client.query<{ sign_in_email: string }>(
      "SELECT sign_in_email FROM accounts WHERE id = $1",
      [account.id],
    );
    assert.equal(stored.sign_in_email, email);
  });

  await t.test("PostgreSQL rejects a second account with a case-only email difference", async () => {
    await assert.rejects(
      client.query(
        "INSERT INTO accounts (username, password_hash, sign_in_email) VALUES ($1, $2, $3)",
        ["fictional-greenhouse-3", passwordHash, email.toLowerCase()],
      ),
      { code: "23505", constraint: "accounts_sign_in_email_casefold_idx" },
    );
  });

  await t.test("a wrong password returns no account ID", async () => {
    for (const identifier of [username, email]) {
      assert.equal(await verifyAccountPassword(client, identifier, `${password}-wrong`), null);
    }
  });

  await t.test("an unknown username or email returns no account ID", async () => {
    for (const identifier of ["fictional-unknown", "fictional-unknown@example.com"]) {
      assert.equal(await verifyAccountPassword(client, identifier, password), null);
    }
  });

  await t.test("ASCII username matching is case-insensitive without Unicode case-folding", async () => {
    for (const identifier of ["Fictional-Greenhouse-2", "FICTIONAL-GREENHOUSE-2"]) {
      assert.equal(await verifyAccountPassword(client, identifier, password), account.id);
    }

    const { rows: [kelvinAccount] } = await client.query<{ id: number }>(
      insertAccount,
      ["fictional-kelvin-1", passwordHash],
    );
    assert.equal(
      await verifyAccountPassword(client, "Fictional-Kelvin-1", password),
      kelvinAccount.id,
    );
    assert.equal(
      await verifyAccountPassword(client, "fictional-\u212Aelvin-1", password),
      null,
    );
  });

  await t.test("an account with no password hash safely returns null without throwing", async () => {
    const noPasswordEmail = "Fictional.NoPassword@Example.com";
    await client.query(
      "INSERT INTO accounts (sign_in_email) VALUES ($1) RETURNING id",
      [noPasswordEmail],
    );
    for (const identifier of [noPasswordEmail, noPasswordEmail.toLowerCase()]) {
      assert.equal(await verifyAccountPassword(client, identifier, password), null);
      assert.equal(await verifyAccountPassword(client, identifier, ""), null);
    }
  });

  await t.test("PostgreSQL accepts usernames at both length limits", async () => {
    for (const validUsername of ["a-1", `${"a".repeat(30)}-1`]) {
      const { rowCount } = await client.query(
        "UPDATE accounts SET username = $1 WHERE id = $2",
        [validUsername, account.id],
      );
      assert.equal(rowCount, 1);
    }
  });

  await t.test("PostgreSQL rejects usernames outside the allowed format", async () => {
    const invalidUsernames = [
      "",
      "ab",
      "a".repeat(33),
      "fictional@example.com",
      "fictional greenhouse",
      "fictional_greenhouse",
      "fictional.greenhouse",
      "Fictional",
      "fíctional",
      "-fictional",
      "fictional-",
      "fictional--greenhouse",
      "fictional\n",
    ];
    for (const invalidUsername of invalidUsernames) {
      await assert.rejects(
        client.query(insertAccount, [invalidUsername, passwordHash]),
        { code: "23514", constraint: "accounts_username_check" },
        `Expected PostgreSQL to reject ${JSON.stringify(invalidUsername)}`,
      );
    }
  });
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("createConcurrencyLimiter bounds active and queued tasks in FIFO order", async () => {
  const limiter = createConcurrencyLimiter(2, 4);
  const started: number[] = [];
  const completed: number[] = [];
  const gates = Array.from({ length: 6 }, () => createDeferred<void>());

  const tasks = gates.map((gate, index) =>
    limiter.run(async () => {
      started.push(index);
      await gate.promise;
      completed.push(index);
      return index;
    }),
  );

  // Only maxConcurrent (2) tasks start immediately; tasks 2..5 stay queued.
  assert.deepEqual(started, [0, 1]);

  // A 7th concurrent task overflows maxConcurrent + maxQueued (2 + 4) immediately.
  await assert.rejects(
    limiter.run(async () => "overflow"),
    (error: unknown) => error instanceof PasswordHashBusyError,
  );

  // Release slot 0 -> task 2 starts next (FIFO).
  gates[0].resolve();
  assert.equal(await tasks[0], 0);
  assert.deepEqual(started, [0, 1, 2]);

  // Release slot 1 -> task 3 starts next.
  gates[1].resolve();
  assert.equal(await tasks[1], 1);
  assert.deepEqual(started, [0, 1, 2, 3]);

  // Release the rest and confirm full FIFO completion order.
  for (let i = 2; i < gates.length; i += 1) {
    gates[i].resolve();
  }
  assert.deepEqual(await Promise.all(tasks), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(completed, [0, 1, 2, 3, 4, 5]);
});

test("createConcurrencyLimiter releases slot when a task rejects", async () => {
  const limiter = createConcurrencyLimiter(1, 1);
  const firstGate = createDeferred<void>();

  const failing = limiter.run(async () => {
    await firstGate.promise;
    throw new Error("boom");
  });
  const queued = limiter.run(async () => "recovered");

  firstGate.reject(new Error("boom"));
  await assert.rejects(failing, { message: "boom" });
  assert.equal(await queued, "recovered");

  // Capacity is fully free again for new work.
  assert.equal(await limiter.run(async () => "fresh"), "fresh");
});
