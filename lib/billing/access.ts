import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * CD-091: the workspace's billing state as the app shows it, read with the member's own rights
 * (`workspace_billing`, 0010_limits.sql): whether the plan is in force, and its products against
 * the plan's SKU limit. Null when it can't be read; pages then show their content (the database
 * still refuses changes once a plan has ended).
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

export async function getBilling(workspaceId: string): Promise<Billing | null> {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .rpc("workspace_billing", { p_workspace: workspaceId })
    .maybeSingle();
  if (error || !data) return null;
  return {
    hasAccess: data.has_access,
    plan: data.plan,
    status: data.status,
    trialEndsAt: data.trial_ends_at,
    skuLimit: data.sku_limit,
    skus: Number(data.skus),
    overLimit: Number(data.over_limit),
  };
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
