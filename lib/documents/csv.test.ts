import { describe, expect, it } from "vitest";
import { classificationSheetCsv, SHEET_CSV_HEADER } from "./csv";
import { sheet, sheetLine } from "./fixtures";

describe("classificationSheetCsv", () => {
  it("writes one row per product with the formatted code", () => {
    const csv = classificationSheetCsv(
      sheet([
        sheetLine(),
        sheetLine({
          sku: null,
          title: "Mug",
          status: "broker_verified",
          value: null,
          currency: null,
          code: "6912004400",
        }),
      ]),
    );
    const rows = csv.trimEnd().split("\r\n");
    expect(rows[0]).toBe(SHEET_CSV_HEADER.join(","));
    expect(rows[1]).toBe(
      `TEE-1,Crew T-shirt,Men's knitted cotton crew-neck T-shirt,6109.10.0012,CN,4.20,USD,Confirmed,Ana Diaz,2026-11-20`,
    );
    expect(rows[2]).toBe(
      ",Mug,Men's knitted cotton crew-neck T-shirt,6912.00.4400,CN,,,Broker verified,Ana Diaz,2026-11-20",
    );
  });

  it("neutralises spreadsheet formulas in product text", () => {
    const csv = classificationSheetCsv(
      sheet([sheetLine({ title: '=HYPERLINK("x")', sku: "+1" })]),
    );
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csv).not.toMatch(/(^|,)\+1/m);
  });
});
