import { promises as dnsPromises, type LookupAddress, type LookupOptions } from "node:dns";
import https, { type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export const maxSafeFetchUrlLength = 2048;
export const maxSafeFetchBytes = 5 * 1024 * 1024; // 5 MiB
export const defaultSafeFetchTimeoutMs = 10_000;
export const defaultMaxSafeRedirects = 3;

export class BlockedAddressError extends Error {
  constructor(message = "Resolved address is in a restricted network range.") {
    super(message);
    this.name = "BlockedAddressError";
  }
}

export type SafeAddressResolver = (hostname: string) => Promise<LookupAddress[]>;

export type SafeLookupFunction = (
  hostname: string,
  options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) => void;

export type SafeFetchResult =
  | { ok: true; finalUrl: string; contentType: string; html: string }
  | { ok: false; code: SafeFetchErrorCode; error: string; httpStatus?: number };

export interface SafeFetchOptions {
  resolveAddresses?: SafeAddressResolver;
  requestImpl?: (
    url: URL,
    options: RequestOptions,
    callback: (res: IncomingMessage) => void,
  ) => ClientRequest;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export type SafeFetchErrorCode =
  | "invalid_url"
  | "unsupported_host"
  | "blocked_address"
  | "invalid_redirect"
  | "too_many_redirects"
  | "unsupported_content_type"
  | "response_too_large"
  | "timeout"
  | "http_error"
  | "network_error";

export type ValidateFetchUrlResult =
  | { ok: true; url: URL }
  | { ok: false; code: "invalid_url" | "unsupported_host" | "blocked_address"; error: string };

const denylistedDomains = ["linkedin.com", "lnkd.in"] as const;
const blockedHostSuffixes = [".localhost", ".local", ".internal"] as const;
const singleLineControlPattern = /[\u0000-\u001F\u007F]/;

function normalizeHostname(rawHostname: string): string {
  const withoutBrackets =
    rawHostname.startsWith("[") && rawHostname.endsWith("]")
      ? rawHostname.slice(1, -1)
      : rawHostname;
  return withoutBrackets.toLowerCase().replace(/\.+$/, "");
}

function isDenylistedHost(hostname: string): boolean {
  return denylistedDomains.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );
}

function isBlockedHostname(hostname: string): boolean {
  if (hostname === "" || hostname === "localhost") {
    return true;
  }
  return blockedHostSuffixes.some((suffix) => hostname.endsWith(suffix));
}

/** Validates that a URL is HTTPS on port 443 without credentials, denylisted hosts, or restricted literal IPs. */
export function validateFetchUrl(raw: unknown): ValidateFetchUrlResult {
  if (typeof raw !== "string" || singleLineControlPattern.test(raw)) {
    return { ok: false, code: "invalid_url", error: "Please enter a valid HTTPS posting URL." };
  }

  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > maxSafeFetchUrlLength) {
    return { ok: false, code: "invalid_url", error: "Please enter a valid HTTPS posting URL." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "invalid_url", error: "Please enter a valid HTTPS posting URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, code: "invalid_url", error: "Only HTTPS posting URLs are supported." };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      code: "invalid_url",
      error: "URLs containing login credentials are not allowed.",
    };
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return {
      ok: false,
      code: "invalid_url",
      error: "Only standard HTTPS port 443 URLs are supported.",
    };
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (isDenylistedHost(hostname)) {
    return {
      ok: false,
      code: "unsupported_host",
      error:
        "This site cannot be imported automatically. Paste the posting text directly or use the employer's career-page link.",
    };
  }

  if (isBlockedHostname(hostname)) {
    return {
      ok: false,
      code: "blocked_address",
      error: "This URL points to a private or unsupported network address.",
    };
  }

  if (isIP(hostname) !== 0 && isRestrictedIp(hostname)) {
    return {
      ok: false,
      code: "blocked_address",
      error: "This URL points to a private or unsupported network address.",
    };
  }

  return { ok: true, url: parsed };
}

function parseIpv4Int(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function inIpv4Cidr(value: number, network: number, prefixLength: number): boolean {
  const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  return (value & mask) === (network & mask);
}

const restrictedIpv4Cidrs: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], // 0.0.0.0/8 "this network"
  [0x0a000000, 8], // 10.0.0.0/8 RFC 1918
  [0x64400000, 10], // 100.64.0.0/10 CGNAT (RFC 6598)
  [0x7f000000, 8], // 127.0.0.0/8 loopback
  [0xa9fe0000, 16], // 169.254.0.0/16 link-local & cloud metadata
  [0xac100000, 12], // 172.16.0.0/12 RFC 1918
  [0xc0000000, 24], // 192.0.0.0/24 IETF protocol assignments
  [0xc0000200, 24], // 192.0.2.0/24 TEST-NET-1
  [0xc0586300, 24], // 192.88.99.0/24 6to4 relay anycast
  [0xc0a80000, 16], // 192.168.0.0/16 RFC 1918
  [0xc6120000, 15], // 198.18.0.0/15 benchmarking
  [0xc6336400, 24], // 198.51.100.0/24 TEST-NET-2
  [0xcb007100, 24], // 203.0.113.0/24 TEST-NET-3
  [0xe0000000, 4], // 224.0.0.0/4 multicast
  [0xf0000000, 4], // 240.0.0.0/4 reserved & broadcast
];

