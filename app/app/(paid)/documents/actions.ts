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
import { documentFailure } from "@/lib/documents/errors";
import { FIELD_MESSAGES, invoiceInputSchema } from "@/lib/documents/schema";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";
import { planInForce } from "@/lib/billing/access";
import { PLAN_ENDED_MESSAGE } from "@/lib/billing/plan-ended";

// CD-070/071: create, search for and delete documents. The database builds each document from
// confirmed data (0008_documents.sql); from the browser come only what a person types on an
// invoice (number, date, parties, quantities and values) and which products it lists.

export type { ProductHit, SearchResult };

export type DocState =
  | { status: "idle" }
  | { status: "error"; message: string; errors?: Record<string, string> };

const MAX_PAYLOAD = 64 * 1024;
const ENDED = "Your session has ended. Sign in again.";
const VIEWER =
  "Viewers can't create documents. Ask an owner or admin to change your role.";

async function session() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();
  if (!ctx?.workspace || !supabase) return null;
  return { workspace: ctx.workspace, supabase };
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

/** Zod issues keyed like the form ("number", "items.0.quantity"), one message per field. */
function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".") || "form";
    out[path] ??= Object.hasOwn(FIELD_MESSAGES, path)
      ? FIELD_MESSAGES[path]
      : issue.message;
  }
  return out;
}

export async function searchInvoiceProducts(
  query: string,
): Promise<SearchResult> {
  const q = productQuery.safeParse(query);
  if (!q.success) return { ok: false, message: QUERY_TOO_LONG };
  const s = await session();
  if (!s) return { ok: false, message: ENDED };
  if (!(await planInForce(s.workspace.id)))
    return { ok: false, message: PLAN_ENDED_MESSAGE };
  return searchCatalog(s.supabase, s.workspace.id, q.data);
}

/** CD-071: a classification sheet of every product with a confirmed code. */
export async function createSheet(): Promise<DocState> {
  const s = await session();
  if (!s) return { status: "error", message: ENDED };
  if (s.workspace.role === "viewer")
    return { status: "error", message: VIEWER };
  const { data: id, error } = await s.supabase.rpc(
    "create_classification_sheet",
    { p_workspace: s.workspace.id },
  );
  if (error || !id)
    return { status: "error", message: documentFailure(error).message };
  revalidatePath("/app/documents");
  redirect(`/app/documents/${id}?created=1`);
}

/** CD-070: a commercial invoice for the products and quantities on the form. */
export async function createInvoice(
  _prev: DocState,
  form: FormData,
): Promise<DocState> {
  const parsed = invoiceInputSchema.safeParse(readPayload(form));
  if (!parsed.success)
    return {
      status: "error",
      message: "Fix the highlighted fields.",
      errors: fieldErrors(parsed.error),
    };
  const s = await session();
  if (!s) return { status: "error", message: ENDED };
  if (s.workspace.role === "viewer")
    return { status: "error", message: VIEWER };
  const i = parsed.data;
  const { data: id, error } = await s.supabase.rpc(
    "create_commercial_invoice",
    {
      p_workspace: s.workspace.id,
      p_invoice: {
        number: i.number,
        date: i.date,
        currency: i.currency,
        incoterm: i.incoterm,
        shipper: i.shipper,
        consignee: i.consignee,
      },
      p_items: i.items.map((l) => ({
        product_id: l.productId,
        quantity: l.quantity,
        unit_value: l.unitValue,
      })),
    },
  );
  if (error || !id) {
    const failure = documentFailure(error);
    return failure.field
      ? {
          status: "error",
          message: "Fix the highlighted fields.",
          errors: { [failure.field]: failure.message },
        }
      : { status: "error", message: failure.message };
  }
  revalidatePath("/app/documents");
  redirect(`/app/documents/${id}?created=1`);
}

const deleteSchema = z.object({ documentId: z.uuid() });

/** Owners and admins delete a document (delete_document checks the role and logs it). */
export async function deleteDocument(
  _prev: DocState,
  form: FormData,
): Promise<DocState> {
  const parsed = deleteSchema.safeParse({ documentId: form.get("documentId") });
  if (!parsed.success)
    return { status: "error", message: "Reload the page and try again." };
  const s = await session();
  if (!s) return { status: "error", message: ENDED };
  const { error } = await s.supabase.rpc("delete_document", {
    p_document: parsed.data.documentId,
  });
  if (error)
    return {
      status: "error",
      message:
        error.code === "42501"
          ? "Only an owner or admin can delete a document."
          : "Couldn't delete the document because of a problem on our side. Try again.",
    };
  revalidatePath("/app/documents");
  redirect("/app/documents?deleted=1");
}
