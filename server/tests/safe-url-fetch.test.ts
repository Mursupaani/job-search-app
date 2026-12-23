import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { LookupAddress } from "node:dns";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  BlockedAddressError,
  createSafeLookup,
  isRestrictedIp,
  safeFetchHtml,
  validateFetchUrl,
} from "../src/safe-url-fetch.ts";

test("isRestrictedIp allows public IPv4 and IPv6 addresses and blocks restricted ranges", () => {
  const allowed = [
    "93.184.216.34",
    "1.1.1.1",
    "8.8.8.8",
    "2606:2800:220:1:248:1893:25c8:1946",
    "::ffff:93.184.216.34",
  ];
  for (const ip of allowed) {
    assert.equal(isRestrictedIp(ip), false, `expected ${ip} to be allowed`);
  }

  const restricted = [
    // IPv4 unspecified, private, CGNAT, loopback, link-local/metadata, reserved/doc/multicast
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.0.0.2",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6 unspecified, loopback, IPv4-mapped restricted, NAT64, ULA, link-local, site-local, multicast, doc, 6to4, discard
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::127.0.0.1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:0001::1",
    "100::1",
    // Invalid inputs fail closed
    "",
    "not-an-ip",
    "999.999.999.999",
  ];
  for (const ip of restricted) {
    assert.equal(isRestrictedIp(ip), true, `expected ${ip} to be restricted`);
  }
});

test("validateFetchUrl enforces HTTPS port 443, rejects credentials/denylist/local hosts, and allows public HTTPS URLs", () => {
  const valid = validateFetchUrl("https://example.com/jobs/123");
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.url.href, "https://example.com/jobs/123");
  }

  const validExplicitPort = validateFetchUrl("https://example.com:443/jobs/456");
  assert.equal(validExplicitPort.ok, true);

  const invalidUrls = [
    "",
    "not a url",
    "http://example.com/jobs/1",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://user:pass@example.com/jobs/1",
    "https://example.com:8443/jobs/1",
    `https://example.com/${"a".repeat(2048)}`,
    "https://example.com/jobs\n123",
  ];
  for (const raw of invalidUrls) {
    const res = validateFetchUrl(raw);
    assert.equal(res.ok, false, `expected ${raw} to fail`);
    if (!res.ok) {
      assert.equal(res.code, "invalid_url", `expected invalid_url for ${raw}`);
    }
  }

  const denylistedHosts = [
    "https://linkedin.com/jobs/view/123",
    "https://www.linkedin.com/jobs/view/123",
    "https://fi.linkedin.com/jobs/view/123",
    "https://linkedin.com./jobs/view/123",
    "https://lnkd.in/abc",
  ];
  for (const raw of denylistedHosts) {
    const res = validateFetchUrl(raw);
    assert.equal(res.ok, false, `expected ${raw} to be rejected`);
    if (!res.ok) {
      assert.equal(res.code, "unsupported_host");
      assert.match(res.error, /paste|career/i);
    }
  }

  const blockedHosts = [
    "https://localhost/jobs",
    "https://sub.localhost/jobs",
    "https://printer.local/jobs",
    "https://db.internal/jobs",
    "https://127.0.0.1/jobs",
    "https://[::1]/jobs",
    "https://169.254.169.254/latest/meta-data/",
    "https://2130706433/jobs",
  ];
  for (const raw of blockedHosts) {
    const res = validateFetchUrl(raw);
    assert.equal(res.ok, false, `expected ${raw} to be blocked`);
    if (!res.ok) {
      assert.equal(res.code, "blocked_address", `expected blocked_address for ${raw}`);
    }
  }
});

function createTestTlsCert(): { key: Buffer; cert: Buffer; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "safe-fetch-test-"));
  const keyPath = path.join(dir, "key.pem");
  const certPath = path.join(dir, "cert.pem");
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-keyout",
    keyPath,
    "-out",
    certPath,
    "-days",
    "1",
    "-nodes",
    "-subj",
    "/CN=127.0.0.1",
  ]);
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function callLookup(
  lookup: ReturnType<typeof createSafeLookup>,
  hostname: string,
  all: boolean,
): Promise<string | LookupAddress[]> {
  return new Promise((resolve, reject) => {
    lookup(hostname, { all }, (err, address) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(address);
    });
  });
}

