import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { readDocument, type StoredDocument } from "./stored";

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;

export type LoadedDocument = {
  id: string;
  title: string;
  createdAt: string;
  document: StoredDocument;
};

/**
 * One document of the workspace (RLS also limits it to the member's workspaces): null when there
 * is none, "unreadable" when its snapshot is not one we can show. Throws when the read fails.
 */
export async function loadDocument(
  supabase: Client,
  workspaceId: string,
  id: string,
): Promise<LoadedDocument | "unreadable" | null> {
  const { data, error } = await supabase
    .from("documents")
    .select("id, kind, title, meta, created_at")
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the document");
  if (!data) return null;
  const document = readDocument(data.kind, data.meta);
  if (!document) return "unreadable";
  return {
    id: data.id,
    title: data.title,
    createdAt: data.created_at,
    document,
  };
}
