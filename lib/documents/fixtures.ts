/** Test data for the documents library: snapshots as the database writes them. */
import type { ClassificationSheet, CommercialInvoice } from "./stored";

export const sheetLine = (
  over: Partial<ClassificationSheet["lines"][number]> = {},
): ClassificationSheet["lines"][number] => ({
  sku: "TEE-1",
  title: "Crew T-shirt",
  description: "Men's knitted cotton crew-neck T-shirt",
  code: "6109100012",
  origin: "CN",
  value: "4.20",
  currency: "USD",
  status: "confirmed",
  confirmed_by: "Ana Diaz",
  confirmed_on: "2026-11-20",
  ...over,
});

export const sheet = (
  lines = [sheetLine()],
  excluded = 0,
): ClassificationSheet => ({ version: 1, market: "US", lines, excluded });

export const invoiceLine = (
  over: Partial<CommercialInvoice["lines"][number]> = {},
): CommercialInvoice["lines"][number] => ({
  sku: "TEE-1",
  title: "Crew T-shirt",
  description: null,
  code: "6109100012",
  origin: "CN",
  status: "confirmed",
  quantity: 100,
  unit_value: "4.20",
  ...over,
});

export const invoice = (
  lines = [invoiceLine()],
  over: Partial<CommercialInvoice> = {},
): CommercialInvoice => ({
  version: 1,
  number: "INV-0001",
  date: "2026-12-01",
  currency: "USD",
  incoterm: "DAP",
  shipper: "Acme Ltd\n1 Harbour Road\nShenzhen, CN",
  consignee: "Jane Buyer\n10 Main St\nAustin, TX 78701, US",
  lines,
  ...over,
});