test("createSafeLookup validates every resolved address and pins results", async () => {
  const singlePublic = createSafeLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
  assert.equal(await callLookup(singlePublic, "example.com", false), "93.184.216.34");
  assert.deepEqual(await callLookup(singlePublic, "example.com", true), [
    { address: "93.184.216.34", family: 4 },
  ]);

  const mixedRebind = createSafeLookup(async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "127.0.0.1", family: 4 },
  ]);
  await assert.rejects(() => callLookup(mixedRebind, "rebind.example", false), BlockedAddressError);
  await assert.rejects(() => callLookup(mixedRebind, "rebind.example", true), BlockedAddressError);

  const empty = createSafeLookup(async () => []);
  await assert.rejects(() => callLookup(empty, "empty.example", false), BlockedAddressError);
});

test("safeFetchHtml never connects when DNS resolves to a loopback address", async () => {
  const tls = createTestTlsCert();
  let connections = 0;
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html><body>secret</body></html>");
  });
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const result = await safeFetchHtml("https://rebind.example/jobs/1", {
      resolveAddresses: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "blocked_address");
    }
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tls.cleanup();
  }
});

async function withMockHttpsServer(
  handler: RequestListener,
  run: (
    requestImpl: NonNullable<Parameters<typeof safeFetchHtml>[1]>["requestImpl"],
    seenPaths: string[],
  ) => Promise<void>,
): Promise<void> {
  const tls = createTestTlsCert();
  const seenPaths: string[] = [];
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    seenPaths.push(req.url ?? "");
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const requestImpl: NonNullable<Parameters<typeof safeFetchHtml>[1]>["requestImpl"] = (
    url,
    options,
    callback,
  ) => {
    return https.request(
      {
        ...options,
        hostname: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        headers: { ...options.headers, Host: url.host },
        ca: tls.cert,
        checkServerIdentity: () => undefined,
        lookup: (host, opts, cb) => {
          const safeLookup = options.lookup;
          if (typeof safeLookup !== "function") {
            cb(null, "127.0.0.1", 4);
            return;
          }
          safeLookup(host, opts, (err) => {
            if (err) {
              cb(err, "");
              return;
            }
            if (opts.all) {
              cb(null, [{ address: "127.0.0.1", family: 4 }]);
              return;
            }
            cb(null, "127.0.0.1", 4);
          });
        },
      },
      callback,
    );
  };

  try {
    await run(requestImpl, seenPaths);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    tls.cleanup();
  }
}

