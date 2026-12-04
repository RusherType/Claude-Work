import Link from "next/link";
import { isOwner } from "@/lib/auth/roles";
import { getBilling, type Billing } from "@/lib/billing/access";
import { planEndedReason } from "@/lib/billing/plans";
import { primary } from "@/lib/ui/styles";
import type { WorkspaceSummary } from "@/lib/workspace";

/**
 * CD-091: every page in this route group calls this first, before loading anything, and shows
 * what it returns instead of its content once the workspace's plan has ended. (A layout can't do
 * it: it doesn't run again on client navigation, and the page would still render behind it.) A
 * unit test checks that every page here calls it. The database refuses changes on its own too.
 */
export async function paywallFor(
  workspace: WorkspaceSummary,
): Promise<React.ReactNode | null> {
  const billing = await getBilling(workspace.id);
  if (!billing || billing.hasAccess) return null;
  return <Paywall billing={billing} isOwner={isOwner(workspace.role)} />;
}

function Paywall({ billing, isOwner }: { billing: Billing; isOwner: boolean }) {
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
