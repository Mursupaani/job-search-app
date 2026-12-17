import type { OutgoingHttpHeaders, ServerResponse } from "node:http";

const safeIdentifierPattern = /^[A-Za-z0-9_.-]{1,64}$/;

/** Standard defensive HTTP response headers applied across all server endpoints. */
export const securityHeaders: Readonly<Record<string, string>> = Object.freeze({
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
});

/** Sets all standard security headers on a response if not already present. */
export function applySecurityHeaders(response: ServerResponse): void {
  for (const [name, value] of Object.entries(securityHeaders)) {
    if (!response.hasHeader(name)) {
      response.setHeader(name, value);
    }
  }
}

/** Sends a JSON response with standard security headers and optional extra headers. */
export function sendJson(
  response: ServerResponse,
  status: number,
  body: object,
  extraHeaders?: OutgoingHttpHeaders,
): void {
  response.writeHead(status, {
    ...securityHeaders,
    "Content-Type": "application/json",
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

function readSafeIdentifier(error: object, field: "name" | "code"): string | null {
  if (!(field in error)) {
    return null;
  }
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" && safeIdentifierPattern.test(value) ? value : null;
}

/** Logs operational 500 metadata only, excluding error messages, stacks, credentials, and SQL values. */
export function logServerError(route: string, status: number, error: unknown): void {
  const name = typeof error === "object" && error !== null
    ? readSafeIdentifier(error, "name")
    : null;
  const code = typeof error === "object" && error !== null
    ? readSafeIdentifier(error, "code")
    : null;

  const parts = [
    "Server error",
    `route=${route}`,
    `status=${status}`,
    `name=${name ?? (code ? "Error" : "UnknownError")}`,
  ];
  if (code) {
    parts.push(`code=${code}`);
  }
  console.error(parts.join(" "));
}
