import { beforeEach, describe, expect, it, vi } from "vitest";

// CD-090: Checkout and the portal with Stripe, Supabase, the session and navigation mocked. The
// point: only the owner reaches Stripe; a workspace has one Stripe customer, created once and
// linked before Checkout; no second subscription is started; the workspace travels in the
// metadata the webhook reads; trial days are kept; failures come back as messages.

const WS = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({
  getWorkspaceContext: vi.fn(),
  stripe: null as unknown,
  admin: null as unknown,
  sub: null as unknown,
  lookupKey: "clearduty_growth_monthly" as string | null,
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));
const customers = { create: vi.fn() };
const subscriptions = { list: vi.fn() };
const prices = { list: vi.fn() };
const checkout = { create: vi.fn() };
const portal = { create: vi.fn() };
const rpc = vi.fn();

const table = (data: () => unknown) => {
  const b = {
    select: () => b,
    eq: () => b,
    maybeSingle: async () => ({ data: data(), error: null }),
  };
  return b;
};

vi.mock("@/lib/workspace", () => ({
  getWorkspaceContext: mocks.getWorkspaceContext,
}));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => mocks.stripe }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => mocks.admin,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () =>
      table(() => (mocks.lookupKey ? { lookup_key: mocks.lookupKey } : null)),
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
const row = (over: Record<string, unknown> = {}) => ({
  plan: "trial",
  status: "trialing",
  trial_ends_at: new Date(Date.now() + 10 * 86_400_000).toISOString(),
  stripe_customer_id: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  as("owner");
  mocks.sub = row();
  mocks.lookupKey = "clearduty_growth_monthly";
  mocks.stripe = {
    customers,
    subscriptions,
    prices,
    checkout: { sessions: checkout },
    billingPortal: { sessions: portal },
  };
  mocks.admin = { from: () => table(() => mocks.sub), rpc };
  customers.create.mockResolvedValue({ id: "cus_new" });
  rpc.mockResolvedValue({ data: "linked", error: null });
  subscriptions.list.mockResolvedValue({ data: [] });
  prices.list.mockResolvedValue({ data: [{ id: "price_growth" }] });
  checkout.create.mockResolvedValue({
    url: "https://checkout.stripe.com/c/pay/cs_1",
  });
  portal.create.mockResolvedValue({
    url: "https://billing.stripe.com/p/session/1",
  });
});

