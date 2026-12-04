"use server";

import { revalidatePath } from "next/cache";
import { importBatchSchema } from "@/lib/catalog/import";
import {
  type BatchResult,
  importFailure as failure,
  REJECTED,
} from "@/lib/catalog/import-errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { listMyWorkspaces } from "@/lib/workspace";

// CD-022: one batch of already-checked rows per call. The browser checks every row first; this
// re-validates the whole batch with the same schema, and the database (RLS plus import_products)
// is the real enforcement.

export type { BatchResult } from "@/lib/catalog/import-errors";

const WRITE_ROLES = new Set(["owner", "admin", "member"]);

export async function importProductBatch(input: unknown): Promise<BatchResult> {
  const parsed = importBatchSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", retryable: false, message: REJECTED };
  }
  const user = await getCurrentUser();
  if (!user) {
    return {
      status: "error",
      retryable: false,
      message:
        "Your session has ended. Sign in again, then import the remaining rows.",
    };
  }
  const workspace = (await listMyWorkspaces(user.id)).find(
    (w) => w.id === parsed.data.workspaceId,
  );
  if (!workspace || !WRITE_ROLES.has(workspace.role)) {
    return failure({ code: "42501" });
  }

  const supabase = await createClient();
  if (!supabase) return failure({});
  const { data, error } = await supabase.rpc("import_products", {
    p_workspace_id: workspace.id,
    p_rows: parsed.data.rows,
  });
  if (error || !data?.[0]) return failure(error ?? {});
  revalidatePath("/app", "layout");
  return { status: "ok", ...data[0] };
}
