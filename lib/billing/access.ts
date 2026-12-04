import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * CD-091: the workspace's billing state as the app shows it (`workspace_billing`, members only,
 * 0010_limits.sql): whether the plan is in force, and its products against the plan's SKU limit.
 * A workspace without a subscription row has no plan in force. Null only when it can't be read
 * (pages then show their content; the database still refuses changes once a plan has ended).
 * Read once per request.
 */
export type Billing = {
  hasAccess: boolean;
  plan: string;
  status: string;
  trialEndsAt: string | null;
  skuLimit: number;
  skus: number;
  overLimit: number;
};

export const getBilling = cache(async function getBilling(
  workspaceId: string,
): Promise<Billing | null> {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .rpc("workspace_billing", { p_workspace: workspaceId })
    .maybeSingle();
  if (error) return null;
  if (!data)
    return {
      hasAccess: false,
      plan: "none",
      status: "none",
      trialEndsAt: null,
      skuLimit: 0,
      skus: 0,
      overLimit: 0,
    };
  return {
    hasAccess: data.has_access,
    plan: data.plan,
    status: data.status,
    trialEndsAt: data.trial_ends_at,
    skuLimit: data.sku_limit,
    skus: Number(data.skus),
    overLimit: Number(data.over_limit),
  };
});

/** Whether the workspace may use the paid features now (server actions ask before working). */
export async function planInForce(workspaceId: string): Promise<boolean> {
  const billing = await getBilling(workspaceId);
  return billing === null || billing.hasAccess;
}

/** Of these products (a page of them), the ids beyond the plan's SKU limit. */
export async function overLimitIds(
  workspaceId: string,
  productIds: string[],
): Promise<Set<string>> {
  if (productIds.length === 0) return new Set();
  const supabase = await createClient();
  if (!supabase) return new Set();
  const { data, error } = await supabase.rpc("over_limit_products", {
    p_workspace: workspaceId,
    p_ids: productIds.slice(0, 500),
  });
  if (error || !data) return new Set();
  return new Set(data.map((r) => r.id));
}
