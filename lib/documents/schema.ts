/**
 * CD-070: what the invoice form sends. The same rules as create_commercial_invoice
 * (0008_documents.sql), so a person sees problems on the field instead of a refusal.
 */
import { z } from "zod";
import { isCurrencyCode } from "@/lib/catalog/currencies";
import { text } from "@/lib/catalog/schema";

/** Incoterms 2020. */
export const INCOTERMS = [
  "EXW",
  "FCA",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
  "FAS",
  "FOB",
  "CFR",
  "CIF",
] as const;
export const MAX_INVOICE_LINES = 200;

const day = z.iso
  .date("Use a date like 2026-12-01.")
  .refine(
    (d) => d >= "2000-01-01" && d <= "2100-12-31",
    "Use a date between 2000 and 2100.",
  );

/** At most this many lines per party, so both fit side by side on the PDF's first page. */
export const MAX_PARTY_LINES = 10;
const party = text(600).refine(
  (s) => s.split(/\r\n|\r|\n/).length <= MAX_PARTY_LINES,
  `At most ${MAX_PARTY_LINES} lines.`,
);

export const invoiceItemSchema = z.object({
  productId: z.uuid(),
  quantity: z.coerce
    .number()
    .int("Whole items only.")
    .min(1, "At least 1.")
    .max(1_000_000, "At most 1,000,000."),
  unitValue: z
    .string()
    .trim()
    .regex(/^\d{1,10}(\.\d{1,2})?$/, "A value like 4.20."),
});

export const invoiceInputSchema = z
  .object({
    number: text(40).refine((s) => !/[\r\n]/.test(s), "One line only."),
    date: day,
    currency: z.string().refine(isCurrencyCode, "Choose a currency."),
    incoterm: z.enum(INCOTERMS, "Choose an Incoterm."),
    shipper: party,
    consignee: party,
    items: z
      .array(invoiceItemSchema)
      .min(1, "Add at least one product.")
      .max(MAX_INVOICE_LINES, `At most ${MAX_INVOICE_LINES} products.`),
  })
  .refine(
    (i) => new Set(i.items.map((l) => l.productId)).size === i.items.length,
    {
      path: ["items"],
      message: "Each product once; change its quantity instead.",
    },
  );
export type InvoiceInput = z.infer<typeof invoiceInputSchema>;

/** What to say under each invoice field when it is refused (by the schema or the database). */
export const FIELD_MESSAGES: Record<string, string> = {
  number: "Enter an invoice number: one line, up to 40 characters.",
  date: "Use a date like 2026-12-01, between 2000 and 2100.",
  currency: "Choose a currency.",
  incoterm: "Choose an Incoterm.",
  shipper:
    "Enter the shipper's name and address: up to 600 characters on at most 10 lines.",
  consignee:
    "Enter the consignee's name and address: up to 600 characters on at most 10 lines.",
};
