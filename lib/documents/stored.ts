/**
 * CD-070/071: a document's snapshot (documents.meta), as create_classification_sheet and
 * create_commercial_invoice write it (supabase/migrations/0008_documents.sql), read back with
 * Zod so nothing is rendered unless it has that shape.
 */
import { z } from "zod";

/** Postgres counts characters (code points); JavaScript's length counts UTF-16 units. */
const codePoints = (s: string) => Array.from(s).length;
const text = (max: number) =>
  z.string().refine((s) => s.length <= max || codePoints(s) <= max);
const optionalText = (max: number) => text(max).nullable();
const code = z.string().regex(/^\d{10}$/);
const confirmedStatus = z.enum(["confirmed", "broker_verified"]);

/** How a document names the status of a code. */
export const STATUS_WORDS = {
  confirmed: "Confirmed",
  broker_verified: "Broker verified",
} as const;
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const sheetLineSchema = z.object({
  sku: optionalText(100),
  title: text(500),
  description: optionalText(300),
  code,
  origin: optionalText(2),
  value: money.nullable(),
  currency: optionalText(3),
  status: confirmedStatus,
  confirmed_by: optionalText(200),
  confirmed_on: day.nullable(),
});
export type SheetLine = z.infer<typeof sheetLineSchema>;

export const sheetSchema = z.object({
  version: z.literal(1),
  market: z.literal("US"),
  lines: z.array(sheetLineSchema).min(1).max(2000),
  excluded: z.number().int().min(0),
});
export type ClassificationSheet = z.infer<typeof sheetSchema>;

export const invoiceLineSchema = z.object({
  sku: optionalText(100),
  title: text(500),
  description: optionalText(300),
  code,
  origin: z.string().regex(/^[A-Z]{2}$/),
  status: confirmedStatus,
  quantity: z.number().int().min(1).max(1_000_000),
  unit_value: money,
});
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;

export const invoiceSchema = z.object({
  version: z.literal(1),
  number: text(40),
  date: day,
  currency: z.string().regex(/^[A-Z]{3}$/),
  incoterm: z.string().regex(/^[A-Z]{3}$/),
  shipper: text(600),
  consignee: text(600),
  lines: z.array(invoiceLineSchema).min(1).max(200),
});
export type CommercialInvoice = z.infer<typeof invoiceSchema>;

export type StoredDocument =
  | { kind: "classification_sheet"; sheet: ClassificationSheet }
  | { kind: "commercial_invoice"; invoice: CommercialInvoice };

/** A documents row's kind and meta as a typed document, or null when it is not one we wrote. */
export function readDocument(
  kind: unknown,
  meta: unknown,
): StoredDocument | null {
  if (kind === "classification_sheet") {
    const sheet = sheetSchema.safeParse(meta);
    return sheet.success ? { kind, sheet: sheet.data } : null;
  }
  if (kind === "commercial_invoice") {
    const invoice = invoiceSchema.safeParse(meta);
    return invoice.success ? { kind, invoice: invoice.data } : null;
  }
  return null;
}
