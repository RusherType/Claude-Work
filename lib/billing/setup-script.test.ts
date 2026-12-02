import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PLANS, setUpPlans } from "@/scripts/stripe-setup.mjs";

// CD-090: the Stripe setup script charges what the billing page shows, and never changes a
// price that already exists.

describe("scripts/stripe-setup.mjs", () => {
  it("creates the same prices billing_plans shows", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/0009_billing.sql"),
      "utf8",
    );
    const rows = [
      ...sql.matchAll(
        /\('(\w+)', '[^']+', '(clearduty_\w+)', \d+, \d+, (\d+), null, \d+\)/g,
      ),
    ].map(([, , key, cents]) => ({ key, cents: Number(cents) }));
    expect(rows).toHaveLength(3);
    expect(PLANS.map((p) => ({ key: p.lookupKey, cents: p.cents }))).toEqual(
      rows,
    );
  });

  it("creates what is missing and only reports a price that differs", async () => {
    const stripe = {
      prices: {
        list: vi.fn(
          async ({ lookup_keys: [k] }: { lookup_keys: string[] }) => ({
            data:
              k === "clearduty_starter_monthly"
                ? [
                    {
                      id: "price_s",
                      unit_amount: 4900,
                      currency: "usd",
                      recurring: { interval: "month" },
                      active: true,
                    },
                  ]
                : k === "clearduty_growth_monthly"
                  ? [
                      {
                        id: "price_g",
                        unit_amount: 9900,
                        currency: "usd",
                        recurring: { interval: "month" },
                        active: true,
                      },
                    ]
                  : [],
          }),
        ),
        create: vi.fn(async () => ({ id: "price_new" })),
      },
      products: { create: vi.fn(async () => ({ id: "prod_new" })) },
    };
    const log = vi.fn();
    expect(await setUpPlans(stripe, log)).toEqual(["clearduty_growth_monthly"]);
    expect(stripe.products.create).toHaveBeenCalledTimes(1);
    expect(stripe.prices.create).toHaveBeenCalledWith({
      product: "prod_new",
      currency: "usd",
      unit_amount: 49900,
      recurring: { interval: "month" },
      lookup_key: "clearduty_pro_monthly",
    });
  });
});
