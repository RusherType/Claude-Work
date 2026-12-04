import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  parseQuotePage,
  quotePageCount,
  quotePageRange,
} from "@/lib/landed-cost/quote-list";
import { createClient } from "@/lib/supabase/server";
import { secondary } from "@/lib/ui/styles";
import { getWorkspaceContext } from "@/lib/workspace";
import { QUOTE_ROW_COLUMNS, QuoteRow } from "../quote-row";
import { paywallFor } from "../../paywall";

export const metadata: Metadata = { title: "Saved quotes · ClearDuty" };

// CD-051: every saved quote of the workspace, newest first, so old ones can always be opened,
// downloaded or deleted (the calculator page lists only the newest).
export default async function QuotesPage(
  props: PageProps<"/app/landed-cost/quotes">,
) {
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/sign-in?next=/app/landed-cost/quotes");
  if (!ctx.workspace) redirect("/app");
  const blocked = await paywallFor(ctx.workspace);
  if (blocked) return blocked;
  const supabase = await createClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const page = parseQuotePage((await props.searchParams).page);
  const [from, to] = quotePageRange(page);

  // Errors surface through app/app/error.tsx (plain message + retry).
  const quotes = await supabase
    .from("quotes")
    .select(QUOTE_ROW_COLUMNS, { count: "exact" })
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, to);
  // Past the last page (PostgREST answers 416): go back to the first.
  if (quotes.error?.code === "PGRST103") redirect("/app/landed-cost/quotes");
  if (quotes.error) throw new Error("Could not load the quotes");
  const total = quotes.count ?? 0;
  const pages = quotePageCount(total);
  if (page > pages) redirect("/app/landed-cost/quotes");
  const href = (p: number) =>
    p === 1 ? "/app/landed-cost/quotes" : `/app/landed-cost/quotes?page=${p}`;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/app/landed-cost" className="text-brand text-sm underline">
        ← Landed cost
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Saved quotes</h1>
        <p className="text-muted mt-1 text-sm">
          {total === 1 ? "1 quote" : `${total} quotes`}, newest first.
        </p>
      </div>
      {quotes.data.length === 0 ? (
        <div className="border-border bg-surface flex flex-col items-start gap-3 rounded-lg border p-6">
          <p className="text-sm">
            No quotes yet. Calculate one and save it to keep a record.
          </p>
          <Link href="/app/landed-cost" className={secondary}>
            Open the calculator
          </Link>
        </div>
      ) : (
        <ul className="border-border bg-surface flex flex-col gap-2 rounded-lg border p-4 text-sm">
          {quotes.data.map((q) => (
            <QuoteRow key={q.id} quote={q} />
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav
          aria-label="Pages of quotes"
          className="flex items-center gap-3 text-sm"
        >
          {page > 1 ? (
            <Link href={href(page - 1)} className={secondary}>
              Newer
            </Link>
          ) : (
            <span aria-disabled="true" className={`${secondary} opacity-50`}>
              Newer
            </span>
          )}
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={href(page + 1)} className={secondary}>
              Older
            </Link>
          ) : (
            <span aria-disabled="true" className={`${secondary} opacity-50`}>
              Older
            </span>
          )}
        </nav>
      )}
    </div>
  );
}
