import { describe, expect, it } from "vitest";
import {
  parseQuotePage,
  QUOTES_PER_PAGE,
  quotePageCount,
  quotePageRange,
} from "./quote-list";

describe("saved quote paging", () => {
  it("reads the page number, and falls back to the first page", () => {
    expect(parseQuotePage("3")).toBe(3);
    expect(parseQuotePage(undefined)).toBe(1);
    for (const bad of ["0", "-1", "1.5", "abc", "1e9", ["2", "3"], ""])
      expect(parseQuotePage(bad)).toBe(1);
  });

  it("covers every quote exactly once", () => {
    expect(quotePageRange(1)).toEqual([0, QUOTES_PER_PAGE - 1]);
    expect(quotePageRange(2)).toEqual([
      QUOTES_PER_PAGE,
      2 * QUOTES_PER_PAGE - 1,
    ]);
    expect(quotePageCount(0)).toBe(1);
    expect(quotePageCount(QUOTES_PER_PAGE)).toBe(1);
    expect(quotePageCount(QUOTES_PER_PAGE + 1)).toBe(2);
    // The workspace limit of 2,000 quotes is 40 pages, each reachable.
    expect(quotePageCount(2000)).toBe(40);
    expect(quotePageRange(40)[1]).toBe(1999);
  });
});
