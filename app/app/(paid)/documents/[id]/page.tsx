import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { formatHtsCode } from "@/lib/catalog/listing";
import { loadDocument } from "@/lib/documents/load";
import {
  STATUS_WORDS,
  type ClassificationSheet,
  type CommercialInvoice,
} from "@/lib/documents/stored";
import { createClient } from "@/lib/supabase/server";
import { formatMoney, invoiceTotals } from "@/lib/tariff/money";
import { primary, secondary } from "@/lib/ui/styles";
import { getWorkspaceContext } from "@/lib/workspace";
import { DeleteDocument } from "../delete-document";
import { paywallFor } from "../../paywall";

export const metadata: Metadata = { title: "Document · ClearDuty" };

const documentId = z.uuid();

// CD-070/071: a document as it was made (its snapshot), with its downloads.
export default async function DocumentPage(
  props: PageProps<"/app/documents/[id]">,
) {
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/sign-in?next=/app/documents");
  if (!ctx.workspace) redirect("/app");
  const blocked = await paywallFor(ctx.workspace);
  if (blocked) return blocked;
  const { id } = await props.params;
  const { created } = await props.searchParams;
  if (!documentId.safeParse(id).success) notFound();
  const supabase = await createClient();
  if (!supabase) throw new Error("Supabase is not configured");

  const doc = await loadDocument(supabase, ctx.workspace.id, id);
  if (!doc) notFound();
  const canDelete =
    ctx.workspace.role === "owner" || ctx.workspace.role === "admin";

  return (
    <div className="flex flex-col gap-4">
      <Link href="/app/documents" className="text-brand text-sm underline">
        ← Documents
      </Link>
      {doc === "unreadable" ? (
        <>
          <p role="alert" className="text-risk text-sm">
            This document is not in a form we can show. Create it again from
            Documents.
          </p>
          {canDelete && (
            <div className="flex">
              <DeleteDocument documentId={id} title="this document" />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold break-words">{doc.title}</h1>
              <p className="text-muted mt-1 text-sm">
                Created {doc.createdAt.slice(0, 10)}
              </p>
            </div>
            <div className="flex flex-wrap items-start gap-2">
              <a
                href={`/app/documents/${doc.id}/pdf`}
                className={primary}
                download
              >
                Download PDF
              </a>
              {doc.document.kind === "classification_sheet" && (
                <a
                  href={`/app/documents/${doc.id}/csv`}
                  className={secondary}
                  download
                >
                  Download CSV
                </a>
              )}
              {canDelete && (
                <DeleteDocument documentId={doc.id} title={doc.title} />
              )}
            </div>
          </div>
          {created === "1" && (
            <p role="status" className="text-confirmed text-sm">
              Document created.
            </p>
          )}
          {doc.document.kind === "classification_sheet" ? (
            <SheetView sheet={doc.document.sheet} />
          ) : (
            <InvoiceView invoice={doc.document.invoice} />
          )}
        </>
      )}
    </div>
  );
}

const th = "px-3 py-2 text-left font-medium";
const td = "px-3 py-2 align-top";

function SheetView({ sheet }: { sheet: ClassificationSheet }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted text-sm">
        {sheet.lines.length === 1
          ? "1 product"
          : `${sheet.lines.length} products`}{" "}
        with a confirmed US code.
        {sheet.excluded > 0 &&
          ` ${sheet.excluded} without one ${sheet.excluded === 1 ? "is" : "are"} not listed.`}
      </p>
      <div className="border-border bg-surface overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[48rem] text-sm">
          <caption className="sr-only">Products on this sheet</caption>
          <thead className="border-border border-b">
            <tr>
              <th scope="col" className={th}>
                SKU
              </th>
              <th scope="col" className={th}>
                Product
              </th>
              <th scope="col" className={th}>
                HTS code
              </th>
              <th scope="col" className={th}>
                Origin
              </th>
              <th scope="col" className={`${th} text-right`}>
                Customs value
              </th>
              <th scope="col" className={th}>
                Status
              </th>
              <th scope="col" className={th}>
                Confirmed by, on
              </th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {sheet.lines.map((l, i) => (
              <tr key={i}>
                <td className={`${td} font-mono text-xs`}>{l.sku ?? ""}</td>
                <td className={td}>
                  {l.title}
                  {l.description && (
                    <p className="text-muted text-xs break-words">
                      {l.description}
                    </p>
                  )}
                </td>
                <td className={`${td} font-mono`}>{formatHtsCode(l.code)}</td>
                <td className={td}>{l.origin ?? ""}</td>
                <td className={`${td} text-right`}>
                  {l.value && l.currency
                    ? formatMoney(l.value, l.currency)
                    : ""}
                </td>
                <td className={td}>{STATUS_WORDS[l.status]}</td>
                <td className={td}>
                  {[l.confirmed_by, l.confirmed_on].filter(Boolean).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InvoiceView({ invoice }: { invoice: CommercialInvoice }) {
  const totals = invoiceTotals(
    invoice.lines.map((l) => ({
      unitValue: l.unit_value,
      quantity: l.quantity,
    })),
  );
  const money = (s: string) => formatMoney(s, invoice.currency);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted text-sm">
        Invoice {invoice.number} · {invoice.date} · Incoterms 2020{" "}
        {invoice.incoterm} · {invoice.currency}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Party heading="Shipper / exporter" text={invoice.shipper} />
        <Party heading="Consignee" text={invoice.consignee} />
      </div>
      <div className="border-border bg-surface overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="sr-only">Lines on this invoice</caption>
          <thead className="border-border border-b">
            <tr>
              <th scope="col" className={th}>
                Product
              </th>
              <th scope="col" className={th}>
                HTS code
              </th>
              <th scope="col" className={th}>
                Origin
              </th>
              <th scope="col" className={`${th} text-right`}>
                Quantity
              </th>
              <th scope="col" className={`${th} text-right`}>
                Unit value
              </th>
              <th scope="col" className={`${th} text-right`}>
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {invoice.lines.map((l, i) => (
              <tr key={i}>
                <td className={td}>
                  {l.title}
                  {l.sku && (
                    <span className="text-muted font-mono text-xs">
                      {" "}
                      {l.sku}
                    </span>
                  )}
                  {l.description && (
                    <p className="text-muted text-xs break-words">
                      {l.description}
                    </p>
                  )}
                </td>
                <td className={`${td} font-mono`}>{formatHtsCode(l.code)}</td>
                <td className={td}>{l.origin}</td>
                <td className={`${td} text-right`}>
                  {l.quantity.toLocaleString("en-US")}
                </td>
                <td className={`${td} text-right`}>{money(l.unit_value)}</td>
                <td className={`${td} text-right`}>{money(totals.lines[i])}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-border border-t font-semibold">
            <tr>
              <th scope="row" colSpan={5} className={`${td} text-right`}>
                Total ({invoice.incoterm})
              </th>
              <td className={`${td} text-right`} data-testid="invoice-total">
                {money(totals.total)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function Party({ heading, text }: { heading: string; text: string }) {
  return (
    <section className="border-border bg-surface rounded-lg border p-4 text-sm">
      <h2 className="mb-1 font-medium">{heading}</h2>
      <p className="break-words whitespace-pre-line">{text}</p>
    </section>
  );
}
