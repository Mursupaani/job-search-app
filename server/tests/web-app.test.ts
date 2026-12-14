import assert from "node:assert/strict";
import { test } from "node:test";

const origin = "https://127.0.0.1:3000";

function parseCspDirectives(header: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of header.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const [name, ...values] = tokens;
    directives.set(name.toLowerCase(), values);
  }
  return directives;
}

test("serves the React shell at / with strict CSP and external assets", async () => {
  const response = await fetch(`${origin}/`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html; charset=utf-8$/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");

  const cspHeader = response.headers.get("content-security-policy") ?? "";
  assert.doesNotMatch(cspHeader, /'unsafe-inline'|'unsafe-eval'/);
  const csp = parseCspDirectives(cspHeader);
  assert.deepEqual(csp.get("default-src"), ["'none'"]);
  assert.deepEqual(csp.get("script-src"), ["'self'"]);
  assert.deepEqual(csp.get("style-src"), ["'self'"]);
  assert.deepEqual(csp.get("connect-src"), ["'self'"]);
  assert.deepEqual(csp.get("form-action"), ["'self'"]);
  assert.deepEqual(csp.get("frame-ancestors"), ["'none'"]);
  assert.deepEqual(csp.get("base-uri"), ["'none'"]);

  const html = await response.text();
  assert.match(html, /<div id="root"><\/div>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /<style\b/i);

  const scriptMatch = /<script\b[^>]*\btype="module"[^>]*\bsrc="(\/assets\/[^"]+\.js)"/i.exec(html);
  assert.ok(scriptMatch, "expected an external module script under /assets/");
  const styleMatch = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/assets\/[^"]+\.css)"/i.exec(html);
  assert.ok(styleMatch, "expected an external stylesheet under /assets/");

  const jsResponse = await fetch(`${origin}${scriptMatch[1]}`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(jsResponse.status, 200);
  assert.match(jsResponse.headers.get("content-type") ?? "", /^text\/javascript; charset=utf-8$/i);
  assert.equal(jsResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(jsResponse.headers.get("cache-control"), "no-store");

  const cssResponse = await fetch(`${origin}${styleMatch[1]}`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(cssResponse.status, 200);
  assert.match(cssResponse.headers.get("content-type") ?? "", /^text\/css; charset=utf-8$/i);
  assert.equal(cssResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(cssResponse.headers.get("cache-control"), "no-store");
});

test("rejects non-GET requests to / and unknown or traversal asset paths", async () => {
  const postRoot = await fetch(`${origin}/`, {
    method: "POST",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(postRoot.status, 405);
  assert.equal(postRoot.headers.get("allow"), "GET");

  for (const path of [
    "/assets/../package.json",
    "/assets/%2e%2e/package.json",
    "/assets/missing.js",
    "/index.html",
  ]) {
    const response = await fetch(`${origin}${path}`, {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 404, `expected 404 for ${path}`);
  }
});