describe("startCheckout", () => {
  it("creates and links the workspace's customer once, then sends the owner to Checkout", async () => {
    await expect(startCheckout(idle, form("growth"))).rejects.toThrow(
      "REDIRECT https://checkout.stripe.com/c/pay/cs_1",
    );
    expect(customers.create).toHaveBeenCalledWith(
      {
        email: "owner@example.com",
        name: "Acme",
        metadata: { workspace_id: WS },
      },
      { idempotencyKey: `clearduty-customer-${WS}` },
    );
    expect(rpc).toHaveBeenCalledWith("link_stripe_customer", {
      p_workspace: WS,
      p_customer: "cus_new",
    });
    expect(subscriptions.list).toHaveBeenCalledWith({
      customer: "cus_new",
      status: "all",
      limit: 10,
    });
    expect(prices.list).toHaveBeenCalledWith({
      lookup_keys: ["clearduty_growth_monthly"],
      active: true,
      limit: 1,
    });
    const params = checkout.create.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price: "price_growth", quantity: 1 }],
      customer: "cus_new",
      client_reference_id: WS,
      metadata: { workspace_id: WS },
      subscription_data: {
        metadata: { workspace_id: WS },
        trial_end: Math.floor(
          Date.parse((mocks.sub as { trial_ends_at: string }).trial_ends_at) /
            1000,
        ),
      },
      success_url:
        "http://localhost:3000/app/settings/billing?checkout=success",
      cancel_url:
        "http://localhost:3000/app/settings/billing?checkout=cancelled",
    });
    expect(params.customer_email).toBeUndefined();
  });

  it("reuses a linked customer, and uses the configured site address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.clearduty.example/");
    mocks.sub = row({
      plan: "growth",
      status: "canceled",
      stripe_customer_id: "cus_1",
      trial_ends_at: null,
    });
    await expect(startCheckout(idle, form("growth"))).rejects.toThrow(
      "REDIRECT",
    );
    expect(customers.create).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    const params = checkout.create.mock.calls[0][0];
    expect(params.customer).toBe("cus_1");
    expect(params.subscription_data.trial_end).toBeUndefined();
    expect(params.success_url).toBe(
      "https://app.clearduty.example/app/settings/billing?checkout=success",
    );
  });

  it("starts no second subscription, even before the webhook has landed", async () => {
    mocks.sub = row({ stripe_customer_id: "cus_1" });
    subscriptions.list.mockResolvedValueOnce({
      data: [{ status: "canceled" }, { status: "trialing" }],
    });
    expect(await startCheckout(idle, form("pro"))).toMatchObject({
      message: expect.stringMatching(/Manage billing/),
    });
    mocks.sub = row({
      plan: "growth",
      status: "active",
      stripe_customer_id: "cus_1",
    });
    expect(await startCheckout(idle, form("pro"))).toMatchObject({
      message: expect.stringMatching(/Manage billing/),
    });
    expect(checkout.create).not.toHaveBeenCalled();
  });

  it("lets only the owner reach Stripe", async () => {
    for (const role of ["admin", "member", "viewer"]) {
      as(role);
      expect(await startCheckout(idle, form("growth"))).toEqual({
        status: "error",
        message: "Only the owner can change the plan.",
      });
    }
    expect(customers.create).not.toHaveBeenCalled();
    expect(checkout.create).not.toHaveBeenCalled();
  });

  it("refuses a bad plan and an ended session before calling Stripe", async () => {
    expect(await startCheckout(idle, form("enterprise"))).toEqual({
      status: "error",
      message: "Choose a plan.",
    });
    mocks.getWorkspaceContext.mockResolvedValue(null);
    expect(await startCheckout(idle, form("pro"))).toMatchObject({
      message: "Your session has ended. Sign in again.",
    });
    expect(customers.create).not.toHaveBeenCalled();
  });

  it("says so when billing isn't set up, a link fails or Stripe fails, and logs no personal data", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.stripe = null;
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: expect.stringMatching(/isn't set up yet/),
    });
    mocks.stripe = {
      customers,
      subscriptions,
      prices,
      checkout: { sessions: checkout },
      billingPortal: { sessions: portal },
    };
    mocks.admin = null;
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: expect.stringMatching(/isn't set up yet/),
    });
    mocks.admin = { from: () => table(() => mocks.sub), rpc };
    rpc.mockResolvedValueOnce({ data: "mismatch", error: null });
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: "Couldn't reach our payment provider. Try again.",
    });
    prices.list.mockResolvedValueOnce({ data: [] });
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: expect.stringMatching(/isn't set up yet/),
    });
    checkout.create.mockRejectedValueOnce(
      Object.assign(new Error("card"), {
        type: "StripeAPIError",
        requestId: "req_1",
      }),
    );
    expect(await startCheckout(idle, form("growth"))).toMatchObject({
      message: "Couldn't reach our payment provider. Try again.",
    });
    expect(JSON.stringify(error.mock.calls)).not.toContain("owner@example.com");
    expect(error).toHaveBeenCalledWith(
      "stripe call failed",
      expect.objectContaining({ where: "checkout", requestId: "req_1" }),
    );
    error.mockRestore();
  });
});

describe("openPortal", () => {
  it("opens the portal for the workspace's customer", async () => {
    mocks.sub = row({
      plan: "growth",
      status: "active",
      stripe_customer_id: "cus_1",
    });
    await expect(openPortal()).rejects.toThrow(
      "REDIRECT https://billing.stripe.com/p/session/1",
    );
    expect(portal.create).toHaveBeenCalledWith({
      customer: "cus_1",
      return_url: "http://localhost:3000/app/settings/billing",
    });
  });

  it("needs a billing account, and the owner", async () => {
    expect(await openPortal()).toMatchObject({
      message: expect.stringMatching(/Choose a plan first/),
    });
    mocks.sub = row({ stripe_customer_id: "cus_1" });
    as("admin");
    expect(await openPortal()).toMatchObject({
      message: "Only the owner can change the plan.",
    });
    expect(portal.create).not.toHaveBeenCalled();
  });
});
