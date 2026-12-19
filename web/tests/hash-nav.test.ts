import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAppHash, parseAppHash } from "../src/hash-nav.ts";

test("parseAppHash parses valid workspace and sub-tab hashes", () => {
  assert.deepEqual(parseAppHash(""), { section: "postings" });
  assert.deepEqual(parseAppHash("#"), { section: "postings" });
  assert.deepEqual(parseAppHash("#postings"), { section: "postings" });
  assert.deepEqual(parseAppHash("#/postings"), { section: "postings" });

  assert.deepEqual(parseAppHash("#profile"), { section: "profile", tab: "details" });
  assert.deepEqual(parseAppHash("#profile/details"), { section: "profile", tab: "details" });
  assert.deepEqual(parseAppHash("#profile/facts"), { section: "profile", tab: "facts" });
  assert.deepEqual(parseAppHash("#profile/skills"), { section: "profile", tab: "skills" });
  assert.deepEqual(parseAppHash("#profile/links"), { section: "profile", tab: "links" });

  assert.deepEqual(parseAppHash("#matching"), { section: "matching", tab: "interview" });
  assert.deepEqual(parseAppHash("#matching/interview"), { section: "matching", tab: "interview" });
  assert.deepEqual(parseAppHash("#matching/preferences"), { section: "matching", tab: "preferences" });
  assert.deepEqual(parseAppHash("#matching/settings"), { section: "matching", tab: "settings" });

  assert.deepEqual(parseAppHash("#ai"), { section: "ai", tab: "settings" });
  assert.deepEqual(parseAppHash("#ai/settings"), { section: "ai", tab: "settings" });
  assert.deepEqual(parseAppHash("#ai/gateway"), { section: "ai", tab: "gateway" });
  assert.deepEqual(parseAppHash("#ai/logs"), { section: "ai", tab: "logs" });

  assert.deepEqual(parseAppHash("#admin"), { section: "admin", tab: "ai" });
  assert.deepEqual(parseAppHash("#admin/ai"), { section: "admin", tab: "ai" });
});

test("parseAppHash falls back safely on unknown sections or sub-tabs", () => {
  assert.deepEqual(parseAppHash("#unknown"), { section: "postings" });
  assert.deepEqual(parseAppHash("#profile/unknown"), { section: "profile", tab: "details" });
  assert.deepEqual(parseAppHash("#matching/unknown"), { section: "matching", tab: "interview" });
  assert.deepEqual(parseAppHash("#ai/unknown"), { section: "ai", tab: "settings" });
  assert.deepEqual(parseAppHash("#admin/unknown"), { section: "admin", tab: "ai" });
});

test("formatAppHash round-trips all routes canonically", () => {
  assert.equal(formatAppHash({ section: "postings" }), "#postings");
  assert.equal(formatAppHash({ section: "profile", tab: "facts" }), "#profile/facts");
  assert.equal(formatAppHash({ section: "profile", tab: "links" }), "#profile/links");
  assert.equal(formatAppHash({ section: "matching", tab: "preferences" }), "#matching/preferences");
  assert.equal(formatAppHash({ section: "matching", tab: "settings" }), "#matching/settings");
  assert.equal(formatAppHash({ section: "ai", tab: "gateway" }), "#ai/gateway");
  assert.equal(formatAppHash({ section: "admin", tab: "ai" }), "#admin/ai");

  const samples = [
    { section: "postings" as const },
    { section: "profile" as const, tab: "details" as const },
    { section: "profile" as const, tab: "facts" as const },
    { section: "profile" as const, tab: "skills" as const },
    { section: "profile" as const, tab: "links" as const },
    { section: "matching" as const, tab: "interview" as const },
    { section: "matching" as const, tab: "preferences" as const },
    { section: "matching" as const, tab: "settings" as const },
    { section: "ai" as const, tab: "settings" as const },
    { section: "ai" as const, tab: "gateway" as const },
    { section: "ai" as const, tab: "logs" as const },
    { section: "admin" as const, tab: "ai" as const },
  ];
  for (const route of samples) {
    assert.deepEqual(parseAppHash(formatAppHash(route)), route);
  }
});
