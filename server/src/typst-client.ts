const renderTimeoutMs = 15_000;
const maxOutputPdfBytes = 10 * 1024 * 1024;
const pdfMagic = Buffer.from("%PDF-", "ascii");

export class TypstSandboxClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "TypstSandboxClientError";
    this.code = code;
    this.status = status;
  }
}

export interface RenderPdfRequest {
  typstSource: string;
  photo?: {
    filename: "photo.png" | "photo.jpg";
    bytes: Buffer;
  };
}

function getSandboxRenderUrl(): string {
  const base = process.env.DOCUMENT_SANDBOX_URL?.trim();
  if (!base) {
    throw new TypstSandboxClientError(
      "SANDBOX_UNAVAILABLE",
      503,
      "Document rendering sandbox is not configured.",
    );
  }
  return `${base.replace(/\/+$/, "")}/render/pdf`;
}

/** Sends standalone `.typ` source (and optional photo bytes) to the networkless sandbox for PDF rendering. */
export async function renderPdfInSandbox(request: RenderPdfRequest): Promise<Buffer> {
  const url = getSandboxRenderUrl();
  const payload: {
    typstSource: string;
    photo?: { filename: string; dataBase64: string };
  } = {
    typstSource: request.typstSource,
  };
  if (request.photo) {
    payload.photo = {
      filename: request.photo.filename,
      dataBase64: request.photo.bytes.toString("base64"),
    };
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(renderTimeoutMs),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new TypstSandboxClientError(
      isTimeout ? "TYPST_TIMEOUT" : "SANDBOX_UNAVAILABLE",
      isTimeout ? 504 : 503,
      isTimeout
        ? "Document rendering timed out."
        : "Document rendering sandbox is unavailable.",
    );
  }

  if (!response.ok) {
    let code = "TYPST_COMPILE_FAILED";
    let message = "Could not render PDF document.";
    try {
      const body = (await response.json()) as { code?: unknown; error?: unknown };
      if (typeof body.code === "string") {
        code = body.code;
      }
      if (typeof body.error === "string") {
        message = body.error;
      }
    } catch {
      // Keep generic message when error body is not JSON.
    }
    throw new TypstSandboxClientError(code, response.status, message);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/pdf")) {
    throw new TypstSandboxClientError(
      "TYPST_INVALID_OUTPUT",
      502,
      "Document sandbox returned an unexpected response type.",
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const pdfBytes = Buffer.from(arrayBuffer);
  if (pdfBytes.length === 0 || pdfBytes.length > maxOutputPdfBytes) {
    throw new TypstSandboxClientError(
      "TYPST_OUTPUT_TOO_LARGE",
      502,
      "Rendered PDF exceeded the allowed size limit.",
    );
  }
  if (!pdfBytes.subarray(0, pdfMagic.length).equals(pdfMagic)) {
    throw new TypstSandboxClientError(
      "TYPST_INVALID_OUTPUT",
      502,
      "Document sandbox returned invalid PDF bytes.",
    );
  }
  return pdfBytes;
}
