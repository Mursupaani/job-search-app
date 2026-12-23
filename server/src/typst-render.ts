import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const MAX_TYPST_SOURCE_BYTES = 512 * 1024;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTO_DIMENSION = 4096;
export const MAX_RENDER_REQUEST_BYTES = 8 * 1024 * 1024;
export const MAX_OUTPUT_PDF_BYTES = 10 * 1024 * 1024;
export const RENDER_TIMEOUT_MS = 10_000;

const defaultTypstBin = "/usr/local/bin/typst";
const defaultFontDir = "/opt/typst-fonts";
const pdfMagic = Buffer.from("%PDF-", "ascii");
const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegMagic = Buffer.from([0xff, 0xd8, 0xff]);
const maxExecBufferBytes = 256 * 1024;

export class TypstRenderError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "TypstRenderError";
    this.code = code;
    this.status = status;
  }
}

export interface ValidatedPhotoAsset {
  filename: "photo.png" | "photo.jpg";
  bytes: Buffer;
  width: number;
  height: number;
}

export interface RenderTypstInput {
  typstSource: string;
  photo?: {
    filename: string;
    bytes: Buffer;
  };
}

function readPngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24) {
    return null;
  }
  if (!bytes.subarray(0, pngMagic.length).equals(pngMagic)) {
    return null;
  }
  const chunkType = bytes.subarray(12, 16).toString("ascii");
  if (chunkType !== "IHDR") {
    return null;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width === 0 || height === 0) {
    return null;
  }
  return { width, height };
}

function readJpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || !bytes.subarray(0, jpegMagic.length).equals(jpegMagic)) {
    return null;
  }
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      return null;
    }
    const marker = bytes[offset];
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      return null;
    }
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      return null;
    }
    // SOF0, SOF1, SOF2 (baseline, extended sequential, progressive)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segmentLength < 7) {
        return null;
      }
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      if (width === 0 || height === 0) {
        return null;
      }
      return { width, height };
    }
    offset += segmentLength;
  }
  return null;
}

/** Validates an optional CV photo by strict filename allowlist, byte cap, magic bytes, and pixel dimensions. */
export function validatePhotoAsset(filename: string, bytes: Buffer): ValidatedPhotoAsset {
  if (filename !== "photo.png" && filename !== "photo.jpg") {
    throw new TypstRenderError(
      "PHOTO_INVALID",
      422,
      "Photo filename must be photo.png or photo.jpg.",
    );
  }
  if (bytes.length === 0) {
    throw new TypstRenderError("PHOTO_INVALID", 422, "Photo data is empty.");
  }
  if (bytes.length > MAX_PHOTO_BYTES) {
    throw new TypstRenderError(
      "PHOTO_TOO_LARGE",
      413,
      `Photo exceeds the ${MAX_PHOTO_BYTES / (1024 * 1024)} MB limit.`,
    );
  }

  const dims = filename === "photo.png" ? readPngDimensions(bytes) : readJpegDimensions(bytes);
  if (!dims) {
    throw new TypstRenderError(
      "PHOTO_INVALID",
      422,
      "Photo content does not match a valid PNG or JPEG image.",
    );
  }
  if (dims.width > MAX_PHOTO_DIMENSION || dims.height > MAX_PHOTO_DIMENSION) {
    throw new TypstRenderError(
      "PHOTO_DIMENSIONS_EXCEEDED",
      422,
      `Photo dimensions exceed ${MAX_PHOTO_DIMENSION}x${MAX_PHOTO_DIMENSION} pixels.`,
    );
  }
  return { filename, bytes, width: dims.width, height: dims.height };
}

function validateTypstSource(typstSource: string): Buffer {
  if (typeof typstSource !== "string" || typstSource.trim().length === 0) {
    throw new TypstRenderError("TYPST_INVALID_SOURCE", 422, "Typst source cannot be empty.");
  }
  if (typstSource.includes("\0")) {
    throw new TypstRenderError("TYPST_INVALID_SOURCE", 422, "Typst source contains invalid NUL bytes.");
  }
  const sourceBytes = Buffer.from(typstSource, "utf8");
  if (sourceBytes.length > MAX_TYPST_SOURCE_BYTES) {
    throw new TypstRenderError(
      "TYPST_SOURCE_TOO_LARGE",
      413,
      `Typst source exceeds the ${MAX_TYPST_SOURCE_BYTES / 1024} KiB limit.`,
    );
  }
  return sourceBytes;
}

