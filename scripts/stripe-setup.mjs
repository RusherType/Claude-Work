// CD-090: create ClearDuty's plans in Stripe TEST mode, found again later by their price lookup
// keys. Safe to run twice: an existing price is checked, never changed. Run with
// `pnpm stripe:setup` once STRIPE_SECRET_KEY (sk_test_...) is in .env.local.
//
// The prices must match billing_plans in supabase/migrations/0009_billing.sql (a unit test
// checks this), because the billing page shows those while Stripe charges these.
import { pathToFileURL } from "node:url";
import Stripe from "stripe";

export const PLANS = [
  {
    lookupKey: "clearduty_starter_monthly",
    name: "ClearDuty Starter",
    cents: 4900,
  },
  {
    lookupKey: "clearduty_growth_monthly",
    name: "ClearDuty Growth",
    cents: 19900,
  },
  { lookupKey: "clearduty_pro_monthly", name: "ClearDuty Pro", cents: 49900 },
];

export async function setUpPlans(stripe, log = console.log) {
  const problems = [];
  for (const plan of PLANS) {
    const found = await stripe.prices.list({
      lookup_keys: [plan.lookupKey],
      limit: 1,
    });
    const existing = found.data[0];
    if (existing) {
      const ok =
        existing.unit_amount === plan.cents &&
        existing.currency === "usd" &&
        existing.recurring?.interval === "month" &&
        existing.active;
      if (ok) log(`ok       ${plan.lookupKey} (${existing.id})`);
      else {
        problems.push(plan.lookupKey);
        log(
          `MISMATCH ${plan.lookupKey} (${existing.id}): fix it in the Stripe dashboard`,
        );
      }
      continue;
    }
    const product = await stripe.products.create({ name: plan.name });
    const price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: plan.cents,
      recurring: { interval: "month" },
      lookup_key: plan.lookupKey,
    });
    log(`created  ${plan.lookupKey} (${price.id})`);
  }
  return problems;
}

// Run directly (not imported by the test). pathToFileURL, so a path with spaces still matches.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    console.error(
      "Put STRIPE_SECRET_KEY (a test-mode sk_test_ key) in .env.local first.",
    );
    process.exit(1);
  }
  // Never live mode: live prices are set up by hand, after the business accounts exist.
  if (!key.startsWith("sk_test_")) {
    console.error(
      "Refusing: STRIPE_SECRET_KEY is not a test-mode key (sk_test_...).",
    );
    process.exit(1);
  }
  const problems = await setUpPlans(new Stripe(key));
  process.exit(problems.length ? 1 : 0);
}
