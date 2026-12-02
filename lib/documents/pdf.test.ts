import { PDFDocument, PDFPage } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARGIN } from "@/lib/pdf/writer";
import { invoice, invoiceLine, sheet, sheetLine } from "./fixtures";
import { classificationSheetPdf, commercialInvoicePdf } from "./pdf";

const sheetMeta = {
  title: "Classification sheet 2026-12-01",
  createdAt: "2026-12-01T10:00:00Z",
  workspaceName: "Acme Ltd",
};
/** Wide glyphs: the most lines a field can wrap onto. */
const wide = (n: number) => "W".repeat(n);
/** Words, so wrapping breaks at spaces. */
const words = (n: number) =>
  Array.from({ length: n }, (_, i) => `word${i}`)
    .join(" ")
    .slice(0, n);

type Drawn = { text: string; x: number; y: number; size: number; page: number };

/** Every text drawn, with its position and page, while `run` makes a PDF. */
async function drawnBy(run: () => Promise<unknown>) {
  const drawn: Drawn[] = [];
  const pages = new Map<PDFPage, number>();
  const spy = vi
    .spyOn(PDFPage.prototype, "drawText")
    .mockImplementation(function (this: PDFPage, text, options) {
      if (!pages.has(this)) pages.set(this, pages.size + 1);
      // A multi-line call draws each line `lineHeight` below the one before.
      text.split("\n").forEach((line, i) =>
        drawn.push({
          text: line,
          x: options?.x ?? Number.NaN,
          y: (options?.y ?? Number.NaN) - i * (options?.lineHeight ?? 0),
          size: Number(options?.size ?? Number.NaN),
          page: pages.get(this)!,
        }),
      );
    });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return drawn;
}

/** Whether `field` was printed whole: its characters, in order, across the lines it wrapped onto. */
const printed = (drawn: Drawn[], field: string) =>
  drawn
    .map((d) => d.text)
    .join("")
    .replace(/\s/g, "")
    .includes(field.replace(/\s/g, ""));

/** Nothing drawn outside the margins or cut short. */
function expectWithinPage(drawn: Drawn[], height: number) {
  const ys = drawn.map((d) => d.y);
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(MARGIN);
  expect(Math.max(...ys)).toBeLessThanOrEqual(height - MARGIN);
  expect(drawn.filter((d) => d.text.includes("…"))).toEqual([]);
}

afterEach(() => vi.restoreAllMocks());

describe("classificationSheetPdf", () => {
  it("writes a landscape PDF with every field of each product", async () => {
    const lines = [
      sheetLine(),
      sheetLine({
        sku: null,
        title: "Mug",
        status: "broker_verified",
        confirmed_by: "maria.gonzalez@acme-global-trading.example.com",
      }),
    ];
    const bytes = await classificationSheetPdf(sheet(lines, 3), sheetMeta);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getTitle()).toBe("Classification sheet 2026-12-01");
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);

    const drawn = await drawnBy(() =>
      classificationSheetPdf(sheet(lines, 3), sheetMeta),
    );
    const texts = drawn.map((d) => d.text);
    expect(texts).toContain("6109.10.0012");
    expect(texts).toContain("4.20 USD");
    expect(texts).toContain("Confirmed");
    expect(texts).toContain("Broker verified");
    expect(texts).toContain("Ana Diaz");
    // The date has a column of its own, so a long email never pushes it out (review finding).
    expect(texts.filter((t) => t === "2026-11-20")).toHaveLength(2);
    expect(
      printed(drawn, "maria.gonzalez@acme-global-trading.example.com"),
    ).toBe(true);
    expect(printed(drawn, "Men's knitted cotton crew-neck T-shirt")).toBe(true);
    expect(printed(drawn, "3 without one are not listed.")).toBe(true);
    expectWithinPage(drawn, height);
  });

  it("prints the largest sheet the database allows whole, with headings on every page", async () => {
    const lines = Array.from({ length: 2000 }, (_, i) =>
      sheetLine({
        sku: wide(100),
        title: `${words(490)} ${i}`,
        description: wide(300),
        confirmed_by: wide(200),
        value: "9999999999.99",
      }),
    );
    const started = performance.now();
    const bytes = await classificationSheetPdf(sheet(lines), sheetMeta);
    // About 2 s here for 1,334 pages (7.8 s before cells were drawn in one call each).
    expect((performance.now() - started) / 1000).toBeLessThan(8);
    const pages = (await PDFDocument.load(bytes)).getPageCount();

    const drawn = await drawnBy(() =>
      classificationSheetPdf(sheet(lines), sheetMeta),
    );
    expectWithinPage(drawn, 612);
    for (const field of [wide(100), wide(300), wide(200), `${words(490)} 1999`])
      expect(printed(drawn, field)).toBe(true);
    // The largest value, whole (set smaller to fit its column).
    const amounts = drawn.filter((d) => d.text === "9,999,999,999.99 USD");
    expect(amounts).toHaveLength(2000);
    expect(amounts[0].x + 0).toBeGreaterThanOrEqual(MARGIN + 360 - 0.01);
    // Each description is on the same page as its product's title (review follow-up).
    drawn.forEach((d, i) => {
      if (d.size !== 7 || d.x !== MARGIN + 82) return;
      const title = drawn
        .slice(0, i)
        // The title's first line, not the "Product" heading repeated on a new page.
        .findLast((t) => t.x === MARGIN + 82 && t.text.startsWith("word0 "));
      expect(title?.page).toBe(d.page);
    });
    // Column headings at the top of every page.
    expect(drawn.filter((d) => d.text === "Customs value")).toHaveLength(pages);
    expect(new Set(drawn.map((d) => d.page)).size).toBe(pages);
    expect(drawn.at(-1)?.text).toMatch(/declared to US Customs\.$/);
  }, 120_000);
});

