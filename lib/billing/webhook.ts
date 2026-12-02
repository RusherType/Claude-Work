/**
 * CD-090: what a verified Stripe event means for a workspace's subscription. The event has
 * already passed signature verification in the route; its contents are still checked with Zod,
 * and only subscription events change anything.
 */
import { z } from "zod";

export const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

const eventSchema = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9_]{1,250}$/),
  type: z.string().min(1).max(100),
  created: z.number().int().positive(),
  data: z.object({ object: z.unknown() }),
});

const subscriptionSchema = z.object({
  id: z.string().regex(/^sub_[A-Za-z0-9_]{1,250}$/),
  customer: z.union([
    z.string().regex(/^cus_[A-Za-z0-9_]{1,250}$/),
    z.object({ id: z.string().regex(/^cus_[A-Za-z0-9_]{1,250}$/) }),
  ]),
  status: z.string().max(40),
  cancel_at_period_end: z.boolean(),
  trial_end: z.number().int().positive().nullable(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  items: z.object({
    data: z
      .array(
        z.object({
          current_period_end: z.number().int().positive().nullable().optional(),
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
  p_event_created: string;
  p_workspace: string | null;
  p_customer: string;
  p_subscription: string;
  p_status: string;
  p_lookup_key: string;
  p_price: string;
  p_cancel_at_period_end: boolean;
  p_current_period_end: string | null;
  p_trial_end: string | null;
};

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

export type ReadEvent =
  | { kind: "ignored"; type: string }
  | { kind: "invalid"; reason: string }
  | { kind: "subscription"; update: SubscriptionUpdate };

/** A verified event as a subscription update, or why it changes nothing. */
export function readStripeEvent(event: unknown): ReadEvent {
  const e = eventSchema.safeParse(event);
  if (!e.success) return { kind: "invalid", reason: "event" };
  if (!SUBSCRIPTION_EVENTS.has(e.data.type))
    return { kind: "ignored", type: e.data.type };
  const s = subscriptionSchema.safeParse(e.data.data.object);
  if (!s.success) return { kind: "invalid", reason: "subscription" };
  const item = s.data.items.data[0];
  // One price per subscription: the plan. A price without our lookup key matches no plan.
  if (!item.price.lookup_key) return { kind: "invalid", reason: "price" };
  const workspace = z.uuid().safeParse(s.data.metadata?.workspace_id);
  return {
    kind: "subscription",
    update: {
      p_event_id: e.data.id,
      p_event_type: e.data.type,
      p_event_created: iso(e.data.created),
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
      p_current_period_end: item.current_period_end
        ? iso(item.current_period_end)
        : null,
      p_trial_end: s.data.trial_end ? iso(s.data.trial_end) : null,
    },
  };
}
