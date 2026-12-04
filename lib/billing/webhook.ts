/**
 * CD-090: what a verified Stripe event means for a workspace's subscription. The route has
 * already checked the signature. The event itself is used only to find which subscription
 * changed (and as the idempotency key); the state applied is the subscription as the route
 * fetches it from Stripe at that moment, ordered by when it was asked for, so events delivered
 * late, out of order or handled at the same time can't leave an old state behind. The shape is
 * the SDK's pinned API version whatever the endpoint's.
 */
import { z } from "zod";

export const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "incomplete",
  "incomplete_expired",
  "paused",
] as const;

const stripeId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_]{1,250}$`));
const seconds = z.number().int().positive();

const eventSchema = z.object({
  id: stripeId("evt"),
  type: z.string().min(1).max(100),
  created: seconds,
  data: z.object({ object: z.object({ id: z.string().max(255) }).loose() }),
});

const subscriptionSchema = z.object({
  id: stripeId("sub"),
  customer: z.union([stripeId("cus"), z.object({ id: stripeId("cus") })]),
  status: z.enum(SUBSCRIPTION_STATUSES),
  cancel_at_period_end: z.boolean(),
  cancel_at: seconds.nullable().optional(),
  trial_end: seconds.nullable(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  items: z.object({
    data: z
      .array(
        z.object({
          current_period_end: seconds.nullable().optional(),
          price: z.object({
            id: z.string().max(255),
            lookup_key: z.string().max(200).nullable(),
          }),
        }),
      )
      .min(1),
  }),
});

/** The arguments of apply_stripe_subscription (0009_billing.sql). */
export type SubscriptionUpdate = {
  p_event_id: string;
  p_event_type: string;
  p_fetched_at: string;
  p_workspace: string | null;
  p_customer: string;
  p_subscription: string;
  p_status: string;
  p_lookup_key: string;
  p_price: string;
  p_cancel_at_period_end: boolean;
  p_cancel_at: string | null;
  p_current_period_end: string | null;
  p_trial_end: string | null;
};

export type EventRef = { id: string; type: string; created: number };

const iso = (s: number) => new Date(s * 1000).toISOString();

export type ReadEvent =
  | { kind: "ignored"; event?: EventRef }
  | { kind: "invalid"; reason: string; event?: EventRef }
  | { kind: "subscription"; event: EventRef; subscriptionId: string };

/** A verified event: a subscription to fetch, or why it changes nothing. */
export function readStripeEvent(event: unknown): ReadEvent {
  const e = eventSchema.safeParse(event);
  if (!e.success) return { kind: "invalid", reason: "event" };
  const ref = { id: e.data.id, type: e.data.type, created: e.data.created };
  if (!SUBSCRIPTION_EVENTS.has(ref.type))
    return { kind: "ignored", event: ref };
  const id = stripeId("sub").safeParse(e.data.data.object.id);
  if (!id.success)
    return { kind: "invalid", reason: "subscription id", event: ref };
  return { kind: "subscription", event: ref, subscriptionId: id.data };
}

export type ReadSubscription =
  | { kind: "update"; update: SubscriptionUpdate }
  | { kind: "invalid"; reason: string };

/** The subscription as fetched from Stripe, as the database function's arguments. */
export function subscriptionUpdate(
  event: EventRef,
  subscription: unknown,
  fetchedAt: Date,
): ReadSubscription {
  const s = subscriptionSchema.safeParse(subscription);
  if (!s.success) return { kind: "invalid", reason: "subscription" };
  const item = s.data.items.data[0];
  // One price per subscription: the plan. A price without our lookup key matches no plan.
  if (!item.price.lookup_key) return { kind: "invalid", reason: "price" };
  const workspace = z.uuid().safeParse(s.data.metadata?.workspace_id);
  return {
    kind: "update",
    update: {
      p_event_id: event.id,
      p_event_type: event.type,
      p_fetched_at: fetchedAt.toISOString(),
      p_workspace: workspace.success ? workspace.data : null,
      p_customer:
        typeof s.data.customer === "string"
          ? s.data.customer
          : s.data.customer.id,
      p_subscription: s.data.id,
      p_status: s.data.status,
      p_lookup_key: item.price.lookup_key,
      p_price: item.price.id,
      p_cancel_at_period_end: s.data.cancel_at_period_end,
      p_cancel_at: s.data.cancel_at ? iso(s.data.cancel_at) : null,
      p_current_period_end: item.current_period_end
        ? iso(item.current_period_end)
        : null,
      p_trial_end: s.data.trial_end ? iso(s.data.trial_end) : null,
    },
  };
}
