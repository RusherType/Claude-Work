"use client";

import { useActionState } from "react";
import { primary, secondary } from "@/lib/ui/styles";
import { openPortal, startCheckout, type BillingState } from "./actions";

const idle: BillingState = { status: "idle" };

/** Go to Stripe Checkout for one plan. */
export function ChoosePlan({ plan, name }: { plan: string; name: string }) {
  const [state, action, pending] = useActionState(startCheckout, idle);
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="plan" value={plan} />
      <button type="submit" disabled={pending} className={primary}>
        {pending ? "Opening checkout…" : `Choose ${name}`}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-risk text-xs">
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Open Stripe's Customer Portal: change plan, card, invoices, or cancel. */
export function ManageBilling() {
  const [state, action, pending] = useActionState(openPortal, idle);
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <button type="submit" disabled={pending} className={secondary}>
        {pending ? "Opening…" : "Manage billing"}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-risk text-xs">
          {state.message}
        </p>
      )}
    </form>
  );
}
