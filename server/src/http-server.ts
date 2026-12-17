import { readFileSync } from "node:fs";
import type { RequestListener, Server as HttpServer } from "node:http";
import { createServer, type Server as HttpsServer } from "node:https";
import { applySecurityHeaders, sendJson } from "./http-response.ts";

export interface StartHttpsServerOptions {
  onShutdown?: () => Promise<void> | void;
  shutdownTimeoutMs?: number;
}

export interface GracefulShutdownOptions extends StartHttpsServerOptions {
  exit?: (code: number) => void;
}

export interface GracefulShutdownHandle {
  shutdown: () => Promise<void>;
  dispose: () => void;
}

export const handleHealth: RequestListener = (request, response) => {
  applySecurityHeaders(response);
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

  sendJson(response, 200, { status: "ok" });
};

/** Attaches idempotent SIGTERM/SIGINT draining to an HTTP or HTTPS server. */
export function attachGracefulShutdown(
  server: HttpServer | HttpsServer,
  options: GracefulShutdownOptions = {},
): GracefulShutdownHandle {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 10_000;
  let shutdownPromise: Promise<void> | null = null;
  let exited = false;

  const exitOnce = (code: number) => {
    if (!exited) {
      exited = true;
      exit(code);
    }
  };

  const onSignal = () => {
    void shutdown();
  };

  const dispose = () => {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  };

  const shutdown = (): Promise<void> => {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

    dispose();
    shutdownPromise = (async () => {
      const timer = setTimeout(() => {
        console.error("Timed out waiting for server shutdown");
        server.closeAllConnections();
        exitOnce(1);
      }, shutdownTimeoutMs);
      timer.unref();

      let exitCode = 0;
      try {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          });
        });
        await options.onShutdown?.();
      } catch (error) {
        exitCode = 1;
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.error(`Server shutdown failed (${errorName})`);
      } finally {
        clearTimeout(timer);
      }

      exitOnce(exitCode);
    })();

    return shutdownPromise;
  };

  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  return { shutdown, dispose };
}

export function startHttpsServer(
  handleRequest: RequestListener,
  options: StartHttpsServerOptions = {},
): HttpsServer {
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

  attachGracefulShutdown(server, options);

  server.listen(port, host, () => {
    console.log(`Listening at https://${host}:${port}`);
  });

  return server;
}

if (import.meta.main) {
  startHttpsServer(handleHealth);
}
