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
import {
  MAX_RENDER_REQUEST_BYTES,
  renderTypstToPdf,
  TypstRenderError,
} from "./typst-render.ts";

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

async function handleRenderPdf(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return;
  }

  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    sendJson(response, 415, {
      error: "Expected application/json request body.",
      code: "TYPST_UNSUPPORTED_MEDIA_TYPE",
    });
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
    const bodyResult = await readBinaryBody(request, MAX_RENDER_REQUEST_BYTES);
    if (!bodyResult.ok) {
      sendJson(response, bodyResult.status, {
        error: bodyResult.error,
        code: bodyResult.status === 413 ? "TYPST_REQUEST_TOO_LARGE" : "TYPST_INVALID_REQUEST",
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyResult.body.toString("utf8"));
    } catch {
      sendJson(response, 400, {
        error: "Request body must be valid JSON.",
        code: "TYPST_INVALID_REQUEST",
      });
      return;
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      sendJson(response, 400, {
        error: "Request body must be a JSON object.",
        code: "TYPST_INVALID_REQUEST",
      });
      return;
    }

    const record = parsed as Record<string, unknown>;
    if (typeof record.typstSource !== "string") {
      sendJson(response, 400, {
        error: "typstSource must be a string.",
        code: "TYPST_INVALID_SOURCE",
      });
      return;
    }

    let photo: { filename: string; bytes: Buffer } | undefined;
    if (record.photo !== undefined && record.photo !== null) {
      if (typeof record.photo !== "object" || Array.isArray(record.photo)) {
        sendJson(response, 400, {
          error: "photo must be an object with filename and dataBase64.",
          code: "PHOTO_INVALID",
        });
        return;
      }
      const photoObj = record.photo as Record<string, unknown>;
      if (typeof photoObj.filename !== "string" || typeof photoObj.dataBase64 !== "string") {
        sendJson(response, 400, {
          error: "photo must include string filename and dataBase64.",
          code: "PHOTO_INVALID",
        });
        return;
      }
      photo = {
        filename: photoObj.filename,
        bytes: Buffer.from(photoObj.dataBase64, "base64"),
      };
    }

    const pdfBytes = await renderTypstToPdf({
      typstSource: record.typstSource,
      ...(photo ? { photo } : {}),
    });

    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": "application/pdf",
      "Content-Length": String(pdfBytes.length),
    });
    response.end(pdfBytes);
  } catch (error) {
    if (error instanceof TypstRenderError) {
      sendJson(response, error.status, {
        error: error.message,
        code: error.code,
      });
      return;
    }
    logServerError("POST /render/pdf", 500, error);
    if (!response.destroyed && !response.headersSent) {
      sendJson(response, 500, {
        error: "Could not render PDF document.",
        code: "TYPST_COMPILE_FAILED",
      });
    }
  } finally {
    activeJobs -= 1;
  }
}

/** Handles internal networkless document-sandbox routes (PDF extraction and Typst rendering). */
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
  if (path === "/render/pdf") {
    void handleRenderPdf(request, response);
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