function isRestrictedIpv4(address: string): boolean {
  const value = parseIpv4Int(address);
  if (value === null) {
    return true;
  }
  return restrictedIpv4Cidrs.some(([network, prefixLength]) =>
    inIpv4Cidr(value, network, prefixLength),
  );
}

function expandIpv6Hextets(rawAddress: string): number[] | null {
  let address = rawAddress.toLowerCase();
  const zoneIndex = address.indexOf("%");
  if (zoneIndex !== -1) {
    // Zone-scoped IPv6 addresses are non-global (e.g., fe80::1%eth0).
    return null;
  }

  // Handle dotted-quad tail such as ::ffff:127.0.0.1
  const lastColon = address.lastIndexOf(":");
  if (lastColon !== -1 && address.slice(lastColon + 1).includes(".")) {
    const tailInt = parseIpv4Int(address.slice(lastColon + 1));
    if (tailInt === null) {
      return null;
    }
    const hi = ((tailInt >>> 16) & 0xffff).toString(16);
    const lo = (tailInt & 0xffff).toString(16);
    address = `${address.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = address.split("::");
  if (halves.length > 2) {
    return null;
  }

  const parseGroups = (part: string): number[] | null => {
    if (part === "") {
      return [];
    }
    const groups = part.split(":");
    const result: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) {
        return null;
      }
      result.push(Number.parseInt(group, 16));
    }
    return result;
  };

  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    if (left === null || right === null) {
      return null;
    }
    const missing = 8 - left.length - right.length;
    if (missing < 1) {
      return null;
    }
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const groups = parseGroups(address);
  return groups !== null && groups.length === 8 ? groups : null;
}

function isRestrictedIpv6(address: string): boolean {
  const h = expandIpv6Hextets(address);
  if (h === null) {
    return true;
  }

  // Unspecified :: and loopback ::1
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] <= 1) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 -> validate embedded IPv4
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const embedded = `${h[6] >>> 8}.${h[6] & 0xff}.${h[7] >>> 8}.${h[7] & 0xff}`;
    return isRestrictedIpv4(embedded);
  }

  // IPv4-compatible ::/96, IPv4-translated ::ffff:0:0:0/96, NAT64 64:ff9b::/96 & 64:ff9b:1::/48
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return true;
  }
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    return true;
  }
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    return true;
  }

  // Discard prefix 100::/64
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) {
    return true;
  }

  // Teredo 2001:0000::/32, Orchid/Benchmark 2001:0002::/48, Documentation 2001:0db8::/32, 6to4 2002::/16
  if (h[0] === 0x2001 && (h[1] === 0x0000 || h[1] === 0x0db8 || (h[1] === 0x0002 && h[2] === 0))) {
    return true;
  }
  if (h[0] === 0x2002) {
    return true;
  }

  // ULA fc00::/7
  if ((h[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast ff00::/8
  if ((h[0] & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/** Returns true if the IP literal is invalid or belongs to a non-public/restricted IPv4 or IPv6 range. */
export function isRestrictedIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return isRestrictedIpv4(address);
  }
  if (family === 6) {
    return isRestrictedIpv6(address);
  }
  return true;
}

const defaultAddressResolver: SafeAddressResolver = (hostname) =>
  dnsPromises.lookup(hostname, { all: true, verbatim: true });

/** Creates a connect-time DNS lookup callback that validates every resolved IP before dialing. */
export function createSafeLookup(
  resolveAddresses: SafeAddressResolver = defaultAddressResolver,
): SafeLookupFunction {
  return (hostname, options, callback) => {
    const cleanHost = normalizeHostname(hostname);
    if (isBlockedHostname(cleanHost) || (isIP(cleanHost) !== 0 && isRestrictedIp(cleanHost))) {
      callback(new BlockedAddressError(), "");
      return;
    }

    resolveAddresses(cleanHost)
      .then((addresses) => {
        if (!Array.isArray(addresses) || addresses.length === 0) {
          callback(new BlockedAddressError("Hostname did not resolve to any address."), "");
          return;
        }
        for (const entry of addresses) {
          if (isRestrictedIp(entry.address)) {
            callback(new BlockedAddressError(), "");
            return;
          }
        }
        if (options.all) {
          callback(null, addresses);
          return;
        }
        callback(null, addresses[0].address, addresses[0].family);
      })
      .catch((error: unknown) => {
        if (error instanceof BlockedAddressError) {
          callback(error, "");
          return;
        }
        callback(error instanceof Error ? error : new Error("DNS lookup failed."), "");
      });
  };
}

const redirectStatusCodes = new Set([301, 302, 303, 307, 308]);
const allowedContentTypes = new Set(["text/html", "application/xhtml+xml"]);

type SingleHopResult =
  | { ok: true; kind: "response"; finalUrl: string; contentType: string; html: string }
  | { ok: true; kind: "redirect"; location: string }
  | { ok: false; code: SafeFetchErrorCode; error: string; httpStatus?: number };

function parseMediaType(rawHeader: string | string[] | undefined): string {
  const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof value !== "string") {
    return "";
  }
  return value.split(";", 1)[0].trim().toLowerCase();
}

function createDecoderStream(
  rawEncoding: string | string[] | undefined,
): Readable | null | "unsupported" {
  const value = Array.isArray(rawEncoding) ? rawEncoding[0] : rawEncoding;
  const encoding = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (encoding === "" || encoding === "identity") {
    return null;
  }
  if (encoding === "gzip" || encoding === "x-gzip") {
    return createGunzip();
  }
  if (encoding === "deflate") {
    return createInflate();
  }
  if (encoding === "br") {
    return createBrotliDecompress();
  }
  return "unsupported";
}

function fetchSingleHop(
  url: URL,
  lookup: SafeLookupFunction,
  requestImpl: NonNullable<SafeFetchOptions["requestImpl"]>,
  maxBytes: number,
  remainingMs: number,
): Promise<SingleHopResult> {
  if (remainingMs <= 0) {
    return Promise.resolve({
      ok: false,
      code: "timeout",
      error: "The posting page took too long to respond. Paste the posting text instead.",
    });
  }

  return new Promise<SingleHopResult>((resolve) => {
    let settled = false;
    let activeResponse: IncomingMessage | null = null;
    let decoder: Readable | null = null;

    const cleanupStreams = () => {
      if (decoder && !decoder.destroyed) {
        decoder.destroy();
      }
      if (activeResponse && !activeResponse.destroyed) {
        activeResponse.destroy();
      }
    };

    const finish = (result: SingleHopResult) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (!result.ok) {
          cleanupStreams();
        }
        resolve(result);
      }
    };

    const req = requestImpl(
      url,
      {
        method: "GET",
        lookup,
        rejectUnauthorized: true,
        agent: false,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "Accept-Encoding": "gzip, deflate, br",
          "User-Agent": "JobSearchApp/1.0 (+personal-posting-import)",
        },
      },
      (res) => {
        activeResponse = res;
        const status = res.statusCode ?? 0;

        if (redirectStatusCodes.has(status)) {
          const locationHeader = res.headers.location;
          const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
          res.destroy();
          if (typeof location !== "string" || location.trim() === "") {
            finish({
              ok: false,
              code: "invalid_redirect",
              error: "The posting link redirected to an invalid address. Paste the posting text instead.",
            });
            return;
          }
          finish({ ok: true, kind: "redirect", location: location.trim() });
          return;
        }

        if (status < 200 || status >= 300) {
          res.destroy();
          finish({
            ok: false,
            code: "http_error",
            httpStatus: status,
            error: `The posting page returned HTTP ${status}. Paste the posting text instead.`,
          });
          return;
        }

        const contentType = String(res.headers["content-type"] ?? "");
        const mediaType = parseMediaType(contentType);
        if (!allowedContentTypes.has(mediaType)) {
          res.destroy();
          finish({
            ok: false,
            code: "unsupported_content_type",
            error: "This link does not point to an HTML job posting page. Paste the posting text instead.",
          });
          return;
        }

        const rawLength = res.headers["content-length"];
        const lengthHeader = Array.isArray(rawLength) ? rawLength[0] : rawLength;
        if (typeof lengthHeader === "string" && /^\d+$/.test(lengthHeader.trim())) {
          if (Number(lengthHeader.trim()) > maxBytes) {
            res.destroy();
            finish({
              ok: false,
              code: "response_too_large",
              error: "This posting page exceeds the 5 MB limit. Paste the posting text instead.",
            });
            return;
          }
        }

        const decoderOrStatus = createDecoderStream(res.headers["content-encoding"]);
        if (decoderOrStatus === "unsupported") {
          res.destroy();
          finish({
            ok: false,
            code: "unsupported_content_type",
            error: "This posting page uses an unsupported encoding. Paste the posting text instead.",
          });
          return;
        }

        let wireBytes = 0;
        let decodedBytes = 0;
        const chunks: Buffer[] = [];

        const failTooLarge = () => {
          finish({
            ok: false,
            code: "response_too_large",
            error: "This posting page exceeds the 5 MB limit. Paste the posting text instead.",
          });
          req.destroy();
        };

        res.on("data", (chunk: Buffer) => {
          if (settled) {
            return;
          }
          wireBytes += chunk.length;
          if (wireBytes > maxBytes) {
            failTooLarge();
          }
        });

        res.on("error", () => {
          finish({
            ok: false,
            code: "network_error",
            error: "Could not read the posting page. Paste the posting text instead.",
          });
        });

        const outputStream: Readable = decoderOrStatus ?? res;
        if (decoderOrStatus) {
          decoder = decoderOrStatus;
          res.pipe(decoderOrStatus as unknown as NodeJS.WritableStream);
        }

        outputStream.on("data", (chunk: Buffer) => {
          if (settled) {
            return;
          }
          decodedBytes += chunk.length;
          if (decodedBytes > maxBytes) {
            failTooLarge();
            return;
          }
          chunks.push(chunk);
        });

        outputStream.on("end", () => {
          finish({
            ok: true,
            kind: "response",
            finalUrl: url.href,
            contentType,
            html: Buffer.concat(chunks).toString("utf8"),
          });
        });

        if (decoderOrStatus) {
          decoderOrStatus.on("error", () => {
            finish({
              ok: false,
              code: "network_error",
              error: "Could not decode the posting page. Paste the posting text instead.",
            });
          });
        }
      },
    );

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: "timeout",
        error: "The posting page took too long to respond. Paste the posting text instead.",
      });
      req.destroy();
    }, remainingMs);

    req.on("error", (error: unknown) => {
      if (error instanceof BlockedAddressError) {
        finish({
          ok: false,
          code: "blocked_address",
          error: "This URL points to a private or unsupported network address.",
        });
        return;
      }
      finish({
        ok: false,
        code: "network_error",
        error: "Could not fetch this posting URL. Paste the posting text instead.",
      });
    });

    req.end();
  });
}

/** Fetches an HTML posting page over HTTPS with connect-time SSRF protection and strict caps. Never logs raw HTML. */
export async function safeFetchHtml(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const initial = validateFetchUrl(rawUrl);
  if (!initial.ok) {
    return initial;
  }

  const lookup = createSafeLookup(options.resolveAddresses);
  const requestImpl = options.requestImpl ?? https.request;
  const maxRedirects = options.maxRedirects ?? defaultMaxSafeRedirects;
  const maxBytes = options.maxBytes ?? maxSafeFetchBytes;
  const deadlineMs = Date.now() + (options.timeoutMs ?? defaultSafeFetchTimeoutMs);

  let currentUrl = initial.url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const remainingMs = deadlineMs - Date.now();
    const step = await fetchSingleHop(currentUrl, lookup, requestImpl, maxBytes, remainingMs);
    if (!step.ok) {
      return step;
    }
    if (step.kind === "response") {
      return {
        ok: true,
        finalUrl: step.finalUrl,
        contentType: step.contentType,
        html: step.html,
      };
    }

    if (hop >= maxRedirects) {
      return {
        ok: false,
        code: "too_many_redirects",
        error: "This posting link redirected too many times. Paste the posting text instead.",
      };
    }

    let resolvedLocation: string;
    try {
      resolvedLocation = new URL(step.location, currentUrl).href;
    } catch {
      return {
        ok: false,
        code: "invalid_redirect",
        error: "The posting link redirected to an invalid address. Paste the posting text instead.",
      };
    }

    const next = validateFetchUrl(resolvedLocation);
    if (!next.ok) {
      if (next.code === "invalid_url") {
        return {
          ok: false,
          code: "invalid_redirect",
          error: "The posting link redirected to an unsupported URL. Paste the posting text instead.",
        };
      }
      return next;
    }
    currentUrl = next.url;
  }

  return {
    ok: false,
    code: "too_many_redirects",
    error: "This posting link redirected too many times. Paste the posting text instead.",
  };
}