describe("commercialInvoicePdf", () => {
  it("totals the lines with the money library and prints both parties side by side", async () => {
    const inv = invoice([
      invoiceLine({ description: "Knitted, 100% cotton" }),
      invoiceLine({ sku: null, title: "Mug", quantity: 3, unit_value: "0.10" }),
    ]);
    const meta = { title: "Commercial invoice INV-0001" };
    const bytes = await commercialInvoicePdf(inv, meta);
    expect((await PDFDocument.load(bytes)).getTitle()).toBe(
      "Commercial invoice INV-0001",
    );
    const drawn = await drawnBy(() => commercialInvoicePdf(inv, meta));
    const texts = drawn.map((d) => d.text);
    // 100 × 4.20 = 420.00; 3 × 0.10 = 0.30 (not 0.30000000000000004); total 420.30.
    expect(texts).toContain("420.00");
    expect(texts).toContain("0.30");
    expect(texts).toContain("420.30 USD");
    expect(texts).toContain("100");
    expect(texts).toContain("Crew T-shirt (SKU TEE-1)");
    expect(texts).toContain("Knitted, 100% cotton");
    expect(texts).toContain("Mug");
    for (const l of [
      "Acme Ltd",
      "Shenzhen, CN",
      "Jane Buyer",
      "Austin, TX 78701, US",
    ])
      expect(texts).toContain(l);
    const at = (t: string) => drawn.find((d) => d.text === t)!;
    expect(at("Acme Ltd").y).toBe(at("Jane Buyer").y);
    expect(at("Jane Buyer").x).toBeGreaterThan(at("Acme Ltd").x);
    expect(at("Description").y).toBeLessThan(at("Shenzhen, CN").y);
    expect(texts.at(-1)).toMatch(/verified by a licensed customs broker\.$/);
    expectWithinPage(drawn, 792);
  });

  it("keeps the shipper out of the consignee's column", async () => {
    const shipper =
      "Shenzhen Bright Trading Co., Ltd., Building 5, Nanshan District, Shenzhen 518000";
    const drawn = await drawnBy(() =>
      commercialInvoicePdf(invoice(undefined, { shipper }), { title: "T" }),
    );
    const consigneeX = drawn.find((d) => d.text === "Jane Buyer")!.x;
    const top = drawn.find((d) => d.text === "Shipper / exporter")!.y;
    const table = drawn.find((d) => d.text === "#")!.y;
    const shipperLines = drawn.filter(
      (d) => d.x < consigneeX && d.y < top && d.y > table,
    );
    expect(shipperLines.length).toBeGreaterThan(1);
    expect(printed(shipperLines, shipper)).toBe(true);
    // Every shipper line ends before the consignee column starts.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont("Helvetica");
    for (const d of shipperLines)
      expect(d.x + font.widthOfTextAtSize(d.text, d.size)).toBeLessThan(
        consigneeX,
      );
  });

  it("prints the largest invoice allowed whole, down to the declaration", async () => {
    const lines = Array.from({ length: 200 }, (_, i) =>
      invoiceLine({
        title: `${wide(490)}${i}`,
        sku: wide(100),
        description: wide(300),
        quantity: 1_000_000,
        unit_value: "9999999999.99",
      }),
    );
    const party = Array.from({ length: 10 }, () => wide(59)).join("\n");
    const inv = invoice(lines, {
      shipper: party,
      consignee: wide(600),
      number: wide(40),
    });
    const drawn = await drawnBy(() =>
      commercialInvoicePdf(inv, { title: "Big" }),
    );
    const texts = drawn.map((d) => d.text);
    // Line amounts whole, never cut (set smaller to fit their columns).
    expect(texts.filter((t) => t === "9,999,999,999.99")).toHaveLength(200);
    expect(texts.filter((t) => t === "9,999,999,999,990,000.00")).toHaveLength(
      200,
    );
    expect(texts.filter((t) => t === "1,000,000")).toHaveLength(200);
    // 200 × 1,000,000 × 9,999,999,999.99, exactly.
    expect(texts).toContain("1,999,999,999,998,000,000.00 USD");
    for (const field of [
      wide(600),
      party,
      `${wide(490)}199 (SKU ${wide(100)})`,
      wide(300),
      `Invoice ${wide(40)}`,
    ])
      expect(printed(drawn, field)).toBe(true);
    // Both parties fit on the first page, above the table.
    const firstHeading = drawn.find((d) => d.text === "#")!;
    expect(firstHeading.page).toBe(1);
    expect(texts.filter((t) => t === "Unit value").length).toBe(
      new Set(drawn.map((d) => d.page)).size,
    );
    expect(texts.some((t) => t.startsWith("I declare that"))).toBe(true);
    expectWithinPage(drawn, 792);
  }, 60_000);
});
