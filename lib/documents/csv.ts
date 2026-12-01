/** CD-071: a classification sheet as CSV (spreadsheet formulas neutralised by toCsv). */
import { toCsv } from "@/lib/catalog/csv";
import { formatHtsCode } from "@/lib/catalog/listing";
import { STATUS_WORDS } from "./pdf";
import type { ClassificationSheet } from "./stored";

export const SHEET_CSV_HEADER = [
  "SKU",
  "Product",
  "Description",
  "HTS code",
  "Country of origin",
  "Customs value",
  "Currency",
  "Status",
  "Confirmed by",
  "Confirmed on",
];

export function classificationSheetCsv(sheet: ClassificationSheet): string {
  return toCsv([
    SHEET_CSV_HEADER,
    ...sheet.lines.map((l) => [
      l.sku ?? "",
      l.title,
      l.description ?? "",
      formatHtsCode(l.code),
      l.origin ?? "",
      l.value ?? "",
      l.value ? (l.currency ?? "") : "",
      STATUS_WORDS[l.status],
      l.confirmed_by ?? "",
      l.confirmed_on ?? "",
    ]),
  ]);
}
