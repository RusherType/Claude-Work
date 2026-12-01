/**
 * CD-070/071: document PDFs, generated from the stored snapshot on every download (so a download
 * always matches the record). Money totals come from lib/tariff/money.
 */
import { formatHtsCode } from "@/lib/catalog/listing";
import { LANDSCAPE, MARGIN, Writer, type Cell } from "@/lib/pdf/writer";
import { formatMoney, invoiceTotals } from "@/lib/tariff/money";
import type { ClassificationSheet, CommercialInvoice } from "./stored";

export const STATUS_WORDS = {
  confirmed: "Confirmed",
  broker_verified: "Broker verified",
} as const;

const sheetColumns = (
  values: [string, string, string, string, string, string, string],
): Cell[] => [
  { text: values[0], x: 0, width: 90 },
  { text: values[1], x: 95, width: 200 },
  { text: values[2], x: 300, width: 75 },
  { text: values[3], x: 380, width: 40 },
  { text: values[4], x: 425, width: 90, align: "right" },
  { text: values[5], x: 525, width: 70 },
  { text: values[6], x: 600, width: 96 },
];

export async function classificationSheetPdf(
  sheet: ClassificationSheet,
  meta: { title: string; createdAt: string; workspaceName: string },
): Promise<Uint8Array> {
  const { doc, w } = await Writer.create(meta.title, LANDSCAPE);
  w.text("Classification sheet", { size: 18, bold: true });
  w.text(`${meta.workspaceName} · created ${meta.createdAt.slice(0, 10)}`, {
    grey: true,
  });
  w.text(
    `${sheet.lines.length} ${sheet.lines.length === 1 ? "product" : "products"} with a confirmed US tariff code.` +
      (sheet.excluded > 0
        ? ` ${sheet.excluded} without one ${sheet.excluded === 1 ? "is" : "are"} not listed.`
        : ""),
    { grey: true },
  );
  w.down(6);
  w.cells(
    sheetColumns([
      "SKU",
      "Product",
      "HTS code",
      "Origin",
      "Customs value",
      "Status",
      "Confirmed by, on",
    ]),
    { bold: true },
  );
  for (const l of sheet.lines) {
    w.cells(
      sheetColumns([
        l.sku ?? "",
        l.title,
        formatHtsCode(l.code),
        l.origin ?? "",
        l.value && l.currency ? formatMoney(l.value, l.currency) : "",
        STATUS_WORDS[l.status],
        [l.confirmed_by, l.confirmed_on].filter(Boolean).join(", "),
      ]),
    );
    if (l.description)
      w.cells([{ text: l.description, x: 95, width: 601 }], {
        size: 7,
        grey: true,
      });
  }
  w.down(10);
  w.text(
    "Lists only codes a person in this workspace confirmed or a licensed customs broker verified.",
    { size: 8, grey: true },
  );
  w.text(
    "The importer of record remains responsible for the classification declared to US Customs.",
    { size: 8, grey: true },
  );
  return doc.save();
}

const invoiceColumns = (
  values: [string, string, string, string, string, string, string],
): Cell[] => [
  { text: values[0], x: 0, width: 18 },
  { text: values[1], x: 22, width: 196 },
  { text: values[2], x: 222, width: 72 },
  { text: values[3], x: 298, width: 36 },
  { text: values[4], x: 338, width: 50, align: "right" },
  { text: values[5], x: 392, width: 58, align: "right" },
  { text: values[6], x: 454, width: 62, align: "right" },
];

/** Up to eight lines of an address block. */
const addressLines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);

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
  const amount = (s: string) => formatMoney(s, invoice.currency);

  w.text("Commercial invoice", { size: 18, bold: true });
  w.text(
    `Invoice ${invoice.number} · ${invoice.date} · Incoterms 2020 ${invoice.incoterm} · currency ${invoice.currency}`,
  );
  w.down(8);
  const top = w.y;
  w.text("Shipper / exporter", { bold: true });
  for (const l of addressLines(invoice.shipper)) w.text(l);
  const afterShipper = w.y;
  w.y = top;
  w.line("Consignee", { bold: true, x: MARGIN + 270 });
  w.down(15);
  for (const l of addressLines(invoice.consignee)) {
    w.line(l, { x: MARGIN + 270 });
    w.down(15);
  }
  w.y = Math.min(afterShipper, w.y) - 10;

  w.cells(
    invoiceColumns([
      "#",
      "Description",
      "HTS code",
      "Origin",
      "Quantity",
      "Unit value",
      "Total",
    ]),
    { bold: true },
  );
  invoice.lines.forEach((l, i) => {
    w.cells(
      invoiceColumns([
        String(i + 1),
        l.sku ? `${l.title} (${l.sku})` : l.title,
        formatHtsCode(l.code),
        l.origin,
        String(l.quantity),
        amount(l.unit_value),
        amount(totals.lines[i]),
      ]),
    );
  });
  w.down(6);
  w.row(
    `Total (${invoice.currency}, ${invoice.incoterm})`,
    amount(totals.total),
    {
      bold: true,
      size: 11,
    },
  );
  w.down(16);
  w.text(
    "I declare that the information on this invoice is true and correct, and that the goods",
    { size: 9 },
  );
  w.text("originate in the countries shown.", { size: 9 });
  w.down(18);
  w.text(
    "Signature: ______________________   Name and title: ______________________",
    {
      size: 9,
    },
  );
  w.down(8);
  w.text(
    "HTS codes on this invoice were confirmed by a person in the seller's workspace in ClearDuty.",
    { size: 7, grey: true },
  );
  return doc.save();
}
