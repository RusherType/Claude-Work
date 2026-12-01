import { describe, expect, it } from "vitest";
import { invoiceInputSchema, MAX_INVOICE_LINES } from "./schema";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = (over: Record<string, unknown> = {}) => ({
  number: "INV-0001",
  date: "2026-12-01",
  currency: "USD",
  incoterm: "DAP",
  shipper: "Acme Ltd\n1 Harbour Road",
  consignee: "Jane Buyer\n10 Main St",
  items: [{ productId: id(1), quantity: "100", unitValue: "4.20" }],
  ...over,
});

const fieldErrors = (over: Record<string, unknown>) => {
  const r = invoiceInputSchema.safeParse(input(over));
  return r.success
    ? []
    : [...new Set(r.error.issues.map((i) => i.path.join(".")))];
};

describe("invoiceInputSchema", () => {
  it("accepts a valid invoice and coerces quantities", () => {
    const r = invoiceInputSchema.parse(input());
    expect(r.items[0].quantity).toBe(100);
    expect(r.incoterm).toBe("DAP");
  });

  it("refuses each bad field on that field", () => {
    expect(fieldErrors({ number: "" })).toEqual(["number"]);
    expect(fieldErrors({ number: "x".repeat(41) })).toEqual(["number"]);
    expect(fieldErrors({ number: "INV\n1" })).toEqual(["number"]);
    expect(fieldErrors({ date: "2026-13-01" })).toEqual(["date"]);
    expect(fieldErrors({ date: "1999-12-31" })).toEqual(["date"]);
    expect(fieldErrors({ currency: "XXX" })).toEqual(["currency"]);
    expect(fieldErrors({ incoterm: "DDU" })).toEqual(["incoterm"]);
    expect(fieldErrors({ shipper: " " })).toEqual(["shipper"]);
    expect(fieldErrors({ consignee: "x".repeat(601) })).toEqual(["consignee"]);
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => `Line ${i}`);
    expect(fieldErrors({ shipper: lines(10).join("\n") })).toEqual([]);
    expect(fieldErrors({ shipper: lines(11).join("\r\n") })).toEqual([
      "shipper",
    ]);
    expect(fieldErrors({ consignee: lines(11).join("\n") })).toEqual([
      "consignee",
    ]);
  });

  it("checks every line", () => {
    const item = (over: Record<string, unknown>) => ({
      items: [{ productId: id(1), quantity: "1", unitValue: "1.00", ...over }],
    });
    expect(fieldErrors(item({ quantity: "0" }))).toEqual(["items.0.quantity"]);
    expect(fieldErrors(item({ quantity: "1.5" }))).toEqual([
      "items.0.quantity",
    ]);
    expect(fieldErrors(item({ quantity: "1000001" }))).toEqual([
      "items.0.quantity",
    ]);
    expect(fieldErrors(item({ unitValue: "4.205" }))).toEqual([
      "items.0.unitValue",
    ]);
    expect(fieldErrors(item({ unitValue: "-1" }))).toEqual([
      "items.0.unitValue",
    ]);
    expect(fieldErrors(item({ productId: "nope" }))).toEqual([
      "items.0.productId",
    ]);
  });

  it("needs 1 to 200 products, each once", () => {
    expect(fieldErrors({ items: [] })).toEqual(["items"]);
    const many = Array.from({ length: MAX_INVOICE_LINES + 1 }, (_, i) => ({
      productId: id(i),
      quantity: "1",
      unitValue: "1",
    }));
    expect(fieldErrors({ items: many })).toEqual(["items"]);
    expect(fieldErrors({ items: many.slice(0, MAX_INVOICE_LINES) })).toEqual(
      [],
    );
    const twice = { productId: id(1), quantity: "1", unitValue: "1" };
    expect(fieldErrors({ items: [twice, twice] })).toEqual(["items"]);
  });
});
