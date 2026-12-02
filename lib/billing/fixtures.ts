/** CD-090 test data: a Stripe subscription event as the webhook receives it. */

export const WS = "11111111-1111-4111-8111-111111111111";

export const subscriptionEvent = (
  over: Record<string, unknown> = {},
  object: Record<string, unknown> = {},
) => ({
  id: "evt_1Abc",
  type: "customer.subscription.updated",
  created: 1_764_583_200, // 2025-12-01T10:00:00Z
  data: {
    object: {
      id: "sub_1Abc",
      object: "subscription",
      customer: "cus_1Abc",
      status: "active",
      cancel_at_period_end: false,
      trial_end: null,
      metadata: { workspace_id: WS },
      items: {
        data: [
          {
            current_period_end: 1_767_261_600, // 2026-01-01T10:00:00Z
            price: {
              id: "price_1Growth",
              lookup_key: "clearduty_growth_monthly",
            },
          },
        ],
      },
      ...object,
    },
  },
  ...over,
});
