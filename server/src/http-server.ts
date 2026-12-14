import { readFileSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";

export const handleHealth: RequestListener = (request, response) => {
  const path = request.url?.split("?", 1)[0];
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
};

export function startHttpsServer(handleRequest: RequestListener): void {
  const host = process.env.HTTPS_HOST ?? "127.0.0.1";
  const port = 3000;
  const { HTTPS_CERT_FILE, HTTPS_KEY_FILE } = process.env;
  if (!HTTPS_CERT_FILE || !HTTPS_KEY_FILE) {
    throw new Error("Set HTTPS_CERT_FILE and HTTPS_KEY_FILE before starting the server.");
  }

  const server = createServer({
    cert: readFileSync(HTTPS_CERT_FILE),
    key: readFileSync(HTTPS_KEY_FILE),
  }, handleRequest);

  server.listen(port, host, () => {
    console.log(`Listening at https://${host}:${port}`);
  });
}

if (import.meta.main) {
  startHttpsServer(handleHealth);
}
