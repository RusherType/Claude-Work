import { isOwner } from "@/lib/auth/roles";
import { getBilling } from "@/lib/billing/access";
import { getWorkspaceContext } from "@/lib/workspace";
import { Paywall } from "./paywall";

// CD-091: the pages a plan pays for. Once the workspace's plan has ended they show the paywall
// instead (billing, team and platform admin live outside this group and stay reachable). The
// database refuses changes on its own too (0010_limits.sql), so this is what people see, not the
// only guard.
export default async function PaidLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getWorkspaceContext();
  // No workspace yet: the dashboard offers to create one.
  if (!ctx?.workspace) return children;
  const billing = await getBilling(ctx.workspace.id);
  if (billing && !billing.hasAccess)
    return <Paywall billing={billing} isOwner={isOwner(ctx.workspace.role)} />;
  return children;
}
