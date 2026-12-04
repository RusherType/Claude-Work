import { describe, expect, it } from "vitest";
import { documentFailure } from "./errors";

describe("documentFailure", () => {
  it("says the plan has ended (CD-091)", () => {
    expect(
      documentFailure({ code: "CD402", message: "plan_ended" }).message,
    ).toMatch(/plan has ended/);
  });

  it("names the field the database refused", () => {
    expect(documentFailure({ code: "22023", message: "invalid_date" })).toEqual(
      {
        message: "Use a date like 2026-12-01, between 2000 and 2100.",
        field: "date",
      },
    );
    expect(
      documentFailure({ code: "22023", message: "invalid_items" }),
    ).toEqual({
      message: "Check the products, their quantities and values.",
      field: "items",
    });
    expect(
      documentFailure({ code: "P0001", message: "duplicate_number" }).message,
    ).toBe("This invoice number is already used. Choose another.");
    expect(
      documentFailure({ code: "P0001", message: "duplicate_number" }).field,
    ).toBe("number");
    expect(
      documentFailure({ code: "P0001", message: "unconfirmed_product" }).field,
    ).toBe("items");
  });

  it("reports two invoices saved with one number at once as a used number", () => {
    expect(
      documentFailure({ code: "23505", message: "duplicate key value" }),
    ).toEqual({
      message: "This invoice number is already used. Choose another.",
      field: "number",
    });
  });

  it("explains roles, sessions and limits", () => {
    expect(documentFailure({ code: "42501", message: "x" }).message).toMatch(
      /owner or admin/,
    );
    expect(documentFailure({ message: "not_authenticated" }).message).toMatch(
      /Sign in again/,
    );
    expect(documentFailure({ message: "too_many_documents" }).message).toMatch(
      /last hour/,
    );
    expect(documentFailure({ message: "document_limit" }).message).toMatch(
      /2,000 documents/,
    );
    expect(documentFailure({ message: "nothing_confirmed" }).message).toMatch(
      /review queue/,
    );
  });

  it("never shows a raw database message", () => {
    const f = documentFailure({ code: "XX000", message: "relation secret" });
    expect(f.message).not.toContain("secret");
    expect(documentFailure(null).message).toMatch(/problem on our side/);
    expect(documentFailure({ message: "toString" })).toEqual({
      message:
        "Couldn't create the document because of a problem on our side. Try again.",
    });
  });
});
