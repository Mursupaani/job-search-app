import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Worker } from "node:worker_threads";
import { applySecurityHeaders, logServerError, sendJson } from "./http-response.ts";
import { attachGracefulShutdown, handleHealth } from "./http-server.ts";
import {
  EXTRACTION_TIMEOUT_MS,
  MAX_PDF_BYTES,
  PdfExtractError,
  type PdfExtractResult,
  validatePdfBytes,
} from "./pdf-extract.ts";
import type { PdfExtractWorkerResponse } from "./pdf-extract-worker.ts";

const maxConcurrentJobs = 2;
const workerUrl = new URL("./pdf-extract-worker.ts", import.meta.url);

let activeJobs = 0;

async function readBinaryBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; body: Buffer } | { ok: false; status: 400 | 413; error: string }> {
  const contentLengthHeader = request.headers["content-length"];
  if (contentLengthHeader !== undefined) {
    const parsedLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0) {
      return { ok: false, status: 400, error: "Invalid Content-Length header." };
    }
    if (parsedLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Uploaded file exceeds the ${maxBytes / (1024 * 1024)} MB limit.`,
      };
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Uploaded file exceeds the ${maxBytes / (1024 * 1024)} MB limit.`,
      };
    }
    chunks.push(buf);
  }
  return { ok: true, body: Buffer.concat(chunks, total) };
}

function runPdfExtractionWorker(bytes: Buffer): Promise<PdfExtractResult> {
  return new Promise<PdfExtractResult>((resolve, reject) => {
    const workerData = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice();
    const worker = new Worker(workerUrl, {
      workerData,
      transferList: [workerData.buffer],
      resourceLimits: {
        maxOldGenerationSizeMb: 256,
        maxYoungGenerationSizeMb: 64,
      },
    });

    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      cb();
    };

    const timer = setTimeout(() => {
      void worker.terminate();
      finish(() => {
        reject(
          new PdfExtractError(
            "PDF_TIMEOUT",
            504,
            "PDF text extraction timed out. Please use the Paste CV text option instead.",
            "paste_cv_text",
          ),
        );
      });
    }, EXTRACTION_TIMEOUT_MS);
    timer.unref();

    worker.once("message", (msg: PdfExtractWorkerResponse) => {
      void worker.terminate();
      finish(() => {
        if (msg.ok) {
          resolve(msg.result);
        } else {
          reject(
            new PdfExtractError(
              msg.error.code,
              msg.error.status,
              msg.error.message,
              msg.error.fallback,
            ),
          );
        }
      });
    });

    worker.once("error", () => {
      void worker.terminate();
      finish(() => {
        reject(
          new PdfExtractError(
            "PDF_EXTRACTION_FAILED",
            422,
            "Could not read text from this PDF file. Please use the Paste CV text option instead.",
            "paste_cv_text",
          ),
        );
      });
    });

    worker.once("exit", (code) => {
      finish(() => {
        if (code !== 0) {
          reject(
            new PdfExtractError(
              "PDF_EXTRACTION_FAILED",
              422,
              "PDF processing stopped unexpectedly. Please use the Paste CV text option instead.",
              "paste_cv_text",
            ),
          );
        }
      });
    });
  });
}

async function handleExtractPdf(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return;
  }

  if (activeJobs >= maxConcurrentJobs) {
    sendJson(response, 503, {
      error: "Document sandbox is busy. Please try again shortly.",
      code: "SANDBOX_BUSY",
    });
    return;
  }

  activeJobs += 1;
  try {
    const bodyResult = await readBinaryBody(request, MAX_PDF_BYTES);
    if (!bodyResult.ok) {
      sendJson(response, bodyResult.status, {
        error: bodyResult.error,
        code: bodyResult.status === 413 ? "PDF_TOO_LARGE" : "PDF_INVALID",
      });
      return;
    }

    validatePdfBytes(bodyResult.body);
    const extracted = await runPdfExtractionWorker(bodyResult.body);
    sendJson(response, 200, extracted);
  } catch (error) {
    if (error instanceof PdfExtractError) {
      sendJson(response, error.status, {
        error: error.message,
        code: error.code,
        ...(error.fallback ? { fallback: error.fallback } : {}),
      });
      return;
    }
    logServerError("POST /extract/pdf", 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, {
        error: "Could not process PDF document.",
        code: "PDF_EXTRACTION_FAILED",
      });
    }
  } finally {
    activeJobs -= 1;
  }
}

/** Handles internal networkless document-sandbox routes (PDF extract now; Typst render in Slice 3). */
export function handleDocumentSandboxRequest(
  request: IncomingMessage,
  response: ServerResponse,
): void {
  applySecurityHeaders(response);
  const path = request.url?.split("?", 1)[0] ?? "";
  if (path === "/health") {
    handleHealth(request, response);
    return;
  }
  if (path === "/extract/pdf") {
    void handleExtractPdf(request, response);
    return;
  }
  response.writeHead(404).end();
}

if (import.meta.main) {
  const host = process.env.DOCUMENT_SANDBOX_HOST ?? "0.0.0.0";
  const rawPort = process.env.DOCUMENT_SANDBOX_PORT ?? "4100";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid DOCUMENT_SANDBOX_PORT: ${rawPort}`);
  }

  const server = createServer(handleDocumentSandboxRequest);
  attachGracefulShutdown(server);
  server.listen(port, host, () => {
    console.log(`Document sandbox listening at http://${host}:${port}`);
  });
}
