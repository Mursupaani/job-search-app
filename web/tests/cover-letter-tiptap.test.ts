import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blocksToTipTapDoc,
  coverLetterToPlainText,
  sanitizeLinkUrl,
  tipTapDocToBlocks,
  type CoverLetterBlock,
} from "../src/cover-letter-tiptap.ts";

describe("cover-letter TipTap AST round-trip", () => {
  it("preserves literal #, $, bold/italic, run styles, lists, and valid links", () => {
    const blocks: CoverLetterBlock[] = [
      {
        type: "paragraph",
        align: "justify",
        indentLevel: 1,
        spaceAfterPt: 12,
        runs: [
          { text: "Budget grew from $10k to $50k (#1 team) in ", bold: true },
          { text: "Helsinki", italic: true, colorHex: "#1F4E79", fontFamily: "serif", fontSizePt: 11 },
          { text: " — see " },
          { text: "portfolio", linkUrl: "https://example.com/demo" },
        ],
      },
      {
        type: "bullet_list",
        items: [[{ text: "Built C# & TypeScript APIs" }], [{ text: "Maintained PostgreSQL schemas" }]],
        spaceAfterPt: 8,
      },
      {
        type: "numbered_list",
        items: [[{ text: "First milestone" }], [{ text: "Second milestone" }]],
        spaceAfterPt: 8,
      },
    ];

    const doc = blocksToTipTapDoc(blocks);
    const roundTripped = tipTapDocToBlocks(doc);

    assert.equal(roundTripped.length, 3);
    assert.equal(roundTripped[0]?.type, "paragraph");
    if (roundTripped[0]?.type === "paragraph") {
      assert.equal(roundTripped[0].align, "justify");
      assert.equal(roundTripped[0].indentLevel, 1);
      assert.equal(roundTripped[0].spaceAfterPt, 12);
      assert.equal(roundTripped[0].runs[0]?.text, "Budget grew from $10k to $50k (#1 team) in ");
      assert.equal(roundTripped[0].runs[0]?.bold, true);
      assert.equal(roundTripped[0].runs[1]?.colorHex, "#1f4e79");
      assert.equal(roundTripped[0].runs[1]?.fontFamily, "serif");
      assert.equal(roundTripped[0].runs[1]?.fontSizePt, 11);
      assert.equal(roundTripped[0].runs[3]?.linkUrl, "https://example.com/demo");
    }
    assert.equal(roundTripped[1]?.type, "bullet_list");
    assert.equal(roundTripped[2]?.type, "numbered_list");
  });

  it("disarms dangerous link schemes", () => {
    assert.equal(sanitizeLinkUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeLinkUrl("data:text/html,hi"), null);
    assert.equal(sanitizeLinkUrl("https://example.com/ok"), "https://example.com/ok");
    assert.equal(sanitizeLinkUrl("mailto:aino@example.com"), "mailto:aino@example.com");

    const doc = blocksToTipTapDoc([
      {
        type: "paragraph",
        runs: [{ text: "bad", linkUrl: "javascript:alert(1)" }],
      },
    ]);
    const roundTripped = tipTapDocToBlocks(doc);
    assert.equal(roundTripped[0]?.type === "paragraph" ? roundTripped[0].runs[0]?.linkUrl : undefined, undefined);
  });

  it("renders readable plain text for Copy letter with paragraph breaks and list markers", () => {
    const text = coverLetterToPlainText({
      dateText: "2026-12-23",
      recipientLines: ["Hiring Team", "Northwind Example Oy"],
      subject: "Application: Senior Engineer (#42)",
      blocks: [
        { type: "paragraph", runs: [{ text: "Hello, I reduced cost by $2,500/mo." }] },
        {
          type: "bullet_list",
          items: [[{ text: "Item A" }], [{ text: "Item B" }]],
        },
        {
          type: "numbered_list",
          items: [[{ text: "Step one" }], [{ text: "Step two" }]],
        },
      ],
    });

    assert.match(text, /2026-12-23\n\nHiring Team\nNorthwind Example Oy\n\nApplication: Senior Engineer \(#42\)/);
    assert.match(text, /Hello, I reduced cost by \$2,500\/mo\./);
    assert.match(text, /• Item A\n• Item B/);
    assert.match(text, /1\. Step one\n2\. Step two/);
  });
});
