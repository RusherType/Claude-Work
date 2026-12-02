/**
 * CD-070/071: document PDFs, generated from the stored snapshot on every download (so a download
 * always matches the record). Every stored field is printed whole: cells wrap, and amounts are set
 * smaller rather than cut. Characters the standard PDF fonts can't draw (Chinese, for one) print
 * as "?" until a Unicode font is embedded; the page and the CSV show them. Money totals come from
 * lib/tariff/money.
 */
import { formatHtsCode } from "@/lib/catalog/listing";
import { LANDSCAPE, Writer, type Cell } from "@/lib/pdf/writer";
import { formatAmount, formatMoney, invoiceTotals } from "@/lib/tariff/money";
import {
  STATUS_WORDS,
  type ClassificationSheet,
  type CommercialInvoice,
} from "./stored";

type Row<N extends number> = string[] & { length: N };

/** Landscape: 696 points between the margins. */
const sheetColumns = (v: Row<8>): Cell[] => [
  { text: v[0], x: 0, width: 78 },
  { text: v[1], x: 82, width: 178 },
  { text: v[2], x: 264, width: 58 },
  { text: v[3], x: 326, width: 30 },
  { text: v[4], x: 360, width: 94, align: "right", shrink: true },
  { text: v[5], x: 458, width: 66 },
  { text: v[6], x: 528, width: 106 },
  { text: v[7], x: 638, width: 58 },
];
const SHEET_HEADINGS = [
  "SKU",
  "Product",
  "HTS code",
  "Origin",
  "Customs value",
  "Status",
  "Confirmed by",
  "Confirmed on",
] as Row<8>;

/** A paragraph across the page, wrapped (never cut), then a little space. */
function para(
  w: Writer,
  text: string,
  opts: { size?: number; bold?: boolean; grey?: boolean } = {},
) {
  w.cells([{ text, x: 0, width: w.width }], opts);
  w.down(3);
}

export async function classificationSheetPdf(
  sheet: ClassificationSheet,
  meta: { title: string; createdAt: string; workspaceName: string },
): Promise<Uint8Array> {
  const { doc, w } = await Writer.create(meta.title, LANDSCAPE);
  para(w, "Classification sheet", { size: 18, bold: true });
  para(w, `${meta.workspaceName} · created ${meta.createdAt.slice(0, 10)}`, {
    size: 10,
    grey: true,
  });
  para(
    w,
    `${sheet.lines.length} ${sheet.lines.length === 1 ? "product" : "products"} with a confirmed US tariff code.` +
      (sheet.excluded > 0
        ? ` ${sheet.excluded} without one ${sheet.excluded === 1 ? "is" : "are"} not listed.`
        : ""),
    { size: 10, grey: true },
  );
  w.down(6);
  const headings = () => w.cells(sheetColumns(SHEET_HEADINGS), { bold: true });
  headings();
  w.repeatOnNewPage(headings);
  for (const l of sheet.lines) {
    // A product and its description start on the same page.
    w.rows([
      {
        cells: sheetColumns([
          l.sku ?? "",
          l.title,
          formatHtsCode(l.code),
          l.origin ?? "",
          l.value && l.currency ? formatMoney(l.value, l.currency) : "",
          STATUS_WORDS[l.status],
          l.confirmed_by ?? "",
          l.confirmed_on ?? "",
        ] as Row<8>),
      },
      ...(l.description
        ? [
            {
              cells: [{ text: l.description, x: 82, width: 614 }],
              opts: { size: 7, grey: true },
            },
          ]
        : []),
    ]);
  }
  w.repeatOnNewPage(null);
  w.down(10);
  para(
    w,
    "Lists only codes a person in this workspace confirmed or a licensed customs broker verified. " +
      "The importer of record remains responsible for the classification declared to US Customs.",
    { size: 8, grey: true },
  );
  return doc.save();
}

/** Portrait: 516 points between the margins. */
const invoiceColumns = (v: Row<7>): Cell[] => [
  { text: v[0], x: 0, width: 16 },
  { text: v[1], x: 20, width: 152 },
  { text: v[2], x: 176, width: 58 },
  { text: v[3], x: 238, width: 28 },
  { text: v[4], x: 270, width: 44, align: "right", shrink: true },
  { text: v[5], x: 318, width: 80, align: "right", shrink: true },
  { text: v[6], x: 402, width: 114, align: "right", shrink: true },
];

export async function commercialInvoicePdf(
  invoice: CommercialInvoice,
  meta: { title: string },
): Promise<Uint8Array> {
  const { doc, w } = await Writer.create(meta.title);
  const totals = invoiceTotals(
    invoice.lines.map((l) => ({
      unitValue: l.unit_value,
      quantity: l.quantity,
    })),
  );

  para(w, "Commercial invoice", { size: 18, bold: true });
  para(
    w,
    `Invoice ${invoice.number} · ${invoice.date} · Incoterms 2020 ${invoice.incoterm} · values in ${invoice.currency}`,
    { size: 10 },
  );
  w.down(6);
  // Side by side; each at most 10 lines of 600 characters (the form and database check), so the
  // pair always fits on the first page.
  w.cells(
    [
      { text: "Shipper / exporter", x: 0, width: 250 },
      { text: "Consignee", x: 266, width: 250 },
    ],
    { bold: true, size: 10 },
  );
  w.cells([
    { text: invoice.shipper, x: 0, width: 250 },
    { text: invoice.consignee, x: 266, width: 250 },
  ]);
  w.down(10);

  const headings = () =>
    w.cells(
      invoiceColumns([
        "#",
        "Description",
        "HTS code",
        "Origin",
        "Quantity",
        "Unit value",
        "Total",
      ] as Row<7>),
      { bold: true },
    );
  headings();
  w.repeatOnNewPage(headings);
  invoice.lines.forEach((l, i) => {
    w.rows([
      {
        cells: invoiceColumns([
          String(i + 1),
          l.sku ? `${l.title} (SKU ${l.sku})` : l.title,
          formatHtsCode(l.code),
          l.origin,
          l.quantity.toLocaleString("en-US"),
          formatAmount(l.unit_value),
          formatAmount(totals.lines[i]),
        ] as Row<7>),
      },
      ...(l.description
        ? [
            {
              cells: [{ text: l.description, x: 20, width: 496 }],
              opts: { size: 7, grey: true },
            },
          ]
        : []),
    ]);
  });
  w.repeatOnNewPage(null);
  w.down(6);
  w.row(
    `Total (${invoice.currency}, ${invoice.incoterm})`,
    formatMoney(totals.total, invoice.currency),
    { bold: true, size: 11 },
  );
  w.down(16);
  para(
    w,
    "I declare that the information on this invoice is true and correct, and that the goods " +
      "originate in the countries shown.",
    { size: 9 },
  );
  w.down(14);
  para(
    w,
    "Signature: ______________________   Name and title: ______________________",
    { size: 9 },
  );
  w.down(6);
  para(
    w,
    "HTS codes on this invoice were confirmed by a person in the seller's workspace or verified " +
      "by a licensed customs broker.",
    { size: 7, grey: true },
  );
  return doc.save();
}
