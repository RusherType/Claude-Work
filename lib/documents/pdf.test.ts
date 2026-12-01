import { PDFDocument, PDFPage } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoice, invoiceLine, sheet, sheetLine } from "./fixtures";
import { classificationSheetPdf, commercialInvoicePdf } from "./pdf";

const long = "i".repeat(400); // narrow glyphs: the most characters per line
const sheetMeta = {
  title: "Classification sheet 2026-12-01",
  createdAt: "2026-12-01T10:00:00Z",
  workspaceName: "Acme Ltd",
};

/** Every text drawn, with its position, while `run` makes a PDF. */
async function drawnBy(run: () => Promise<unknown>) {
  const drawn: { text: string; x: number; y: number }[] = [];
  const spy = vi
    .spyOn(PDFPage.prototype, "drawText")
    .mockImplementation(function (text, options) {
      drawn.push({
        text,
        x: options?.x ?? Number.NaN,
        y: options?.y ?? Number.NaN,
      });
    });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return drawn;
}

afterEach(() => vi.restoreAllMocks());

describe("classificationSheetPdf", () => {
  it("writes a landscape PDF with a row per product", async () => {
    const bytes = await classificationSheetPdf(
      sheet([sheetLine()], 3),
      sheetMeta,
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getTitle()).toBe("Classification sheet 2026-12-01");
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    const texts = (
      await drawnBy(() =>
        classificationSheetPdf(sheet([sheetLine()], 3), sheetMeta),
      )
    ).map((d) => d.text);
    expect(texts).toContain("6109.10.0012");
    expect(texts).toContain("4.20 USD");
    expect(texts).toContain("Confirmed");
    expect(texts).toContain("Ana Diaz, 2026-11-20");
    expect(texts.join(" ")).toMatch(/3 without one are not listed/);
  });

  it("prints the largest sheet the database allows quickly and within the page", async () => {
    const lines = Array.from({ length: 2000 }, (_, i) =>
      sheetLine({
        sku: long.slice(0, 100),
        title: `${long}${i}`,
        description: long.slice(0, 300),
        confirmed_by: long.slice(0, 200),
      }),
    );
    const started = performance.now();
    const bytes = await classificationSheetPdf(sheet(lines), sheetMeta);
    expect((performance.now() - started) / 1000).toBeLessThan(10);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(50);

    const drawn = await drawnBy(() =>
      classificationSheetPdf(sheet(lines), sheetMeta),
    );
    const ys = drawn.map((d) => d.y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(48);
    expect(Math.max(...ys)).toBeLessThanOrEqual(612);
    expect(drawn.at(-1)?.text).toMatch(/^The importer of record/);
  }, 60_000);
});

describe("commercialInvoicePdf", () => {
  it("totals the lines with the money library and prints both parties", async () => {
    const inv = invoice([
      invoiceLine(),
      invoiceLine({ sku: null, title: "Mug", quantity: 3, unit_value: "0.10" }),
    ]);
    const bytes = await commercialInvoicePdf(inv, {
      title: "Commercial invoice INV-0001",
    });
    expect((await PDFDocument.load(bytes)).getTitle()).toBe(
      "Commercial invoice INV-0001",
    );
    const drawn = await drawnBy(() =>
      commercialInvoicePdf(inv, { title: "Commercial invoice INV-0001" }),
    );
    const texts = drawn.map((d) => d.text);
    // 100 × 4.20 = 420.00; 3 × 0.10 = 0.30 (not 0.30000000000000004); total 420.30.
    expect(texts).toContain("420.00 USD");
    expect(texts).toContain("0.30 USD");
    expect(texts).toContain("420.30 USD");
    expect(texts).toContain("Crew T-shirt (TEE-1)");
    expect(texts).toContain("Mug");
    for (const l of [
      "Acme Ltd",
      "Shenzhen, CN",
      "Jane Buyer",
      "Austin, TX 78701, US",
    ])
      expect(texts).toContain(l);
    // Shipper and consignee sit side by side, above the table.
    const at = (t: string) => drawn.find((d) => d.text === t)!;
    expect(at("Acme Ltd").y).toBe(at("Jane Buyer").y);
    expect(at("Jane Buyer").x).toBeGreaterThan(at("Acme Ltd").x);
    expect(at("Description").y).toBeLessThan(at("Shenzhen, CN").y);
  });

  it("prints the largest invoice allowed, down to the declaration", async () => {
    const lines = Array.from({ length: 200 }, (_, i) =>
      invoiceLine({
        title: `${long}${i}`,
        quantity: 1_000_000,
        unit_value: "9999999999.99",
      }),
    );
    const inv = invoice(lines, {
      shipper: Array.from({ length: 20 }, () => long).join("\n"),
      consignee: long.repeat(2),
      number: "x".repeat(40),
    });
    const drawn = await drawnBy(() =>
      commercialInvoicePdf(inv, { title: "Big" }),
    );
    const texts = drawn.map((d) => d.text);
    // 200 × 1,000,000 × 9,999,999,999.99, exactly.
    expect(texts).toContain("1,999,999,999,998,000,000.00 USD");
    expect(texts.some((t) => t.startsWith("I declare that"))).toBe(true);
    expect(drawn.at(-1)?.text).toMatch(/^HTS codes on this invoice/);
    const ys = drawn.map((d) => d.y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(48);
    expect(Math.max(...ys)).toBeLessThanOrEqual(792);
    // At most eight address lines each, all above the table.
    const header = texts.indexOf("Description");
    expect(
      texts.slice(0, header).filter((t) => t.startsWith("iiii")),
    ).toHaveLength(9);
  });
});
