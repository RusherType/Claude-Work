"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type Stripe from "stripe";
import { z } from "zod";
import { isOwner } from "@/lib/auth/roles";
import {
  carriedTrialEnd,
  hasLiveSubscription,
  LIVE_STATUSES,
  PAID_PLANS,
} from "@/lib/billing/plans";
import { getStripe } from "@/lib/billing/stripe";
import { siteUrl } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace";

// CD-090: start Stripe Checkout for a plan, or open the Customer Portal. The workspace owner only
// (docs/03-security.md: billing and plan changes are the owner's). Checkout always uses the
// workspace's one Stripe customer, created and linked first. Billing state itself is written
// only by Stripe's webhook, once payment is confirmed.

export type BillingState =
  { status: "idle" } | { status: "error"; message: string };

const ENDED = "Your session has ended. Sign in again.";
const OWNER_ONLY = "Only the owner can change the plan.";
const NOT_SET_UP =
  "Billing isn't set up yet. Try again later, or contact us to subscribe.";
const STRIPE_DOWN = "Couldn't reach our payment provider. Try again.";
const HAS_PLAN = "You already have a plan. Use Manage billing to change it.";

/** Stripe failures are logged without personal data, so they can be looked into. */
const logStripeError = (where: string, e: unknown) =>
  console.error("stripe call failed", {
    where,
    type: (e as Stripe.errors.StripeError)?.type,
    code: (e as Stripe.errors.StripeError)?.code,
    requestId: (e as Stripe.errors.StripeError)?.requestId,
  });

async function billingContext() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();
  if (!ctx?.workspace || !supabase) return { error: ENDED } as const;
  if (!isOwner(ctx.workspace.role)) return { error: OWNER_ONLY } as const;
  const stripe = getStripe();
  // The Stripe ids are hidden from members (column grants), so they are read with the service
  // role, after the owner check above.
  const admin = createAdminClient();
  const base = await baseUrl();
  if (!stripe || !admin || !base) return { error: NOT_SET_UP } as const;
  const { data: sub, error } = await admin
    .from("subscriptions")
    .select("plan, status, trial_ends_at, stripe_customer_id")
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();
  if (error || !sub)
    return {
      error:
        "Couldn't load your plan because of a problem on our side. Try again.",
    } as const;
  return { ctx, supabase, stripe, admin, base, sub } as const;
}

/** Where Stripe sends people back: the configured site, else (outside production) this origin. */
async function baseUrl(): Promise<string | null> {
  const base = siteUrl();
  if (base) return base.replace(/\/$/, "");
  if (process.env.NODE_ENV === "production") return null;
  const origin = z.url().safeParse((await headers()).get("origin"));
  return origin.success && /^https?:/.test(origin.data) ? origin.data : null;
}

const planSchema = z.object({ plan: z.enum(PAID_PLANS) });

export async function startCheckout(
  _prev: BillingState,
  form: FormData,
): Promise<BillingState> {
  const parsed = planSchema.safeParse({ plan: form.get("plan") });
  if (!parsed.success) return { status: "error", message: "Choose a plan." };
  const c = await billingContext();
  if ("error" in c) return { status: "error", message: c.error ?? ENDED };
  if (hasLiveSubscription(c.sub)) return { status: "error", message: HAS_PLAN };

  const { data: plan } = await c.supabase
    .from("billing_plans")
    .select("lookup_key")
    .eq("plan", parsed.data.plan)
    .maybeSingle();
  if (!plan?.lookup_key) return { status: "error", message: NOT_SET_UP };

  const workspace = c.ctx.workspace.id;
  const trialEnd = carriedTrialEnd(c.sub);
  let url: string | null;
  try {
    // One Stripe customer per workspace, created once (the idempotency key makes a second tab
    // or a double click get the same one) and linked before Checkout.
    let customer = c.sub.stripe_customer_id;
    if (!customer) {
      // Only what never changes goes with the key: Stripe refuses a reused key with other
      // values, so a retry after the owner or the name changed would fail for a day.
      const created = await c.stripe.customers.create(
        { metadata: { workspace_id: workspace } },
        { idempotencyKey: `clearduty-customer-${workspace}` },
      );
      const { data: linked, error } = await c.admin.rpc(
        "link_stripe_customer",
        {
          p_workspace: workspace,
          p_customer: created.id,
          p_actor: c.ctx.user.id,
        },
      );
      if (error || (linked !== "linked" && linked !== "already_linked")) {
        console.error("stripe customer not linked", {
          workspace,
          outcome: linked,
          code: error?.code,
        });
        return { status: "error", message: STRIPE_DOWN };
      }
      customer = created.id;
      if (linked === "linked") {
        // Contact details for invoices. Checkout asks for an email itself if this fails.
        await c.stripe.customers
          .update(customer, {
            ...(c.ctx.user.email ? { email: c.ctx.user.email } : {}),
            name: c.ctx.workspace.name,
          })
          .catch((e: unknown) => logStripeError("customer details", e));
      }
    }
    // The webhook may not have landed yet: ask Stripe whether this customer already pays
    // (without a status, Stripe lists every subscription not yet canceled).
    const existing = await c.stripe.subscriptions.list({
      customer,
      limit: 100,
    });
    if (existing.data.some((s) => LIVE_STATUSES.has(s.status)))
      return { status: "error", message: HAS_PLAN };
    // Only the newest Checkout can be paid: one left open in another tab could otherwise start
    // a second subscription.
    const open = await c.stripe.checkout.sessions.list({
      customer,
      status: "open",
      limit: 100,
    });
    for (const session of open.data)
      await c.stripe.checkout.sessions.expire(session.id);

    const prices = await c.stripe.prices.list({
      lookup_keys: [plan.lookup_key],
      active: true,
      limit: 1,
    });
    const price = prices.data[0];
    if (!price) return { status: "error", message: NOT_SET_UP };
    const session = await c.stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: price.id, quantity: 1 }],
      customer,
      client_reference_id: workspace,
      metadata: { workspace_id: workspace },
      subscription_data: {
        // How the webhook finds the workspace.
        metadata: { workspace_id: workspace },
        ...(trialEnd ? { trial_end: trialEnd } : {}),
      },
      success_url: `${c.base}/app/settings/billing?checkout=success`,
      cancel_url: `${c.base}/app/settings/billing?checkout=cancelled`,
    });
    url = session.url;
  } catch (e) {
    logStripeError("checkout", e);
    return { status: "error", message: STRIPE_DOWN };
  }
  if (!url) return { status: "error", message: STRIPE_DOWN };
  redirect(url);
}

export async function openPortal(): Promise<BillingState> {
  const c = await billingContext();
  if ("error" in c) return { status: "error", message: c.error ?? ENDED };
  if (!c.sub.stripe_customer_id)
    return {
      status: "error",
      message: "There's no billing account yet. Choose a plan first.",
    };
  let url: string;
  try {
    const portal = await c.stripe.billingPortal.sessions.create({
      customer: c.sub.stripe_customer_id,
      return_url: `${c.base}/app/settings/billing`,
    });
    url = portal.url;
  } catch (e) {
    logStripeError("portal", e);
    return { status: "error", message: STRIPE_DOWN };
  }
  redirect(url);
}
