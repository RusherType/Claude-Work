import { z } from "zod";
import { classificationSheetCsv } from "@/lib/documents/csv";
import { downloadName } from "@/lib/documents/list";
import { loadDocument } from "@/lib/documents/load";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";

const documentId = z.uuid();

// CD-071: a classification sheet as CSV, made from its snapshot, for the signed-in member's
// current workspace only.
export async function GET(
  _req: Request,
  ctx: RouteContext<"/app/documents/[id]/csv">,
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
  // Only a classification sheet has a CSV.
  if (doc.document.kind !== "classification_sheet")
    return new Response("Not found", { status: 404 });

  // A byte-order mark, so Excel reads the file as UTF-8.
  return new Response(`\uFEFF${classificationSheetCsv(doc.document.sheet)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${downloadName(doc.title, id, "csv")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
