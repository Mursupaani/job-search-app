import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCoverLetterTypstSource,
  buildCvTypstSource,
  escapeTypstString,
  resolveTypstFontFamily,
  sanitizeTypstLinkUrl,
  validateTypstColorHex,
  validateTypstFontSizePt,
} from "../src/typst-templates.ts";
import { validatePhotoAsset } from "../src/typst-render.ts";

// Minimal valid 1x1 PNG bytes with IHDR dimensions.
function makePngBytes(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

// Minimal JPEG header with SOF0 dimensions.
function makeJpegHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(20);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4); // segment length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3; // components
  return buf;
}

test("escapeTypstString neutralizes control chars, quotes, backslashes, and keeps literal # and $", () => {
  assert.equal(escapeTypstString('Price $100 #tag "quoted" \\ path'), '"Price $100 #tag \\"quoted\\" \\\\ path"');
  assert.equal(escapeTypstString("line1\r\nline2\ttab\u0000\u0007"), '"line1\\nline2\\ttab"');
  assert.equal(escapeTypstString("Äiti Öljy Åland"), '"Äiti Öljy Åland"');
});

test("sanitizeTypstLinkUrl allows https, http, and mailto only", () => {
  assert.equal(sanitizeTypstLinkUrl("https://example.test/cv?a=1"), "https://example.test/cv?a=1");
  assert.equal(sanitizeTypstLinkUrl("http://example.test"), "http://example.test/");
  assert.equal(sanitizeTypstLinkUrl("mailto:aino@example.test"), "mailto:aino@example.test");
  assert.equal(sanitizeTypstLinkUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeTypstLinkUrl("data:text/html,hi"), null);
  assert.equal(sanitizeTypstLinkUrl("file:///etc/passwd"), null);
  assert.equal(sanitizeTypstLinkUrl("https://example.test/\nfoo"), null);
  assert.equal(sanitizeTypstLinkUrl("mailto:not-an-email"), null);
  assert.equal(sanitizeTypstLinkUrl(""), null);
});

test("style validators enforce allowlists and bounds", () => {
  assert.equal(resolveTypstFontFamily(undefined), "Liberation Sans");
  assert.equal(resolveTypstFontFamily("serif"), "Liberation Serif");
  assert.equal(resolveTypstFontFamily("mono"), "Liberation Mono");
  assert.throws(() => resolveTypstFontFamily("comic-sans" as "sans"));

  assert.equal(validateTypstColorHex("#1F4E79", "#000000"), "#1f4e79");
  assert.throws(() => validateTypstColorHex('red"); #read("/etc/passwd', "#000000"));

  assert.equal(validateTypstFontSizePt(11.5, 10), 11.5);
  assert.throws(() => validateTypstFontSizePt(4, 10));
  assert.throws(() => validateTypstFontSizePt(40, 10));
  assert.throws(() => validateTypstFontSizePt(Number.NaN, 10));
});

test("buildCvTypstSource builds standalone CV with escaped fields and validates photo filename", () => {
  const source = buildCvTypstSource({
    language: "fi",
    fullName: "Aino Esimerkki",
    headline: "Senior TypeScript #1",
    location: "Helsinki, Finland",
    email: "aino@example.test",
    phone: "+358 40 000 0000",
    links: [
      { label: "Portfolio", url: "https://example.test/aino" },
      { label: "Unsafe", url: "javascript:alert(1)" },
    ],
    photoFilename: "photo.png",
    summary: "Built systems saving $500k/year #impact",
    experience: [
      {
        title: "Lead Developer",
        organization: "Kallio Software Example Oy",
        period: "2022–2026",
        location: "Helsinki",
        bullets: ["Shipped APIs with #read(\"/etc/passwd\") literal text."],
      },
    ],
    skills: ["TypeScript", "PostgreSQL"],
    education: [{ degree: "M.Sc.", institution: "Example University", period: "2018" }],
    languages: [{ language: "Finnish", proficiency: "native" }],
  });

  assert.ok(source.includes('"Työkokemus"'));
  assert.ok(source.includes('#image("photo.png"'));
  assert.ok(source.includes('#link("https://example.test/aino")'));
  assert.ok(!source.includes("javascript:alert"));
  assert.ok(source.includes('#"Built systems saving $500k/year #impact"'));
  assert.ok(source.includes('#"Shipped APIs with #read(\\"/etc/passwd\\") literal text."'));

  assert.throws(() =>
    buildCvTypstSource({
      language: "en",
      fullName: "Aino",
      photoFilename: "../etc/passwd",
      experience: [],
      skills: [],
      education: [],
      languages: [],
    }),
  );
});

test("buildCoverLetterTypstSource supports formatting, lists, literal characters, and link allowlisting", () => {
  const source = buildCoverLetterTypstSource({
    language: "en",
    senderName: "Aino Esimerkki",
    senderEmail: "aino@example.test",
    dateText: "2026-12-23",
    recipientLines: ["Hiring Team", "Example Oy"],
    subject: "Application: Role #42 ($100k)",
    blocks: [
      {
        type: "paragraph",
        align: "justify",
        indentLevel: 1,
        spaceAfterPt: 10,
        runs: [
          { text: "Hello ", bold: true },
          { text: "#world $100 ", italic: true, fontFamily: "serif", fontSizePt: 11, colorHex: "#123456" },
          { text: "safe link", linkUrl: "https://example.test/demo" },
          { text: " unsafe link", linkUrl: "javascript:void(0)" },
        ],
      },
      {
        type: "bullet_list",
        items: [[{ text: "First bullet with #hash" }], [{ text: "Second bullet with $dollar" }]],
      },
      {
        type: "numbered_list",
        items: [[{ text: "Step one" }], [{ text: "Step two" }]],
      },
    ],
  });

  assert.ok(source.includes('#link("https://example.test/demo")'));
  assert.ok(!source.includes("javascript:void"));
  assert.ok(source.includes("#list("));
  assert.ok(source.includes("#enum("));
  assert.ok(source.includes('#"#world $100 "'));
  assert.ok(!source.includes("#image("));
});

test("validatePhotoAsset enforces filename, magic bytes, and dimension limits", () => {
  const validPng = validatePhotoAsset("photo.png", makePngBytes(120, 140));
  assert.equal(validPng.width, 120);
  assert.equal(validPng.height, 140);

  const validJpeg = validatePhotoAsset("photo.jpg", makeJpegHeader(640, 480));
  assert.equal(validJpeg.width, 640);
  assert.equal(validJpeg.height, 480);

  assert.throws(() => validatePhotoAsset("../evil.png", makePngBytes(10, 10)), /photo\.png or photo\.jpg/);
  assert.throws(() => validatePhotoAsset("photo.png", makeJpegHeader(10, 10)), /valid PNG or JPEG/);
  assert.throws(() => validatePhotoAsset("photo.jpg", makePngBytes(10, 10)), /valid PNG or JPEG/);
  assert.throws(() => validatePhotoAsset("photo.png", makePngBytes(5000, 100)), /4096x4096/);
  assert.throws(() => validatePhotoAsset("photo.png", Buffer.alloc(0)), /empty/);
});
