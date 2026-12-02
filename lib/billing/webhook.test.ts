import { describe, expect, it } from "vitest";
import { subscriptionEvent, WS } from "./fixtures";
import { readStripeEvent } from "./webhook";

describe("readStripeEvent", () => {
  it("reads a subscription event into the database function's arguments", () => {
    expect(readStripeEvent(subscriptionEvent())).toEqual({
      kind: "subscription",
      update: {
        p_event_id: "evt_1Abc",
        p_event_type: "customer.subscription.updated",
        p_event_created: "2025-12-01T10:00:00.000Z",
        p_workspace: WS,
        p_customer: "cus_1Abc",
        p_subscription: "sub_1Abc",
        p_status: "active",
        p_lookup_key: "clearduty_growth_monthly",
        p_price: "price_1Growth",
        p_cancel_at_period_end: false,
        p_current_period_end: "2026-01-01T10:00:00.000Z",
        p_trial_end: null,
      },
    });
  });

  it("accepts an expanded customer, a trial end, and no usable workspace id", () => {
    const read = readStripeEvent(
      subscriptionEvent(
        {},
        {
          customer: { id: "cus_1Abc", object: "customer" },
          trial_end: 1_765_000_000,
          metadata: { workspace_id: "not-a-uuid" },
        },
      ),
    );
    expect(read).toMatchObject({
      kind: "subscription",
      update: {
        p_customer: "cus_1Abc",
        p_workspace: null,
        p_trial_end: new Date(1_765_000_000 * 1000).toISOString(),
      },
    });
  });

  it("ignores other event types", () => {
    expect(
      readStripeEvent(subscriptionEvent({ type: "invoice.paid" })),
    ).toEqual({ kind: "ignored", type: "invoice.paid" });
  });

  it("refuses shapes it doesn't expect", () => {
    for (const [event, reason] of [
      [{ ...subscriptionEvent(), id: "1; drop table" }, "event"],
      [{ ...subscriptionEvent(), created: "yesterday" }, "event"],
      [subscriptionEvent({}, { id: "cus_wrong" }), "subscription"],
      [subscriptionEvent({}, { items: { data: [] } }), "subscription"],
      [subscriptionEvent({}, { customer: 42 }), "subscription"],
      [
        subscriptionEvent(
          {},
          {
            items: {
              data: [
                {
                  current_period_end: 1,
                  price: { id: "price_x", lookup_key: null },
                },
              ],
            },
          },
        ),
        "price",
      ],
    ] as [unknown, string][])
      expect(readStripeEvent(event)).toEqual({ kind: "invalid", reason });
  });
});
