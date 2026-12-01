import { describe, expect, it } from "vitest";
import { invoice, invoiceLine, sheet, sheetLine } from "./fixtures";
import { readDocument } from "./stored";

describe("readDocument", () => {
  it("reads the snapshots the database writes", () => {
    expect(readDocument("classification_sheet", sheet())).toEqual({
      kind: "classification_sheet",
      sheet: sheet(),
    });
    expect(readDocument("commercial_invoice", invoice())).toEqual({
      kind: "commercial_invoice",
      invoice: invoice(),
    });
  });

  it("accepts the nulls a product may have", () => {
    const line = sheetLine({
      sku: null,
      description: null,
      origin: null,
      value: null,
      currency: null,
      confirmed_by: null,
      confirmed_on: null,
    });
    expect(readDocument("classification_sheet", sheet([line]))).not.toBeNull();
  });

  it("counts characters as the database does, so long non-Latin text is still readable", () => {
    // 500 characters, 1,000 UTF-16 units: the most the database allows in a title.
    const title = "😀".repeat(500);
    expect(
      readDocument("classification_sheet", sheet([sheetLine({ title })])),
    ).not.toBeNull();
    expect(
      readDocument(
        "classification_sheet",
        sheet([sheetLine({ title: `${title}x` })]),
      ),
    ).toBeNull();
  });

  it("refuses anything with another shape, so nothing unknown is rendered", () => {
    expect(readDocument("classification_sheet", {})).toBeNull();
    expect(readDocument("classification_sheet", invoice())).toBeNull();
    expect(readDocument("commercial_invoice", sheet())).toBeNull();
    expect(readDocument("other", sheet())).toBeNull();
    expect(readDocument("classification_sheet", sheet([]))).toBeNull();
    // A code that was only suggested never reaches a document.
    expect(
      readDocument(
        "classification_sheet",
        sheet([sheetLine({ status: "suggested" as never })]),
      ),
    ).toBeNull();
    expect(
      readDocument(
        "commercial_invoice",
        invoice([invoiceLine({ status: "suggested" as never })]),
      ),
    ).toBeNull();
    expect(
      readDocument(
        "commercial_invoice",
        invoice([invoiceLine({ unit_value: "4.205" })]),
      ),
    ).toBeNull();
    expect(
      readDocument(
        "commercial_invoice",
        invoice([invoiceLine({ origin: null as never })]),
      ),
    ).toBeNull();
    expect(
      readDocument("classification_sheet", { ...sheet(), version: 2 }),
    ).toBeNull();
  });
});
