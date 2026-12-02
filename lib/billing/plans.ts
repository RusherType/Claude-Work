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

type SubscriptionState = {
  status: string;
  stripe_subscription_id: string | null;
};

/** A Stripe subscription that still exists: change it in the portal, don't start another. */
export const hasLiveSubscription = (s: SubscriptionState) =>
  !!s.stripe_subscription_id &&
  s.status !== "canceled" &&
  s.status !== "incomplete_expired";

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
