/** CD-090: plan wording and the rules the billing page and actions share. */

export const PAID_PLANS = ["starter", "growth", "pro"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];

/** What each paid plan adds (docs/01-prd.md "Pricing"); limits come from billing_plans. */
export const PLAN_FEATURES: Record<PaidPlan, string[]> = {
  starter: ["Landed-cost calculator", "Documents"],
  growth: ["Everything in Starter", "Tariff change alerts", "Shopify sync"],
  pro: ["Everything in Growth", "Priority re-classification", "API access"],
};

export const STATUS_WORDS: Record<string, string> = {
  trialing: "Trial",
  active: "Active",
  past_due: "Payment failed",
  unpaid: "Unpaid",
  canceled: "Canceled",
  incomplete: "Waiting for payment",
  incomplete_expired: "Payment not completed",
  paused: "Paused",
};

export const statusWords = (status: string) =>
  Object.hasOwn(STATUS_WORDS, status) ? STATUS_WORDS[status] : status;

/** Stripe statuses of a subscription that still exists (and still bills, or will). */
export const LIVE_STATUSES = new Set([
  "trialing",
  "active",
  "past_due",
  "unpaid",
  "incomplete",
  "paused",
]);

/**
 * A Stripe subscription that still exists: change it in the portal, don't start another. Read
 * from the plan and status members can see (the trial row is never a Stripe subscription).
 */
export const hasLiveSubscription = (s: { plan: string; status: string }) =>
  s.plan !== "trial" && LIVE_STATUSES.has(s.status);

const DAY = 86_400_000;

/** Whole days left until `endsAt`, rounded up; 0 once it has passed. */
export function daysLeft(endsAt: string, now = new Date()): number {
  return Math.max(
    0,
    Math.ceil((new Date(endsAt).getTime() - now.getTime()) / DAY),
  );
}

/**
 * The trial end to give Stripe Checkout when someone pays before their trial is over, so they
 * keep the days left (Unix seconds). Stripe needs it at least 48 hours ahead: an hour of margin.
 */
export function carriedTrialEnd(
  s: { plan: string; trial_ends_at: string | null },
  now = new Date(),
): number | undefined {
  if (s.plan !== "trial" || !s.trial_ends_at) return undefined;
  const end = new Date(s.trial_ends_at).getTime();
  return end - now.getTime() >= 49 * 3_600_000
    ? Math.floor(end / 1000)
    : undefined;
}

/** CD-091: a person's later workspaces start without a free trial. */
export const NO_TRIAL =
  "This workspace has no free trial: each person gets one, and yours went to the first workspace you created.";

/** CD-091: why a workspace's plan is no longer in force, for the paywall. */
export function planEndedReason(s: {
  plan: string;
  status: string;
  trialEndsAt: string | null;
}): string {
  if (s.plan === "none") return "This workspace has no plan yet.";
  if (s.plan === "trial")
    return s.trialEndsAt
      ? `Your free trial ended on ${s.trialEndsAt.slice(0, 10)}.`
      : NO_TRIAL;
  switch (s.status) {
    case "unpaid":
      return "Your plan is on hold because payments didn't go through.";
    case "incomplete":
      return "Your plan starts once the first payment goes through.";
    case "incomplete_expired":
      return "The first payment for your plan wasn't completed.";
    case "paused":
      return "Your plan is paused.";
    default:
      return "Your plan has ended.";
  }
}

/** CD-091: the products beyond the plan's SKU limit, and what happens to them. */
export function overLimitText(overLimit: number, skuLimit: number): string {
  const n = overLimit.toLocaleString("en-US");
  const products = overLimit === 1 ? `${n} product is` : `${n} products are`;
  const they = overLimit === 1 ? "It" : "They";
  return `${products} over your plan's limit of ${skuLimit.toLocaleString("en-US")} SKUs. ${they} won't be classified until the plan allows more SKUs. Nothing is deleted.`;
}
