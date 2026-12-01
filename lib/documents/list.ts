/** CD-070/071: the documents history, newest first. */
import { pageCountOf, pageRangeOf } from "@/lib/paging";

export const DOCUMENTS_PER_PAGE = 50;

export const KIND_LABELS = {
  classification_sheet: "Classification sheet",
  commercial_invoice: "Commercial invoice",
} as const;

export const kindLabel = (kind: string): string =>
  Object.hasOwn(KIND_LABELS, kind)
    ? KIND_LABELS[kind as keyof typeof KIND_LABELS]
    : "Document";

export const documentPageCount = (total: number) =>
  pageCountOf(total, DOCUMENTS_PER_PAGE);

export const documentPageRange = (page: number) =>
  pageRangeOf(page, DOCUMENTS_PER_PAGE);

/** A file name for a download: the title's letters, digits and dashes, and the id's start. */
export function downloadName(title: string, id: string, ext: "pdf" | "csv") {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "document";
  return `${base}-${id.slice(0, 8)}.${ext}`;
}
