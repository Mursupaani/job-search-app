import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { checkCredentials } from "./auth-check.ts";

const host = process.env.HTTPS_HOST ?? "127.0.0.1";
const port = 3000;

const { HTTPS_CERT_FILE, HTTPS_KEY_FILE } = process.env;
if (!HTTPS_CERT_FILE || !HTTPS_KEY_FILE) {
  throw new Error("Set HTTPS_CERT_FILE and HTTPS_KEY_FILE before starting the server.");
}

const tlsOptions = {
  cert: readFileSync(HTTPS_CERT_FILE),
  key: readFileSync(HTTPS_KEY_FILE),
};

const browserExercise = new Map([
  ["/auth/check-form", { file: "auth-check-form.html", type: "text/html" }],
  ["/auth/check-form.js", { file: "auth-check-form.js", type: "text/javascript" }],
]);

const server = createServer(tlsOptions, (request, response) => {
  const path = request.url?.split("?", 1)[0];
  const asset = browserExercise.get(path ?? "");
  if (asset && process.env.LOCAL_AUTH_CHECK === "1") {
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
      "Content-Type": `${asset.type}; charset=utf-8`,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(readFileSync(new URL(asset.file, import.meta.url)));
    return;
  }
  if (path === "/auth/check" && process.env.LOCAL_AUTH_CHECK === "1") {
    void checkCredentials(request, response);
    return;
  }

  if (path !== "/health") {
    response.statusCode = 404;
    response.end();
    return;
  }

  if (request.method !== "GET") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET");
    response.end();
    return;
  }

  response.statusCode = 200;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ status: "ok" }));
});

server.listen(port, host, () => {
  console.log(`Listening at https://${host}:${port}`);
});
