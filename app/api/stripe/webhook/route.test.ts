import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscription, subscriptionEvent } from "@/tests/fixtures/stripe";

// CD-090: the webhook route with a real Stripe client (signatures are checked offline), the
// subscription fetch stubbed and the database call mocked. Nothing is applied unless the
// signature is valid and recent, and what is applied is the subscription as fetched.

const SECRET = "whsec_test_secret";
const rpc = vi.fn();
const retrieve = vi.fn();
const deps = vi.hoisted(() => ({
  admin: null as unknown,
  stripe: null as unknown,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => deps.admin,
}));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => deps.stripe }));

const { POST } = await import("./route");
const stripe = new Stripe("sk_test_dummy");

function request(
  body: BodyInit,
  signature: string | null,
  headers: Record<string, string> = {},
) {
  return new Request("http://localhost/api/stripe/webhook", {
    method: "POST",
    body,
    headers: {
      ...(signature ? { "stripe-signature": signature } : {}),
      ...headers,
    },
    // Needed for a streamed body.
    ...({ duplex: "half" } as object),
  });
}
const signed = (body: string, timestamp?: number) =>
  stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret: SECRET,
    timestamp,
  });

beforeEach(() => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  deps.admin = { rpc };
  // A real client (its webhooks check signatures); only the subscription fetch is stubbed.
  deps.stripe = Object.assign(new Stripe("sk_test_dummy"), {
    subscriptions: { retrieve },
  });
  rpc.mockReset().mockResolvedValue({ data: "applied", error: null });
  retrieve.mockReset().mockResolvedValue(subscription());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/stripe/webhook", () => {
  it("applies the subscription as fetched from Stripe, not as the event carried it", async () => {
    // The event still says Growth; Stripe now says Pro (a later change). Stripe takes a moment
    // to answer: the state must be stamped when it was asked for, not when the answer came.
    const pro = subscription({
      items: {
        data: [
          {
            current_period_end: 1_767_261_600,
            price: { id: "price_pro", lookup_key: "clearduty_pro_monthly" },
          },
        ],
      },
    });
    let askedAt = 0;
    retrieve.mockImplementation(async () => {
      askedAt = Date.now();
      await new Promise((r) => setTimeout(r, 30));
      return pro;
    });
    const body = JSON.stringify(subscriptionEvent());
    const before = Date.now();
    const res = await POST(request(body, signed(body)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "applied" });
    expect(retrieve).toHaveBeenCalledWith("sub_1Abc");
    expect(rpc).toHaveBeenCalledWith(
      "apply_stripe_subscription",
      expect.objectContaining({
        p_event_id: "evt_1Abc",
        p_lookup_key: "clearduty_pro_monthly",
        p_workspace: "11111111-1111-4111-8111-111111111111",
      }),
    );
    // Ordered by when the state was asked for (now), not when the event was created (2025),
    // stamped before the request so Stripe's read is never earlier than the stamp.
    const fetchedAt = Date.parse(rpc.mock.calls[0][1].p_fetched_at);
    expect(fetchedAt).toBeGreaterThanOrEqual(before);
    expect(fetchedAt).toBeLessThanOrEqual(askedAt);
  });

  it("refuses a missing, wrong, tampered or old signature without reading the event", async () => {
    const body = JSON.stringify(subscriptionEvent());
    const tampered = JSON.stringify(
      subscriptionEvent({ type: "customer.subscription.deleted" }),
    );
    const cases: [Request, number][] = [
      [request(body, null), 400],
      [request(body, "t=1,v1=deadbeef"), 400],
      [request(tampered, signed(body)), 400],
      [
        request(
          body,
          stripe.webhooks.generateTestHeaderString({
            payload: body,
            secret: "whsec_other",
          }),
        ),
        400,
      ],
      // Signed 10 minutes ago: a replay.
      [request(body, signed(body, Math.floor(Date.now() / 1000) - 600)), 400],
    ];
    for (const [req, status] of cases)
      expect((await POST(req)).status).toBe(status);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses an oversized body, also when it is streamed without a length", async () => {
    const big = "x".repeat(600 * 1024);
    expect((await POST(request(big, signed(big)))).status).toBe(413);
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < 10; i++) c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    expect((await POST(request(stream, "t=1,v1=x"))).status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("acknowledges what it can't use, and logs it without retrying forever", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = JSON.stringify(subscriptionEvent({ type: "invoice.paid" }));
    expect(await (await POST(request(other, signed(other)))).json()).toEqual({
      received: true,
      outcome: "ignored",
    });
    // A status Stripe adds later: acknowledged and logged, not a 500 loop.
    retrieve.mockResolvedValueOnce(subscription({ status: "frozen" }));
    const body = JSON.stringify(subscriptionEvent());
    const res = await POST(request(body, signed(body)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "invalid" });
    // A subscription deleted in Stripe since.
    retrieve.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({
        type: "invalid_request_error",
        code: "resource_missing",
        message: "No such subscription",
      }),
    );
    expect(await (await POST(request(body, signed(body)))).json()).toEqual({
      received: true,
      outcome: "missing",
    });
    // Recorded but not applied: logged with ids only.
    rpc.mockResolvedValueOnce({ data: "other_subscription", error: null });
    expect(await (await POST(request(body, signed(body)))).json()).toEqual({
      received: true,
      outcome: "other_subscription",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.map((c) => c[1] as { outcome: string });
    expect(logged.map((l) => l.outcome)).toEqual([
      "invalid subscription",
      "subscription missing",
      "other_subscription",
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("@");
  });

  it("asks Stripe to retry when the subscription can't be fetched or recorded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = JSON.stringify(subscriptionEvent());
    retrieve.mockRejectedValueOnce(new Error("network"));
    expect((await POST(request(body, signed(body)))).status).toBe(500);
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "57014", message: "down" },
    });
    expect((await POST(request(body, signed(body)))).status).toBe(500);
  });

  it("answers 503 until billing is configured", async () => {
    const body = JSON.stringify(subscriptionEvent());
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect((await POST(request(body, signed(body)))).status).toBe(503);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
    deps.admin = null;
    expect((await POST(request(body, signed(body)))).status).toBe(503);
  });
});
