import "server-only";
import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { searchFilter } from "./listing";

// Finding catalog products to add to a quote (CD-051) or an invoice (CD-070), with each
// product's current US code and its status.

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;

export type ProductHit = {
  id: string;
  title: string;
  sku: string | null;
  code: string | null;
  status: string | null;
  customsValue: string | null;
  currency: string | null;
  origin: string | null;
};

export type SearchResult =
  { ok: true; hits: ProductHit[] } | { ok: false; message: string };

export const productQuery = z.string().max(100);
export const QUERY_TOO_LONG = "Search for at most 100 characters.";

/** Up to 20 of the workspace's products matching a title, SKU or code, by title. */
export async function searchCatalog(
  supabase: Client,
  workspaceId: string,
  query: string,
): Promise<SearchResult> {
  let request = supabase
    .from("catalog_items")
    .select(
      "id, title, sku, code, status, customs_value::text, currency, origin_country",
    )
    .eq("workspace_id", workspaceId)
    .order("title")
    .limit(20);
  const filter = searchFilter(query);
  if (filter) request = request.or(filter);
  const { data, error } = await request;
  if (error || !data)
    return { ok: false, message: "Couldn't search your catalog. Try again." };
  return {
    ok: true,
    hits: data.map((r) => ({
      id: r.id ?? "",
      title: r.title ?? "",
      sku: r.sku,
      code: r.code,
      status: r.status,
      customsValue: r.customs_value,
      currency: r.currency,
      origin: r.origin_country,
    })),
  };
}

export const isConfirmedStatus = (status: string | null) =>
  status === "confirmed" || status === "broker_verified";
