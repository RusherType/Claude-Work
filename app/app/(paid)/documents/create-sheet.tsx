"use client";

import { useActionState } from "react";
import { primary } from "@/lib/ui/styles";
import { createSheet, type DocState } from "./actions";

const idle: DocState = { status: "idle" };

/** Make a classification sheet of every confirmed code, then open it. */
export function CreateSheet() {
  const [state, action, pending] = useActionState(createSheet, idle);
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <button type="submit" disabled={pending} className={primary}>
        {pending ? "Creating…" : "Create classification sheet"}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-risk text-xs">
          {state.message}
        </p>
      )}
    </form>
  );
}
