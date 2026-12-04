import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  documentPageCount,
  documentPageRange,
  kindLabel,
} from "@/lib/documents/list";
import { parsePage } from "@/lib/paging";
import { createClient } from "@/lib/supabase/server";
import { primary, secondary } from "@/lib/ui/styles";
import { getWorkspaceContext } from "@/lib/workspace";
import { CreateSheet } from "./create-sheet";
import { paywallFor } from "../paywall";

export const metadata: Metadata = { title: "Documents · ClearDuty" };

const CONFIRMED = ["confirmed", "broker_verified"] as const;

// CD-070/071: make a commercial invoice or a classification sheet from confirmed codes, and
// find every document made before, newest first.
export default async function DocumentsPage(
  props: PageProps<"/app/documents">,
) {
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/sign-in?next=/app/documents");
  if (!ctx.workspace) redirect("/app");
  const blocked = await paywallFor(ctx.workspace);
  if (blocked) return blocked;
  const supabase = await createClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const params = await props.searchParams;
  const page = parsePage(params.page);
  const [from, to] = documentPageRange(page);
  const ws = ctx.workspace.id;

  // Errors surface through app/app/error.tsx (plain message + retry).
  const [docs, products, confirmed] = await Promise.all([
    supabase
      .from("documents")
      .select("id, kind, title, created_at", { count: "exact" })
      .eq("workspace_id", ws)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
    supabase
      .from("catalog_items")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", ws),
    supabase
      .from("catalog_items")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", ws)
      .in("status", CONFIRMED),
  ]);
  // Past the last page (PostgREST answers 416): go back to the first.
  if (docs.error?.code === "PGRST103") redirect("/app/documents");
  if (docs.error || products.error || confirmed.error)
    throw new Error("Could not load documents");
  const total = docs.count ?? 0;
  const pages = documentPageCount(total);
  if (page > pages) redirect("/app/documents");
  const withCode = confirmed.count ?? 0;
  const withoutCode = Math.max(0, (products.count ?? 0) - withCode);
  const canCreate = ctx.workspace.role !== "viewer";
  const href = (p: number) =>
    p === 1 ? "/app/documents" : `/app/documents?page=${p}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Documents</h1>
        <p className="text-muted mt-1 text-sm">
          Paperwork built only from codes a person confirmed. Products with a
          suggested code are left out until someone confirms it.
        </p>
      </div>
      {params.deleted === "1" && (
        <p role="status" className="text-confirmed text-sm">
          Document deleted.
        </p>
      )}

      <section
        aria-labelledby="codes-heading"
        className="border-border bg-surface flex flex-col gap-1 rounded-lg border p-4 text-sm"
      >
        <h2 id="codes-heading" className="text-base font-semibold">
          Confirmed codes
        </h2>
        <p data-testid="confirmed-count">
          {withCode === 1
            ? "1 product has a confirmed US code."
            : `${withCode} products have a confirmed US code.`}
        </p>
        {withoutCode > 0 && (
          <p className="text-muted">
            {withoutCode === 1
              ? "1 product doesn't yet, so it can't go on a document. "
              : `${withoutCode} products don't yet, so they can't go on a document. `}
            <Link href="/app/review" className="text-brand underline">
              Open the review queue
            </Link>
          </p>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <section
          aria-labelledby="invoice-heading"
          className="border-border bg-surface flex flex-col items-start gap-2 rounded-lg border p-4"
        >
          <h2 id="invoice-heading" className="text-base font-semibold">
            Commercial invoice
          </h2>
          <p className="text-muted text-sm">
            For one shipment: shipper, consignee, Incoterm, and each
            product&apos;s HTS code, origin, quantity and value.
          </p>
          {!canCreate ? (
            <p className="text-muted text-xs">
              Viewers can&apos;t create documents.
            </p>
          ) : withCode === 0 ? (
            <p className="text-muted text-xs">
              Confirm at least one code first.
            </p>
          ) : (
            <Link href="/app/documents/invoice/new" className={primary}>
              New commercial invoice
            </Link>
          )}
        </section>
        <section
          aria-labelledby="sheet-heading"
          className="border-border bg-surface flex flex-col items-start gap-2 rounded-lg border p-4"
        >
          <h2 id="sheet-heading" className="text-base font-semibold">
            Classification sheet
          </h2>
          <p className="text-muted text-sm">
            Every product with a confirmed code: SKU, code, description, origin,
            value, and who confirmed it when. PDF and CSV.
          </p>
          {!canCreate ? (
            <p className="text-muted text-xs">
              Viewers can&apos;t create documents.
            </p>
          ) : withCode === 0 ? (
            <p className="text-muted text-xs">
              Confirm at least one code first.
            </p>
          ) : (
            <CreateSheet />
          )}
        </section>
      </div>

      <section
        aria-labelledby="history-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="history-heading" className="text-base font-semibold">
          History{" "}
          <span className="text-muted text-sm font-normal">
            ({total === 1 ? "1 document" : `${total} documents`}, newest first)
          </span>
        </h2>
        {docs.data.length === 0 ? (
          <p className="border-border bg-surface text-muted rounded-lg border p-4 text-sm">
            No documents yet.
          </p>
        ) : (
          <ul className="border-border bg-surface divide-border flex flex-col divide-y rounded-lg border text-sm">
            {docs.data.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2"
              >
                <Link
                  href={`/app/documents/${d.id}`}
                  className="text-brand min-w-0 break-words underline"
                >
                  {d.title}
                </Link>
                <span className="text-muted text-xs">
                  {kindLabel(d.kind)} · {d.created_at.slice(0, 10)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <nav
            aria-label="Pages of documents"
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
      </section>
    </div>
  );
}
