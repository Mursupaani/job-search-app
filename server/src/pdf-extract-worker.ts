import { parentPort, workerData } from "node:worker_threads";
import {
  extractPdfText,
  PdfExtractError,
  type PdfExtractErrorCode,
  type PdfExtractErrorStatus,
  type PdfExtractResult,
} from "./pdf-extract.ts";

export type PdfExtractWorkerResponse =
  | { ok: true; result: PdfExtractResult }
  | {
      ok: false;
      error: {
        code: PdfExtractErrorCode;
        status: PdfExtractErrorStatus;
        message: string;
        fallback?: "paste_cv_text";
      };
    };

async function run(): Promise<void> {
  if (!parentPort) {
    return;
  }
  try {
    const bytes = workerData instanceof Uint8Array
      ? Buffer.from(workerData.buffer, workerData.byteOffset, workerData.byteLength)
      : Buffer.alloc(0);
    const result = await extractPdfText(bytes);
    const response: PdfExtractWorkerResponse = { ok: true, result };
    parentPort.postMessage(response);
  } catch (error) {
    if (error instanceof PdfExtractError) {
      const response: PdfExtractWorkerResponse = {
        ok: false,
        error: {
          code: error.code,
          status: error.status,
          message: error.message,
          ...(error.fallback ? { fallback: error.fallback } : {}),
        },
      };
      parentPort.postMessage(response);
      return;
    }
    const response: PdfExtractWorkerResponse = {
      ok: false,
      error: {
        code: "PDF_EXTRACTION_FAILED",
        status: 422,
        message: "Could not read text from this PDF file. Please use the Paste CV text option instead.",
        fallback: "paste_cv_text",
      },
    };
    parentPort.postMessage(response);
  }
}

void run();
