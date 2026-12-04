import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CURRENCY_CODES } from "@/lib/catalog/currencies";
import { INCOTERMS } from "@/lib/documents/schema";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";
import { InvoiceForm } from "./invoice-form";
import { paywallFor } from "../../../paywall";

export const metadata: Metadata = {
  title: "New commercial invoice · ClearDuty",
};

const isIncoterm = (v: unknown): v is (typeof INCOTERMS)[number] =>
  typeof v === "string" && (INCOTERMS as readonly string[]).includes(v);
const isCurrency = (v: unknown): v is string =>
  typeof v === "string" && CURRENCY_CODES.includes(v);
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.length <= max ? v : "";

// CD-070: a commercial invoice for products with confirmed codes. The parties, Incoterm and
// currency start as the last invoice's (else the workspace's default Incoterm).
export default async function NewInvoicePage() {
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/sign-in?next=/app/documents/invoice/new");
  if (!ctx.workspace) redirect("/app");
  const blocked = await paywallFor(ctx.workspace);
  if (blocked) return blocked;
  if (ctx.workspace.role === "viewer") redirect("/app/documents");
  const supabase = await createClient();
  if (!supabase) throw new Error("Supabase is not configured");

  // Errors surface through app/app/error.tsx (plain message + retry).
  const [workspace, last] = await Promise.all([
    supabase
      .from("workspaces")
      .select("default_incoterm")
      .eq("id", ctx.workspace.id)
      .maybeSingle(),
    supabase
      .from("documents")
      .select(
        "shipper:meta->>shipper, consignee:meta->>consignee, incoterm:meta->>incoterm, currency:meta->>currency",
      )
      .eq("workspace_id", ctx.workspace.id)
      .eq("kind", "commercial_invoice")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(1)
      .maybeSingle(),
  ]);
  if (workspace.error || last.error)
    throw new Error("Could not load the invoice form");

  const previous = last.data;
  const defaults = {
    date: new Date().toISOString().slice(0, 10),
    currency: isCurrency(previous?.currency) ? previous.currency : "USD",
    incoterm: isIncoterm(previous?.incoterm)
      ? previous.incoterm
      : isIncoterm(workspace.data?.default_incoterm)
        ? workspace.data.default_incoterm
        : "DAP",
    shipper: text(previous?.shipper, 600),
    consignee: text(previous?.consignee, 600),
  };

  return (
    <div className="flex flex-col gap-4">
      <Link href="/app/documents" className="text-brand text-sm underline">
        ← Documents
      </Link>
      <div>
        <h1 className="text-xl font-semibold">New commercial invoice</h1>
        <p className="text-muted mt-1 text-sm">
          Only products with a confirmed US code can go on an invoice. Each line
          takes its code and country of origin from the product.
        </p>
      </div>
      <InvoiceForm defaults={defaults} />
    </div>
  );
}
