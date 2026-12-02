import { describe, expect, it } from "vitest";
import { subscription, subscriptionEvent, WS } from "@/tests/fixtures/stripe";
import { readStripeEvent, subscriptionUpdate } from "./webhook";

const ref = {
  id: "evt_1Abc",
  type: "customer.subscription.updated",
  created: 1_764_583_200,
};
// When the route got the subscription from Stripe: the order states are applied in.
const at = new Date("2026-12-02T10:00:00.123Z");

describe("readStripeEvent", () => {
  it("names the subscription to fetch from a subscription event", () => {
    expect(readStripeEvent(subscriptionEvent())).toEqual({
      kind: "subscription",
      event: ref,
      subscriptionId: "sub_1Abc",
    });
  });

  it("ignores other event types, and refuses shapes it doesn't expect", () => {
    expect(
      readStripeEvent(subscriptionEvent({ type: "invoice.paid" })),
    ).toEqual({ kind: "ignored", event: { ...ref, type: "invoice.paid" } });
    expect(
      readStripeEvent({ ...subscriptionEvent(), id: "1; drop table" }),
    ).toEqual({ kind: "invalid", reason: "event" });
    expect(
      readStripeEvent({ ...subscriptionEvent(), created: "yesterday" }),
    ).toMatchObject({ kind: "invalid" });
    expect(
      readStripeEvent(subscriptionEvent({}, { id: "cus_wrong" })),
    ).toMatchObject({ kind: "invalid", reason: "subscription id" });
  });
});

describe("subscriptionUpdate", () => {
  it("reads the fetched subscription into the database function's arguments", () => {
    expect(subscriptionUpdate(ref, subscription(), at)).toEqual({
      kind: "update",
      update: {
        p_event_id: "evt_1Abc",
        p_event_type: "customer.subscription.updated",
        p_fetched_at: "2026-12-02T10:00:00.123Z",
        p_workspace: WS,
        p_customer: "cus_1Abc",
        p_subscription: "sub_1Abc",
        p_status: "active",
        p_lookup_key: "clearduty_growth_monthly",
        p_price: "price_1Growth",
        p_cancel_at_period_end: false,
        p_cancel_at: null,
        p_current_period_end: "2026-01-01T10:00:00.000Z",
        p_trial_end: null,
      },
    });
  });

  it("accepts an expanded customer, dates to cancel and end the trial, and no usable workspace id", () => {
    expect(
      subscriptionUpdate(
        ref,
        subscription({
          customer: { id: "cus_1Abc", object: "customer" },
          trial_end: 1_765_000_000,
          cancel_at: 1_766_000_000,
          metadata: { workspace_id: "not-a-uuid" },
        }),
        at,
      ),
    ).toMatchObject({
      kind: "update",
      update: {
        p_customer: "cus_1Abc",
        p_workspace: null,
        p_trial_end: new Date(1_765_000_000 * 1000).toISOString(),
        p_cancel_at: new Date(1_766_000_000 * 1000).toISOString(),
      },
    });
  });

  it("refuses an unknown status, a price without our lookup key and other shapes", () => {
    for (const [object, reason] of [
      [subscription({ status: "frozen" }), "subscription"],
      [subscription({ items: { data: [] } }), "subscription"],
      [subscription({ customer: 42 }), "subscription"],
      [
        subscription({
          items: {
            data: [
              {
                current_period_end: 1,
                price: { id: "price_x", lookup_key: null },
              },
            ],
          },
        }),
        "price",
      ],
    ] as [unknown, string][])
      expect(subscriptionUpdate(ref, object, at)).toEqual({
        kind: "invalid",
        reason,
      });
  });
});
