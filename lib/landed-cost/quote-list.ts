/** CD-051: paging through a workspace's saved quotes, newest first. */
import { pageCountOf, pageRangeOf, parsePage } from "@/lib/paging";

export const QUOTES_PER_PAGE = 50;
/** The calculator page shows the newest few; the rest are on the "All quotes" page. */
export const RECENT_QUOTES = 20;

/** The `?page=` value as a page number; anything else is page 1. */
export const parseQuotePage = parsePage;

export const quotePageCount = (total: number) =>
  pageCountOf(total, QUOTES_PER_PAGE);

/** First and last row (inclusive, zero-based) of a page, as PostgREST's range() takes them. */
export const quotePageRange = (page: number) =>
  pageRangeOf(page, QUOTES_PER_PAGE);
