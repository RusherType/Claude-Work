import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isOwner } from "@/lib/auth/roles";
import {
  daysLeft,
  hasLiveSubscription,
  PAID_PLANS,
  PLAN_FEATURES,
  NO_TRIAL,
  statusWords,
  type PaidPlan,
} from "@/lib/billing/plans";
import { createClient } from "@/lib/supabase/server";
import { formatCentsUsd } from "@/lib/tariff/money";
import { getWorkspaceContext } from "@/lib/workspace";
import { ChoosePlan, ManageBilling } from "./billing-buttons";
import { OverLimitNotice } from "../../_billing/over-limit-notice";

export const metadata: Metadata = { title: "Billing · ClearDuty" };

const isPaidPlan = (p: string): p is PaidPlan =>
  (PAID_PLANS as readonly string[]).includes(p);
const day = (iso: string) => iso.slice(0, 10);

// CD-090: the workspace's plan, trial and usage, and the way to Stripe Checkout or the portal.
export default async function BillingPage(
  props: PageProps<"/app/settings/billing">,
) {
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/sign-in?next=/app/settings/billing");
  if (!ctx.workspace) redirect("/app");
  const supabase = await createClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const { checkout } = await props.searchParams;
  const ws = ctx.workspace.id;

  // Errors surface through app/app/error.tsx (plain message + retry).
  const [sub, plans, products] = await Promise.all([
    supabase
      .from("subscriptions")
      // Members can read these columns only: the Stripe ids stay server-side.
      .select(
        "plan, status, sku_limit, trial_ends_at, current_period_end, cancel_at_period_end, cancel_at",
      )
      .eq("workspace_id", ws)
      .maybeSingle(),
    supabase
      .from("billing_plans")
      .select("plan, name, sku_limit, seats, price_usd_cents")
      .order("sort"),
    supabase
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", ws),
  ]);
  if (sub.error || plans.error || products.error)
    throw new Error("Could not load billing");
  if (!sub.data) throw new Error("This workspace has no subscription record");

  const s = sub.data;
  // Billing and plan changes are the owner's (docs/03-security.md).
  const canManage = isOwner(ctx.workspace.role);
  const live = hasLiveSubscription(s);
  // Back from Checkout before Stripe's webhook has landed: no second "Choose" in the meantime.
  const justPaid = checkout === "success";
  const cancelsOn =
    s.cancel_at ?? (s.cancel_at_period_end ? s.current_period_end : null);
  const current = plans.data.find((p) => p.plan === s.plan);
  const paid = plans.data.filter((p) => isPaidPlan(p.plan));
  const used = products.count ?? 0;
  const onTrial = s.plan === "trial";
  // Paid before our trial ended: Stripe charges when the trial ends, and the plan's limits start
  // then (until a payment is taken, the trial's apply).
  const paidTrial = !onTrial && s.status === "trialing";
  const trialLeft = s.trial_ends_at ? daysLeft(s.trial_ends_at) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Billing</h1>
        <p className="text-muted mt-1 text-sm">
          The plan for {ctx.workspace.name}. Payments are handled by Stripe.
        </p>
      </div>

      {checkout === "success" && (
        <p role="status" className="text-confirmed text-sm">
          Thanks. Your plan changes here as soon as Stripe confirms the payment,
          usually within a minute.
        </p>
      )}
      {checkout === "cancelled" && (
        <p role="status" className="text-muted text-sm">
          Checkout was cancelled. Nothing was charged.
        </p>
      )}

      <section
        aria-labelledby="current-heading"
        className="border-border bg-surface flex flex-col gap-2 rounded-lg border p-4 text-sm"
      >
        <h2 id="current-heading" className="text-base font-semibold">
          Current plan
        </h2>
        <p data-testid="current-plan">
          <span className="font-medium">{current?.name ?? s.plan}</span> ·{" "}
          {statusWords(s.status)}
        </p>
        {onTrial && (
          <p data-testid="trial-left">
            {!s.trial_ends_at
              ? `${NO_TRIAL} Choose a plan to start.`
              : trialLeft > 0
                ? `${trialLeft} ${trialLeft === 1 ? "day" : "days"} left in your free trial (ends ${day(s.trial_ends_at)}).`
                : `Your free trial ended on ${day(s.trial_ends_at)}. Choose a plan to keep classifying.`}
          </p>
        )}
        {!onTrial && live && cancelsOn && <p>Cancels on {day(cancelsOn)}.</p>}
        {paidTrial && s.trial_ends_at && (
          <p data-testid="paid-trial">
            {current?.name ?? s.plan}&rsquo;s limits start on{" "}
            {day(s.trial_ends_at)}, when the first payment is taken. Until then
            the trial&rsquo;s limits apply.
          </p>
        )}
        {!onTrial &&
          live &&
          !cancelsOn &&
          !paidTrial &&
          s.current_period_end && <p>Renews on {day(s.current_period_end)}.</p>}
        {s.status === "past_due" && (
          <p role="alert" className="text-risk">
            Your last payment failed. Update your card in Manage billing.
          </p>
        )}
        <p data-testid="sku-usage">
          {used.toLocaleString("en-US")} of{" "}
          {s.sku_limit.toLocaleString("en-US")} SKUs in use.
        </p>
        <OverLimitNotice
          overLimit={Math.max(used - s.sku_limit, 0)}
          skuLimit={s.sku_limit}
        />
        {/* Any plan that went through Stripe has a customer: card, invoices, changes. */}
        {canManage && !onTrial && (
          <div className="pt-1">
            <ManageBilling />
          </div>
        )}
      </section>

      <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
        <h2 id="plans-heading" className="text-base font-semibold">
          Plans
        </h2>
        {!canManage && (
          <p className="text-muted text-sm">
            Only the owner can change the plan.
          </p>
        )}
        <ul className="grid gap-4 md:grid-cols-3">
          {paid.map((p) => (
            <li
              key={p.plan}
              aria-label={p.name}
              className={`border-border bg-surface flex flex-col gap-3 rounded-lg border p-4 ${
                p.plan === s.plan && live ? "ring-brand ring-2" : ""
              }`}
            >
              <div>
                <h3 className="font-semibold">{p.name}</h3>
                <p className="text-lg font-semibold">
                  {formatCentsUsd(p.price_usd_cents)}
                  <span className="text-muted text-sm font-normal">
                    {" "}
                    a month
                  </span>
                </p>
              </div>
              <ul className="text-muted flex flex-col gap-1 text-sm">
                <li>{p.sku_limit.toLocaleString("en-US")} SKUs</li>
                <li>
                  {p.seats} {p.seats === 1 ? "seat" : "seats"}
                </li>
                {isPaidPlan(p.plan) &&
                  PLAN_FEATURES[p.plan].map((f) => <li key={f}>{f}</li>)}
              </ul>
              <div className="mt-auto">
                {p.plan === s.plan && live ? (
                  <p className="text-confirmed text-sm font-medium">
                    Your plan
                  </p>
                ) : canManage && !live && !justPaid ? (
                  <ChoosePlan plan={p.plan} name={p.name} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {canManage && live && (
          <p className="text-muted text-xs">
            To switch plans, use Manage billing.
          </p>
        )}
      </section>
    </div>
  );
}
