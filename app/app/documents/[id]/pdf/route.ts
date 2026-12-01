import { z } from "zod";
import { downloadName } from "@/lib/documents/list";
import { loadDocument } from "@/lib/documents/load";
import {
  classificationSheetPdf,
  commercialInvoicePdf,
} from "@/lib/documents/pdf";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";

const documentId = z.uuid();

// CD-070/071: a document as a PDF, made from its snapshot, for the signed-in member's current
// workspace only.
export async function GET(
  _req: Request,
  ctx: RouteContext<"/app/documents/[id]/pdf">,
) {
  const { id } = await ctx.params;
  if (!documentId.safeParse(id).success)
    return new Response("Not found", { status: 404 });
  const session = await getWorkspaceContext();
  if (!session?.workspace)
    return new Response("Sign in first", { status: 401 });
  const supabase = await createClient();
  if (!supabase) return new Response("Not configured", { status: 503 });

  const doc = await loadDocument(supabase, session.workspace.id, id);
  if (!doc) return new Response("Not found", { status: 404 });
  if (doc === "unreadable")
    return new Response("This document can't be shown", { status: 422 });

  const pdf =
    doc.document.kind === "classification_sheet"
      ? await classificationSheetPdf(doc.document.sheet, {
          title: doc.title,
          createdAt: doc.createdAt,
          workspaceName: session.workspace.name,
        })
      : await commercialInvoicePdf(doc.document.invoice, { title: doc.title });
  return new Response(pdf as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${downloadName(doc.title, id, "pdf")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
