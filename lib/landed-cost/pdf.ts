/**
 * CD-051: a saved quote as a PDF (lib/pdf/writer). The figures are the saved ones, never
 * recomputed here.
 */
import { formatHtsCode } from "@/lib/catalog/listing";
import { Writer } from "@/lib/pdf/writer";
import { Decimal, formatUsd } from "@/lib/tariff/money";
import type { SavedQuote } from "./saved";

export { pdfText } from "@/lib/pdf/writer";

const money = (s: string) => formatUsd(new Decimal(s));

/** A real 50-product quote is under about 800 rows. */
export const MAX_PDF_ROWS = 1500;

/** Thrown for a quote with more rows than a PDF may hold: nothing partial is ever printed. */
export class QuoteTooLongError extends Error {
  constructor() {
    super("This quote is too long to print.");
    this.name = "QuoteTooLongError";
  }
}

/** How many text rows the quote prints as (the layout in quotePdf, counted). */
export function pdfRows(quote: SavedQuote): number {
  const header = 5;
  const lines = quote.lines.reduce(
    (n, l) => n + 5 + l.result.components.length + l.result.warnings.length,
    0,
  );
  const footer =
    8 +
    Math.max(1, quote.totals.shipmentFees.length) +
    quote.totals.notices.length +
    quote.totals.warnings.length;
  return header + lines + footer;
}

export async function quotePdf(
  quote: SavedQuote,
  workspaceName: string,
): Promise<Uint8Array> {
  // Checked before any drawing: a quote over the limit gets no PDF, never a cut-off one that
  // would lose its totals or its disclaimer.
  if (pdfRows(quote) > MAX_PDF_ROWS) throw new QuoteTooLongError();
  const { doc, w } = await Writer.create(`Landed-cost quote: ${quote.name}`);

  w.text("Landed-cost quote", { size: 18, bold: true });
  w.text(quote.name, { size: 12 });
  w.text(
    `${workspaceName} · saved ${quote.createdAt.slice(0, 10)} · entry date ${quote.entryDate}`,
    { grey: true },
  );
  w.text(
    `Origin ${quote.origin} · ${quote.mode} · ${quote.totals.entryType} entry · values in ${quote.currency}` +
      (quote.currency === "USD" ? "" : ` at ${quote.fxRateToUsd} USD each`) +
      (quote.carrier ? ` · carrier ${quote.carrier}` : ""),
    { grey: true },
  );
  if (quote.totals.status === "needs_review")
    w.text(
      "Needs review: parts of this quote could not be priced with certainty.",
      {
        bold: true,
      },
    );
  w.down(8);

  for (const l of quote.lines) {
    w.text(`${l.title}${l.sku ? ` (${l.sku})` : ""}`, { bold: true });
    w.text(
      `HTS ${formatHtsCode(l.code)} · ${l.confirmed ? "confirmed code" : "suggested code, not confirmed"} · ${l.quantity} × ${l.unitValue} ${quote.currency}`,
      { grey: true },
    );
    w.row("Customs value", money(l.result.customsValueUsd));
    for (const c of l.result.components)
      w.row(`  ${c.label} (${c.basis})`, money(c.amount));
    w.row("Share of shipment fees", money(l.result.allocatedFees));
    w.row("Line landed cost", money(l.result.landedCost), { bold: true });
    for (const warning of l.result.warnings)
      w.text(`Note: ${warning}`, { size: 8, grey: true });
    w.down(6);
  }

  w.text("Shipment fees", { bold: true });
  if (quote.totals.shipmentFees.length === 0)
    w.text("None apply.", { grey: true });
  for (const c of quote.totals.shipmentFees)
    w.row(`${c.label} (${c.basis})`, money(c.amount));
  w.down(6);
  const t = quote.totals.totals;
  w.row("Customs value", money(t.customsValue));
  w.row("Duty", money(t.duties));
  w.row("Fees", money(t.fees));
  w.row("Landed cost", money(t.landedCost), { bold: true, size: 12 });
  for (const warning of [...quote.totals.notices, ...quote.totals.warnings])
    w.text(`Note: ${warning}`, { size: 8, grey: true });
  w.down(10);
  w.text(
    "An estimate from published tariff data in force on the entry date, not a customs ruling.",
    { size: 8, grey: true },
  );
  w.text("Codes marked suggested have not been confirmed by a person.", {
    size: 8,
    grey: true,
  });
  return doc.save();
}
