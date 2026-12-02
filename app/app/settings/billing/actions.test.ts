import { beforeEach, describe, expect, it, vi } from "vitest";

// CD-090: Checkout and the portal with Stripe, Supabase, the session and navigation mocked. The
// point: only owners and admins reach Stripe, the workspace travels in the metadata the webhook
// reads, trial days are kept, and failures come back as messages, never as a half-done state.

const WS = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({
  getWorkspaceContext: vi.fn(),
  stripe: null as unknown,
  rows: {} as Record<string, unknown>,
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));
const prices = { list: vi.fn() };
const checkout = { create: vi.fn() };
const portal = { create: vi.fn() };

vi.mock("@/lib/workspace", () => ({
  getWorkspaceContext: mocks.getWorkspaceContext,
}));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => mocks.stripe }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data: mocks.rows[table] ?? null,
          error: null,
        }),
      };
      return b;
    },
  }),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "http://localhost:3000" }),
}));

const { openPortal, startCheckout } = await import("./actions");
const idle = { status: "idle" as const };
const form = (plan: string) => {
  const f = new FormData();
  f.set("plan", plan);
  return f;
};
const as = (role: string) =>
  mocks.getWorkspaceContext.mockResolvedValue({
    user: { id: "u1", email: "owner@example.com" },
    workspace: { id: WS, name: "Acme", role },
    workspaces: [],
  });
const trialRow = (over: Record<string, unknown> = {}) => ({
  plan: "trial",
  status: "trialing",
  trial_ends_at: new Date(Date.now() + 10 * 86_400_000).toISOString(),
  stripe_customer_id: null,
  stripe_subscription_id: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  as("owner");
  mocks.stripe = {
    prices,
    checkout: { sessions: checkout },
    billingPortal: { sessions: portal },
  };
  mocks.rows = {
    subscriptions: trialRow(),
    billing_plans: { lookup_key: "clearduty_growth_monthly" },
  };
  prices.list.mockResolvedValue({ data: [{ id: "price_growth" }] });
  checkout.create.mockResolvedValue({
    url: "https://checkout.stripe.com/c/pay/cs_1",
  });
  portal.create.mockResolvedValue({
    url: "https://billing.stripe.com/p/session/1",
  });
});

describe("startCheckout", () => {
  it("sends an owner to Checkout for the plan's price, with the workspace and trial days kept", async () => {
    await expect(startCheckout(idle, form("growth"))).rejects.toThrow(
      "REDIRECT https://checkout.stripe.com/c/pay/cs_1",
    );
    expect(prices.list).toHaveBeenCalledWith({
      lookup_keys: ["clearduty_growth_monthly"],
      active: true,
      limit: 1,
    });
    const params = checkout.create.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price: "price_growth", quantity: 1 }],
      customer_email: "owner@example.com",
      client_reference_id: WS,
      metadata: { workspace_id: WS },
      subscription_data: {
        metadata: { workspace_id: WS },
        trial_end: Math.floor(
          Date.parse(
            (mocks.rows.subscriptions as { trial_ends_at: string })
              .trial_ends_at,
          ) / 1000,
        ),
      },
      success_url:
        "http://localhost:3000/app/settings/billing?checkout=success",
      cancel_url:
        "http://localhost:3000/app/settings/billing?checkout=cancelled",
    });
    expect(params.customer).toBeUndefined();
  });

  it("reuses the workspace's Stripe customer, and uses the configured site address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.clearduty.example/");
    mocks.rows.subscriptions = trialRow({
      status: "canceled",
      stripe_customer_id: "cus_1",
      stripe_subscription_id: "sub_old",
      trial_ends_at: null,
    });
    await expect(startCheckout(idle, form("growth"))).rejects.toThrow(
      "REDIRECT",
    );
    const params = checkout.create.mock.calls[0][0];
    expect(params.customer).toBe("cus_1");
    expect(params.customer_email).toBeUndefined();
    expect(params.subscription_data.trial_end).toBeUndefined();
    expect(params.success_url).toBe(
      "https://app.clearduty.example/app/settings/billing?checkout=success",
    );
  });

  it("lets only owners and admins reach Stripe", async () => {
    for (const role of ["member", "viewer"]) {
      as(role);
      expect(await startCheckout(idle, form("growth"))).toEqual({
        status: "error",
        message: "Only an owner or admin can change the plan.",
      });
    }
    as("admin");
    await expect(startCheckout(idle, form("growth"))).rejects.toThrow(
      "REDIRECT",
    );
    expect(checkout.create).toHaveBeenCalledTimes(1);
  });

  it("refuses a bad plan, a second subscription, and an ended session before calling Stripe", async () => {
    expect(await startCheckout(idle, form("enterprise"))).toEqual({
      status: "error",
      message: "Choose a plan.",
    });
    mocks.rows.subscriptions = trialRow({
      plan: "growth",
      status: "active",
      stripe_subscription_id: "sub_1",
    });
    expect(await startCheckout(idle, form("pro"))).toMatchObject({
      message: expect.stringMatching(/Manage billing/),
    });
    mocks.getWorkspaceContext.mockResolvedValue(null);
    expect(await startCheckout(idle, form("pro"))).toMatchObject({
      message: "Your session has ended. Sign in again.",
    });
    expect(prices.list).not.toHaveBeenCalled();
    expect(checkout.create).not.toHaveBeenCalled();
  });

  it("says so when billing isn't set up or Stripe fails", async () => {
    mocks.stripe = null;
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: expect.stringMatching(/isn't set up yet/),
    });
    mocks.stripe = {
      prices,
      checkout: { sessions: checkout },
      billingPortal: { sessions: portal },
    };
    prices.list.mockResolvedValueOnce({ data: [] });
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: expect.stringMatching(/isn't set up yet/),
    });
    checkout.create.mockRejectedValueOnce(new Error("network"));
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: "Couldn't reach our payment provider. Try again.",
    });
  });
});

describe("openPortal", () => {
  it("opens the portal for the workspace's customer", async () => {
    mocks.rows.subscriptions = trialRow({
      plan: "growth",
      status: "active",
      stripe_customer_id: "cus_1",
      stripe_subscription_id: "sub_1",
    });
    await expect(openPortal()).rejects.toThrow(
      "REDIRECT https://billing.stripe.com/p/session/1",
    );
    expect(portal.create).toHaveBeenCalledWith({
      customer: "cus_1",
      return_url: "http://localhost:3000/app/settings/billing",
    });
  });

  it("needs a billing account, and an owner or admin", async () => {
    expect(await openPortal()).toMatchObject({
      message: expect.stringMatching(/Choose a plan first/),
    });
    mocks.rows.subscriptions = trialRow({ stripe_customer_id: "cus_1" });
    as("viewer");
    expect(await openPortal()).toMatchObject({
      message: "Only an owner or admin can change the plan.",
    });
    expect(portal.create).not.toHaveBeenCalled();
  });
});
