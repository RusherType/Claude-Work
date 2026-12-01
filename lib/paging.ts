/** Paging through a newest-first list with PostgREST's range(). */
import { z } from "zod";

const pageParam = z.coerce.number().int().min(1).max(100_000);

/** A `?page=` value as a page number; anything else is page 1. */
export function parsePage(value: unknown): number {
  const parsed = pageParam.safeParse(value);
  return parsed.success ? parsed.data : 1;
}

export const pageCountOf = (total: number, perPage: number) =>
  Math.max(1, Math.ceil(total / perPage));

/** First and last row (inclusive, zero-based) of a page, as PostgREST's range() takes them. */
export function pageRangeOf(
  page: number,
  perPage: number,
): [from: number, to: number] {
  const from = (page - 1) * perPage;
  return [from, from + perPage - 1];
}
