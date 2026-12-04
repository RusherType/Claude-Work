"use client";

import { useActionState } from "react";
import { secondary } from "@/lib/ui/styles";
import { deleteDocument, type DocState } from "./actions";

const idle: DocState = { status: "idle" };

/** Delete a document, after a confirmation (owners and admins only; the database checks). */
export function DeleteDocument({
  documentId,
  title,
}: {
  documentId: string;
  title: string;
}) {
  const [state, action, pending] = useActionState(deleteDocument, idle);
  return (
    <form
      action={action}
      className="flex flex-col items-end gap-1"
      onSubmit={(e) => {
        if (!window.confirm(`Delete “${title}”? This can't be undone.`))
          e.preventDefault();
      }}
    >
      <input type="hidden" name="documentId" value={documentId} />
      <button type="submit" disabled={pending} className={secondary}>
        {pending ? "Deleting…" : "Delete document"}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-risk text-xs">
          {state.message}
        </p>
      )}
    </form>
  );
}
