/** CD-070/071: what to tell the person when the database refuses a document. */
import { FIELD_MESSAGES } from "./schema";
import { isPlanEnded, PLAN_ENDED_MESSAGE } from "@/lib/billing/plan-ended";

export type DocumentFailure = { message: string; field?: string };

const FIELDS: Record<string, string> = {
  invalid_number: "number",
  invalid_date: "date",
  invalid_currency: "currency",
  invalid_incoterm: "incoterm",
  invalid_shipper: "shipper",
  invalid_consignee: "consignee",
  invalid_items: "items",
};

export function documentFailure(
  error: { code?: string; message?: string } | null,
): DocumentFailure {
  if (error?.message === "not_authenticated")
    return { message: "Your session has ended. Sign in again." };
  if (isPlanEnded(error)) return { message: PLAN_ENDED_MESSAGE };
  if (error?.code === "42501")
    return {
      message:
        "You can't create documents in this workspace. Ask an owner or admin about your role.",
    };
  const field =
    error?.message && Object.hasOwn(FIELDS, error.message)
      ? FIELDS[error.message]
      : undefined;
  if (field)
    return {
      message: Object.hasOwn(FIELD_MESSAGES, field)
        ? FIELD_MESSAGES[field]
        : "Check the products, their quantities and values.",
      field,
    };
  // Two invoices with the same number at once: the unique index refuses the second.
  if (error?.code === "23505")
    return documentFailure({ message: "duplicate_number" });
  switch (error?.message) {
    case "nothing_confirmed":
      return {
        message:
          "No product has a confirmed code yet. Confirm codes in the review queue first.",
      };
    case "too_many_lines":
      return {
        message:
          "A classification sheet holds at most 2,000 products. Contact us to export a larger catalog.",
      };
    case "unconfirmed_product":
      return {
        message:
          "Some products no longer have a confirmed code (they may have changed). Remove them or confirm their codes, then try again.",
        field: "items",
      };
    case "missing_origin":
      return {
        message:
          "Some products have no country of origin. Add it on the product page, then try again.",
        field: "items",
      };
    case "duplicate_number":
      return {
        message: "This invoice number is already used. Choose another.",
        field: "number",
      };
    case "too_many_documents":
      return {
        message:
          "You've created a lot of documents in the last hour. Try again later.",
      };
    case "document_limit":
      return {
        message:
          "This workspace has reached its limit of 2,000 documents. Ask an owner or admin to delete old ones.",
      };
    default:
      return {
        message:
          "Couldn't create the document because of a problem on our side. Try again.",
      };
  }
}