function runTypstCompile(
  typstBin: string,
  fontDir: string,
  jobDir: string,
  mainPath: string,
  outPath: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    execFile(
      typstBin,
      [
        "compile",
        "--root",
        jobDir,
        "--ignore-system-fonts",
        "--font-path",
        fontDir,
        "--format",
        "pdf",
        mainPath,
        outPath,
      ],
      {
        cwd: jobDir,
        timeout: RENDER_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: maxExecBufferBytes,
        windowsHide: true,
        env: {
          PATH: "/usr/local/bin:/usr/bin:/bin",
          HOME: jobDir,
          TMPDIR: jobDir,
          TZ: "UTC",
          TYPST_PACKAGE_CACHE_PATH: path.join(jobDir, ".empty-cache"),
        },
      },
      (error) => {
        if (!error) {
          resolve();
          return;
        }
        const errInfo = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
        if (errInfo.killed || errInfo.signal === "SIGKILL" || errInfo.code === "ETIMEDOUT") {
          reject(
            new TypstRenderError(
              "TYPST_TIMEOUT",
              504,
              "PDF rendering timed out.",
            ),
          );
          return;
        }
        if (errInfo.code === "ENOENT") {
          reject(
            new TypstRenderError(
              "TYPST_UNAVAILABLE",
              503,
              "Typst compiler is unavailable in the sandbox.",
            ),
          );
          return;
        }
        // Do not surface raw Typst stderr or internal /tmp paths.
        reject(
          new TypstRenderError(
            "TYPST_COMPILE_FAILED",
            422,
            "Could not compile Typst document to PDF.",
          ),
        );
      },
    );
  });
}

/** Compiles standalone Typst source (and optional validated photo) inside a dedicated ephemeral `--root`. */
export async function renderTypstToPdf(input: RenderTypstInput): Promise<Buffer> {
  const sourceBytes = validateTypstSource(input.typstSource);
  const validatedPhoto = input.photo
    ? validatePhotoAsset(input.photo.filename, input.photo.bytes)
    : null;

  const typstBin = process.env.TYPST_BIN?.trim() || defaultTypstBin;
  const fontDir = process.env.TYPST_FONT_DIR?.trim() || defaultFontDir;

  const jobDir = await mkdtemp(path.join(os.tmpdir(), "typst-render-"));
  const mainPath = path.join(jobDir, "main.typ");
  const outPath = path.join(jobDir, "output.pdf");

  try {
    await writeFile(mainPath, sourceBytes, { mode: 0o600 });
    if (validatedPhoto) {
      await writeFile(path.join(jobDir, validatedPhoto.filename), validatedPhoto.bytes, { mode: 0o600 });
    }

    await runTypstCompile(typstBin, fontDir, jobDir, mainPath, outPath);

    const outStats = await stat(outPath);
    if (outStats.size <= 0) {
      throw new TypstRenderError("TYPST_COMPILE_FAILED", 422, "Typst produced an empty PDF.");
    }
    if (outStats.size > MAX_OUTPUT_PDF_BYTES) {
      throw new TypstRenderError(
        "TYPST_OUTPUT_TOO_LARGE",
        413,
        `Rendered PDF exceeds the ${MAX_OUTPUT_PDF_BYTES / (1024 * 1024)} MB limit.`,
      );
    }

    const pdfBytes = await readFile(outPath);
    if (!pdfBytes.subarray(0, pdfMagic.length).equals(pdfMagic)) {
      throw new TypstRenderError("TYPST_COMPILE_FAILED", 422, "Typst produced invalid PDF output.");
    }
    return pdfBytes;
  } finally {
    await rm(jobDir, { recursive: true, force: true });
  }
}
