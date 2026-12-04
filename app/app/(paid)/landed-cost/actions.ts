"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  productQuery,
  QUERY_TOO_LONG,
  searchCatalog,
  type ProductHit,
  type SearchResult,
} from "@/lib/catalog/product-search";
import { computeQuote, type ComputedQuote } from "@/lib/landed-cost/quote";
import { quoteInputSchema, saveQuoteSchema } from "@/lib/landed-cost/schema";
import { figuresDigest, totalsToStore } from "@/lib/landed-cost/stored";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";
import { isPlanEnded, PLAN_ENDED_MESSAGE } from "@/lib/billing/plan-ended";
import { planInForce } from "@/lib/billing/access";

// CD-051: search products, price a quote and save it. The form sends the person's choices as one
// JSON field; Zod checks it, and the server loads codes, rates, fees and programs itself, so no
// number from the browser is trusted beyond quantities, unit values and the exchange rate.

export type { ProductHit, SearchResult };

export type CalcState =
  | { status: "idle" }
  | { status: "priced"; quote: ComputedQuote }
  | { status: "error"; message: string; errors?: Record<string, string> };

const MAX_PAYLOAD = 64 * 1024;

/** What to tell the person when save_quote refuses (0007_quotes.sql). */
function saveFailure(error: { code?: string; message?: string } | null) {
  if (isPlanEnded(error)) return PLAN_ENDED_MESSAGE;
  if (error?.code === "42501")
    return "You can't save quotes in this workspace.";
  if (error?.message === "too_many_quotes")
    return "You've saved a lot of quotes in the last hour. Try again later.";
  if (error?.message === "quote_limit")
    return "This workspace has reached its limit of 2,000 saved quotes. Ask an owner or admin to delete old ones.";
  return "Couldn't save the quote because of a problem on our side. Try again.";
}

async function session() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();
  if (!ctx?.workspace || !supabase) return null;
  return { ctx: { ...ctx, workspace: ctx.workspace }, supabase };
}

function readPayload(form: FormData): unknown {
  const raw = form.get("payload");
  if (typeof raw !== "string" || raw.length > MAX_PAYLOAD) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Zod issues keyed like the form: "origin", "lines.0.quantity", "name". */
function fieldErrors(error: z.ZodError, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.filter((p) => p !== prefix).join(".");
    out[path || "form"] ??= issue.message;
  }
  return out;
}

export async function searchProducts(query: string): Promise<SearchResult> {
  const q = productQuery.safeParse(query);
  if (!q.success) return { ok: false, message: QUERY_TOO_LONG };
  const s = await session();
  if (!s)
    return { ok: false, message: "Your session has ended. Sign in again." };
  if (!(await planInForce(s.ctx.workspace.id)))
    return { ok: false, message: PLAN_ENDED_MESSAGE };
  return searchCatalog(s.supabase, s.ctx.workspace.id, q.data);
}

export async function calculateQuote(
  _prev: CalcState,
  form: FormData,
): Promise<CalcState> {
  const parsed = quoteInputSchema.safeParse(readPayload(form));
  if (!parsed.success)
    return {
      status: "error",
      message: "Fix the highlighted fields.",
      errors: fieldErrors(parsed.error),
    };
  const s = await session();
  if (!s)
    return {
      status: "error",
      message: "Your session has ended. Sign in again.",
    };
  // The calculator is a paid feature (CD-091); saving is also refused by the database.
  if (!(await planInForce(s.ctx.workspace.id)))
    return { status: "error", message: PLAN_ENDED_MESSAGE };
  const quote = await computeQuote(s.supabase, s.ctx.workspace.id, parsed.data);
  if (!quote.ok) return { status: "error", message: quote.message };
  return { status: "priced", quote };
}

export async function saveQuote(
  _prev: CalcState,
  form: FormData,
): Promise<CalcState> {
  const parsed = saveQuoteSchema.safeParse({
    name: form.get("name"),
    shown: form.get("shown"),
    input: readPayload(form),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error, "input");
    // The figures digest travels in a hidden field: if only that is wrong, there is nothing to
    // highlight.
    const hiddenOnly = Object.keys(errors).every((k) => k === "shown");
    return {
      status: "error",
      message: hiddenOnly
        ? "Calculate again, then save."
        : "Fix the highlighted fields.",
      errors,
    };
  }
  const s = await session();
  if (!s)
    return {
      status: "error",
      message: "Your session has ended. Sign in again.",
    };
  if (s.ctx.workspace.role === "viewer")
    return {
      status: "error",
      message:
        "Viewers can't save quotes. Ask an owner or admin to change your role.",
    };

  // Priced again here: what is saved is what the server computed now, never the browser's copy.
  const quote = await computeQuote(
    s.supabase,
    s.ctx.workspace.id,
    parsed.data.input,
  );
  if (!quote.ok) return { status: "error", message: quote.message };
  const { input, result } = quote;
  // The data can change between Calculate and Save (a measure published, a code confirmed).
  // Never save figures the person has not seen.
  if (parsed.data.shown !== figuresDigest(result, quote.lines))
    return {
      status: "error",
      message:
        "The tariff data or a product's code changed since you calculated, so the figures are different now. Calculate again, then save.",
    };
  const { data: id, error } = await s.supabase.rpc("save_quote", {
    p_workspace: s.ctx.workspace.id,
    p_quote: {
      name: parsed.data.name,
      origin: input.origin,
      mode: input.mode,
      entry_date: input.entryDate,
      currency: input.currency,
      fx_rate_to_usd: input.fxRateToUsd,
      carrier: input.carrier ?? "",
      status: result.status,
      tariff_revision_id: quote.revisionId,
      totals: totalsToStore(result, quote.notices),
    },
    p_lines: quote.lines.map((l) => ({
      product_id: l.productId,
      quantity: l.quantity,
      unit_value: l.unitValue,
      code_used: l.code,
      used_suggested: !l.confirmed,
      breakdown: l.result,
      title: l.title,
      sku: l.sku ?? "",
    })),
  });
  if (error || !id) return { status: "error", message: saveFailure(error) };
  revalidatePath("/app/landed-cost");
  redirect(`/app/landed-cost/quotes/${id}?saved=1`);
}

const deleteSchema = z.object({ quoteId: z.uuid() });

/** Owners and admins delete a saved quote (delete_quote checks the role and logs it). */
export async function deleteQuote(
  _prev: CalcState,
  form: FormData,
): Promise<CalcState> {
  const parsed = deleteSchema.safeParse({ quoteId: form.get("quoteId") });
  if (!parsed.success)
    return { status: "error", message: "Reload the page and try again." };
  const s = await session();
  if (!s)
    return {
      status: "error",
      message: "Your session has ended. Sign in again.",
    };
  const { error } = await s.supabase.rpc("delete_quote", {
    p_quote: parsed.data.quoteId,
  });
  if (error)
    return {
      status: "error",
      message:
        error.code === "42501"
          ? "Only an owner or admin can delete a quote."
          : "Couldn't delete the quote because of a problem on our side. Try again.",
    };
  revalidatePath("/app/landed-cost");
  redirect("/app/landed-cost?deleted=1");
}
