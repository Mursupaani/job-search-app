import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";

interface WebAsset {
  body: Buffer;
  contentType: string;
  isHtml: boolean;
}

const webCsp =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const assetContentTypes = new Map<string, string>([
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
]);

function loadWebAssets(): Map<string, WebAsset> {
  const distDir = new URL("../web-dist/", import.meta.url);
  const assets = new Map<string, WebAsset>();
  assets.set("/", {
    body: readFileSync(new URL("index.html", distDir)),
    contentType: "text/html; charset=utf-8",
    isHtml: true,
  });

  const assetsDir = new URL("assets/", distDir);
  for (const entry of readdirSync(assetsDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const dotIndex = entry.name.lastIndexOf(".");
    const extension = dotIndex >= 0 ? entry.name.slice(dotIndex).toLowerCase() : "";
    const contentType = assetContentTypes.get(extension);
    if (!contentType) {
      continue;
    }
    assets.set(`/assets/${entry.name}`, {
      body: readFileSync(new URL(entry.name, assetsDir)),
      contentType,
      isHtml: false,
    });
  }

  return assets;
}

const webAssets = loadWebAssets();

/** Serves the built React shell at `/` and allowlisted `/assets/*` files under a strict CSP. */
export function handleWebAppRequest(
  request: IncomingMessage,
  response: ServerResponse,
): boolean {
  const path = request.url?.split("?", 1)[0] ?? "";
  const asset = webAssets.get(path);
  if (!asset) {
    return false;
  }

  if (request.method !== "GET") {
    response.writeHead(405, {
      Allow: "GET",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    }).end();
    return true;
  }

  const headers: OutgoingHttpHeaders = {
    "Cache-Control": "no-store",
    "Content-Type": asset.contentType,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
  if (asset.isHtml) {
    headers["Content-Security-Policy"] = webCsp;
  }

  response.writeHead(200, headers);
  response.end(asset.body);
  return true;
}
