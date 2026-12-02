import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscriptionEvent } from "@/lib/billing/fixtures";

// CD-090: the webhook route with a real Stripe client (signatures are checked offline) and the
// database call mocked. Nothing is applied unless the signature is valid and recent.

const SECRET = "whsec_test_secret";
const rpc = vi.fn();
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => admin.client,
}));

const { POST } = await import("./route");
const stripe = new Stripe("sk_test_dummy");

function request(
  body: string,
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
  });
}
const signed = (body: string, timestamp?: number) =>
  stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret: SECRET,
    timestamp,
  });

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_dummy");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  admin.client = { rpc };
  rpc.mockReset().mockResolvedValue({ data: "applied", error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/stripe/webhook", () => {
  it("applies a signed subscription event", async () => {
    const body = JSON.stringify(subscriptionEvent());
    const res = await POST(request(body, signed(body)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "applied" });
    expect(rpc).toHaveBeenCalledWith(
      "apply_stripe_subscription",
      expect.objectContaining({
        p_event_id: "evt_1Abc",
        p_lookup_key: "clearduty_growth_monthly",
        p_workspace: "11111111-1111-4111-8111-111111111111",
      }),
    );
  });

  it("refuses a missing, wrong, tampered or old signature without reading the event", async () => {
    const body = JSON.stringify(subscriptionEvent());
    const tampered = JSON.stringify(
      subscriptionEvent(
        {},
        {
          items: {
            data: [
              {
                current_period_end: 1,
                price: { id: "price_pro", lookup_key: "clearduty_pro_monthly" },
              },
            ],
          },
        },
      ),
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
    expect(rpc).not.toHaveBeenCalled();
  });

  it("acknowledges verified events it doesn't use, and refuses oversized bodies", async () => {
    const other = JSON.stringify(subscriptionEvent({ type: "invoice.paid" }));
    const res = await POST(request(other, signed(other)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: "ignored" });
    const big = "x".repeat(600 * 1024);
    expect((await POST(request(big, signed(big)))).status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("asks Stripe to retry when the event can't be recorded", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    const body = JSON.stringify(subscriptionEvent());
    expect((await POST(request(body, signed(body)))).status).toBe(500);
  });

  it("answers 503 until billing is configured", async () => {
    const body = JSON.stringify(subscriptionEvent());
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect((await POST(request(body, signed(body)))).status).toBe(503);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
    admin.client = null;
    expect((await POST(request(body, signed(body)))).status).toBe(503);
  });
});
