import { PDFDocument, PDFPage, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARGIN, Writer } from "./writer";

afterEach(() => vi.restoreAllMocks());

async function measure() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  return (t: string, size: number) => font.widthOfTextAtSize(t, size);
}

describe("Writer.wrap", () => {
  it("fits every line to the width and loses no character", async () => {
    const { w } = await Writer.create("t");
    const width = await measure();
    // A fixed pseudo-random mix of words, long words and spaces.
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const alphabet = "WMiil .,abcdefgh  ";
    for (let n = 0; n < 50; n++) {
      const text = Array.from(
        { length: 1 + Math.floor(rand() * 600) },
        () => alphabet[Math.floor(rand() * alphabet.length)],
      ).join("");
      const cell = 20 + Math.floor(rand() * 300);
      const lines = w.wrap(text, 9, false, cell);
      for (const l of lines)
        expect(l.length === 1 || width(l, 9) <= cell + 1e-9).toBe(true);
      expect(lines.join("").replace(/ /g, "")).toBe(
        text.trimEnd().replace(/ /g, ""),
      );
    }
  });

  it("keeps line breaks, wraps at spaces and breaks a word too long for a line", async () => {
    const { w } = await Writer.create("t");
    expect(w.wrap("Acme Ltd\r\n\n1 Harbour Road", 9, false, 500)).toEqual([
      "Acme Ltd",
      "",
      "1 Harbour Road",
    ]);
    expect(w.wrap("one two three", 9, false, 40)).toEqual(["one two", "three"]);
    const broken = w.wrap("W".repeat(30), 9, false, 50);
    expect(broken.length).toBeGreaterThan(1);
    expect(broken.join("")).toBe("W".repeat(30));
    // Even a column narrower than one glyph advances, one character a line.
    expect(w.wrap("WW", 9, false, 1)).toEqual(["W", "W"]);
  });
});

describe("Writer.cells", () => {
  it("never cuts an amount: it is set smaller to fit its column", async () => {
    const { w } = await Writer.create("t");
    const drawn: { text: string; size: number; x: number }[] = [];
    vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(
      (text, o) => void drawn.push({ text, size: o!.size!, x: o!.x! }),
    );
    w.cells([
      {
        text: "9,999,999,999,990,000.00",
        x: 0,
        width: 60,
        align: "right",
        shrink: true,
      },
    ]);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].text).toBe("9,999,999,999,990,000.00");
    expect(drawn[0].size).toBeLessThan(9);
    const width = await measure();
    expect(
      drawn[0].x + width(drawn[0].text, drawn[0].size),
    ).toBeLessThanOrEqual(MARGIN + 60 + 1e-9);
  });

  it("starts rows kept together on one page", async () => {
    const { doc, w } = await Writer.create("t");
    // Fill the page until one more row fits, but not two.
    while (w.y - 2 * 13 >= MARGIN + 6)
      w.cells([{ text: "Filler", x: 0, width: 100 }]);
    expect(w.y - 13).toBeGreaterThanOrEqual(MARGIN);
    const first = w.page;
    const drawnOn = new Map<string, PDFPage>();
    vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (
      this: PDFPage,
      text,
    ) {
      drawnOn.set(text, this);
    });
    w.rows([
      { cells: [{ text: "Product", x: 0, width: 100 }] },
      {
        cells: [{ text: "Its description", x: 0, width: 100 }],
        opts: { size: 7 },
      },
    ]);
    // Both moved to the next page, rather than the product staying behind.
    expect(doc.getPageCount()).toBe(2);
    expect(drawnOn.get("Product")).not.toBe(first);
    expect(drawnOn.get("Product")).toBe(drawnOn.get("Its description"));
  });

  it("repeats the headings at the top of each new page, until stopped", async () => {
    const { doc, w } = await Writer.create("t");
    const headings = () =>
      w.cells([{ text: "Heading", x: 0, width: 100 }], { bold: true });
    headings();
    w.repeatOnNewPage(headings);
    for (let i = 0; i < 200; i++)
      w.cells([{ text: `Row ${i}`, x: 0, width: 100 }]);
    const pages = doc.getPageCount();
    expect(pages).toBeGreaterThan(2);
    w.repeatOnNewPage(null);
    const drawn: string[] = [];
    vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(
      (text) => void drawn.push(text),
    );
    for (let i = 0; i < 100; i++)
      w.cells([{ text: "After", x: 0, width: 100 }]);
    expect(drawn).not.toContain("Heading");
  });
});