test("safeFetchHtml follows up to 3 validated HTTPS redirects and rejects unsafe or excessive hops", async () => {
  await withMockHttpsServer(
    (req, res) => {
      if (req.url === "/hop1") {
        res.writeHead(301, { location: "/hop2" });
        res.end();
      } else if (req.url === "/hop2") {
        res.writeHead(302, { location: "https://jobs.example/hop3" });
        res.end();
      } else if (req.url === "/hop3") {
        res.writeHead(308, { location: "/final" });
        res.end();
      } else if (req.url === "/final") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><body><h1>Backend Developer</h1></body></html>");
      } else if (req.url === "/loop") {
        res.writeHead(302, { location: "/loop" });
        res.end();
      } else if (req.url === "/to-http") {
        res.writeHead(302, { location: "http://jobs.example/insecure" });
        res.end();
      } else if (req.url === "/to-linkedin") {
        res.writeHead(302, { location: "https://www.linkedin.com/jobs/view/123" });
        res.end();
      } else if (req.url === "/to-rebind") {
        res.writeHead(302, { location: "https://rebind.example/secret" });
        res.end();
      } else if (req.url === "/no-location") {
        res.writeHead(302);
        res.end();
      } else {
        res.writeHead(404);
        res.end();
      }
    },
    async (requestImpl) => {
      const resolveAddresses = async (hostname: string): Promise<LookupAddress[]> =>
        hostname === "rebind.example"
          ? [{ address: "169.254.169.254", family: 4 }]
          : [{ address: "93.184.216.34", family: 4 }];

      const ok = await safeFetchHtml("https://jobs.example/hop1", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(ok.ok, true, ok.ok ? "" : `${ok.code}: ${ok.error}`);
      if (ok.ok) {
        assert.equal(ok.finalUrl, "https://jobs.example/final");
        assert.match(ok.html, /Backend Developer/);
      }

      const tooMany = await safeFetchHtml("https://jobs.example/loop", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(tooMany.ok, false);
      if (!tooMany.ok) {
        assert.equal(tooMany.code, "too_many_redirects");
      }

      const toHttp = await safeFetchHtml("https://jobs.example/to-http", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(toHttp.ok, false);
      if (!toHttp.ok) {
        assert.equal(toHttp.code, "invalid_redirect");
      }

      const toLinkedin = await safeFetchHtml("https://jobs.example/to-linkedin", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(toLinkedin.ok, false);
      if (!toLinkedin.ok) {
        assert.equal(toLinkedin.code, "unsupported_host");
      }

      const toRebind = await safeFetchHtml("https://jobs.example/to-rebind", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(toRebind.ok, false);
      if (!toRebind.ok) {
        assert.equal(toRebind.code, "blocked_address");
      }

      const missingLocation = await safeFetchHtml("https://jobs.example/no-location", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(missingLocation.ok, false);
      if (!missingLocation.ok) {
        assert.equal(missingLocation.code, "invalid_redirect");
      }
    },
  );
});

test("safeFetchHtml enforces content-type, 5 MiB raw/decompressed caps, HTTP status errors, and timeouts", async () => {
  const bigHtml = `<html><body>${"x".repeat(5 * 1024 * 1024 + 1024)}</body></html>`;
  const bigGzip = gzipSync(Buffer.from(bigHtml, "utf8"));
  const smallGzip = gzipSync(Buffer.from("<html><body><h1>Compressed Role</h1></body></html>", "utf8"));

  await withMockHttpsServer(
    (req, res) => {
      if (req.url === "/xhtml") {
        res.writeHead(200, { "content-type": "application/xhtml+xml; charset=utf-8" });
        res.end("<html><body>XHTML Role</body></html>");
      } else if (req.url === "/pdf") {
        res.writeHead(200, { "content-type": "application/pdf" });
        res.end("%PDF-1.4");
      } else if (req.url === "/json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"title":"No"}');
      } else if (req.url === "/big-header") {
        res.writeHead(200, {
          "content-type": "text/html",
          "content-length": String(5 * 1024 * 1024 + 1),
        });
        res.end("tiny");
      } else if (req.url === "/big-stream") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(bigHtml);
      } else if (req.url === "/big-gzip") {
        res.writeHead(200, {
          "content-type": "text/html",
          "content-encoding": "gzip",
          "content-length": String(bigGzip.length),
        });
        res.end(bigGzip);
      } else if (req.url === "/ok-gzip") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-encoding": "gzip",
        });
        res.end(smallGzip);
      } else if (req.url === "/forbidden") {
        res.writeHead(403, { "content-type": "text/html" });
        res.end("<html><body>challenge page</body></html>");
      } else if (req.url === "/slow") {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html><body>too late</body></html>");
        }, 400);
      } else {
        res.writeHead(404);
        res.end();
      }
    },
    async (requestImpl) => {
      const resolveAddresses = async (): Promise<LookupAddress[]> => [
        { address: "93.184.216.34", family: 4 },
      ];

      const xhtml = await safeFetchHtml("https://jobs.example/xhtml", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(xhtml.ok, true);

      const okGzip = await safeFetchHtml("https://jobs.example/ok-gzip", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(okGzip.ok, true);
      if (okGzip.ok) {
        assert.match(okGzip.html, /Compressed Role/);
      }

      for (const badPath of ["/pdf", "/json"]) {
        const res = await safeFetchHtml(`https://jobs.example${badPath}`, {
          requestImpl,
          resolveAddresses,
        });
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, "unsupported_content_type");
        }
      }

      for (const bigPath of ["/big-header", "/big-stream", "/big-gzip"]) {
        const res = await safeFetchHtml(`https://jobs.example${bigPath}`, {
          requestImpl,
          resolveAddresses,
        });
        assert.equal(res.ok, false, `expected ${bigPath} to fail`);
        if (!res.ok) {
          assert.equal(res.code, "response_too_large", `expected response_too_large for ${bigPath}`);
        }
      }

      const forbidden = await safeFetchHtml("https://jobs.example/forbidden", {
        requestImpl,
        resolveAddresses,
      });
      assert.equal(forbidden.ok, false);
      if (!forbidden.ok) {
        assert.equal(forbidden.code, "http_error");
        assert.equal(forbidden.httpStatus, 403);
      }

      const slow = await safeFetchHtml("https://jobs.example/slow", {
        requestImpl,
        resolveAddresses,
        timeoutMs: 100,
      });
      assert.equal(slow.ok, false);
      if (!slow.ok) {
        assert.equal(slow.code, "timeout");
      }
    },
  );
});
