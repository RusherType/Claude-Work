/** CD-051: paging through a workspace's saved quotes, newest first. */
import { z } from "zod";

export const QUOTES_PER_PAGE = 50;
/** The calculator page shows the newest few; the rest are on the "All quotes" page. */
export const RECENT_QUOTES = 20;

const pageParam = z.coerce.number().int().min(1).max(100_000);

/** The `?page=` value as a page number; anything else is page 1. */
export function parseQuotePage(value: unknown): number {
  const parsed = pageParam.safeParse(value);
  return parsed.success ? parsed.data : 1;
}

export const quotePageCount = (total: number) =>
  Math.max(1, Math.ceil(total / QUOTES_PER_PAGE));

/** First and last row (inclusive, zero-based) of a page, as PostgREST's range() takes them. */
export function quotePageRange(page: number): [from: number, to: number] {
  const from = (page - 1) * QUOTES_PER_PAGE;
  return [from, from + QUOTES_PER_PAGE - 1];
}
