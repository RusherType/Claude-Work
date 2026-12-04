import Link from "next/link";
import type { Billing } from "@/lib/billing/access";
import { planEndedReason } from "@/lib/billing/plans";
import { primary } from "@/lib/ui/styles";

/** CD-091: what every paid page shows once the workspace's plan has ended. */
export function Paywall({
  billing,
  isOwner,
}: {
  billing: Billing;
  isOwner: boolean;
}) {
  return (
    <section
      aria-labelledby="paywall-heading"
      className="border-border bg-surface flex flex-col items-start gap-3 rounded-lg border p-6"
    >
      <h1 id="paywall-heading" className="text-xl font-semibold">
        Choose a plan to keep using ClearDuty
      </h1>
      <p className="text-sm">{planEndedReason(billing)}</p>
      <p className="text-muted text-sm">
        Your catalog, codes, quotes and documents are kept. Nothing has been
        deleted, and everything is back as soon as a plan is active.
        {billing.plan === "trial" && " Each person gets one free trial."}
      </p>
      {isOwner ? (
        <Link href="/app/settings/billing" className={primary}>
          Choose a plan
        </Link>
      ) : (
        <p className="text-sm font-medium">
          Ask the workspace owner to choose a plan in Billing.
        </p>
      )}
    </section>
  );
}
