import { describe, expect, it } from "vitest";
import {
  DOCUMENTS_PER_PAGE,
  documentPageCount,
  documentPageRange,
  downloadName,
  kindLabel,
} from "./list";

describe("documents list", () => {
  it("pages 2,000 documents (the workspace limit) into reachable pages", () => {
    expect(documentPageRange(1)).toEqual([0, DOCUMENTS_PER_PAGE - 1]);
    expect(documentPageCount(0)).toBe(1);
    expect(documentPageCount(2000)).toBe(40);
    expect(documentPageRange(40)[1]).toBe(1999);
  });

  it("labels kinds, and anything unknown plainly", () => {
    expect(kindLabel("commercial_invoice")).toBe("Commercial invoice");
    expect(kindLabel("classification_sheet")).toBe("Classification sheet");
    expect(kindLabel("toString")).toBe("Document");
    expect(kindLabel("other")).toBe("Document");
  });

  it("makes a safe file name whatever the title holds", () => {
    const id = "0f1e2d3c-0000-4000-8000-000000000000";
    expect(downloadName("Commercial invoice INV/0001", id, "pdf")).toBe(
      "commercial-invoice-inv-0001-0f1e2d3c.pdf",
    );
    expect(downloadName('"; rm -rf /\r\n', id, "csv")).toBe(
      "rm-rf-0f1e2d3c.csv",
    );
    expect(downloadName("कुर्ता", id, "pdf")).toBe("document-0f1e2d3c.pdf");
  });
});
