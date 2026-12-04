import { describe, expect, it } from "vitest";
import {
  carriedTrialEnd,
  daysLeft,
  hasLiveSubscription,
  NO_TRIAL,
  overLimitText,
  planEndedReason,
  statusWords,
} from "./plans";
import { isPlanEnded, PLAN_ENDED_MESSAGE } from "./plan-ended";

const now = new Date("2026-12-01T12:00:00Z");

describe("billing rules", () => {
  it("counts trial days left, rounding up, never below zero", () => {
    expect(daysLeft("2026-12-15T12:00:00Z", now)).toBe(14);
    expect(daysLeft("2026-12-01T13:00:00Z", now)).toBe(1);
    expect(daysLeft("2026-11-30T12:00:00Z", now)).toBe(0);
  });

  it("keeps the trial days left at Checkout only when Stripe will take them", () => {
    const at = (iso: string) =>
      carriedTrialEnd({ plan: "trial", trial_ends_at: iso }, now);
    expect(at("2026-12-10T12:00:00Z")).toBe(
      Date.parse("2026-12-10T12:00:00Z") / 1000,
    );
    expect(at("2026-12-03T13:00:00Z")).toBe(
      Date.parse("2026-12-03T13:00:00Z") / 1000,
    );
    // Under 49 hours: Stripe would refuse it (it needs 48), so none.
    expect(at("2026-12-03T12:30:00Z")).toBeUndefined();
    expect(at("2026-11-20T12:00:00Z")).toBeUndefined();
    expect(
      carriedTrialEnd(
        { plan: "growth", trial_ends_at: "2026-12-10T12:00:00Z" },
        now,
      ),
    ).toBeUndefined();
    expect(
      carriedTrialEnd({ plan: "trial", trial_ends_at: null }, now),
    ).toBeUndefined();
  });

  it("knows when a Stripe subscription still exists, from what members can see", () => {
    const live = (status: string, plan = "growth") =>
      hasLiveSubscription({ status, plan });
    for (const status of [
      "active",
      "past_due",
      "trialing",
      "unpaid",
      "incomplete",
      "paused",
    ])
      expect(live(status), status).toBe(true);
    expect(live("canceled")).toBe(false);
    expect(live("incomplete_expired")).toBe(false);
    // Our own trial is never a Stripe subscription.
    expect(live("trialing", "trial")).toBe(false);
  });

  it("names statuses, and shows an unknown one as it is", () => {
    expect(statusWords("past_due")).toBe("Payment failed");
    expect(statusWords("toString")).toBe("toString");
  });
});

describe("limits and paywall wording (CD-091)", () => {
  it("says why the plan is no longer in force", () => {
    const reason = (plan: string, status: string, trialEndsAt: string | null) =>
      planEndedReason({ plan, status, trialEndsAt });
    expect(reason("trial", "trialing", "2026-11-30T09:00:00.000Z")).toBe(
      "Your free trial ended on 2026-11-30.",
    );
    // A person's later workspaces start without one (not "ended today").
    expect(reason("trial", "trialing", null)).toBe(NO_TRIAL);
    expect(NO_TRIAL).toMatch(/each person gets one/);
    // No subscription row at all.
    expect(reason("none", "none", null)).toBe(
      "This workspace has no plan yet.",
    );
    expect(reason("growth", "unpaid", null)).toMatch(
      /payments didn't go through/,
    );
    expect(reason("growth", "incomplete", null)).toMatch(
      /first payment goes through/,
    );
    expect(reason("growth", "incomplete_expired", null)).toMatch(
      /wasn't completed/,
    );
    expect(reason("growth", "paused", null)).toBe("Your plan is paused.");
    expect(reason("growth", "canceled", null)).toBe("Your plan has ended.");
  });

  it("counts the products over the limit, and says nothing is deleted", () => {
    expect(overLimitText(1, 100)).toBe(
      "1 product is over your plan's limit of 100 SKUs. It won't be classified until the plan allows more SKUs. Nothing is deleted.",
    );
    expect(overLimitText(1200, 1000)).toBe(
      "1,200 products are over your plan's limit of 1,000 SKUs. They won't be classified until the plan allows more SKUs. Nothing is deleted.",
    );
  });

  it("recognises the database's plan-ended refusal", () => {
    expect(isPlanEnded({ code: "CD402", message: "plan_ended" })).toBe(true);
    expect(isPlanEnded({ code: "42501", message: "not_allowed" })).toBe(false);
    expect(isPlanEnded(null)).toBe(false);
    expect(PLAN_ENDED_MESSAGE).toMatch(/nothing has been deleted/);
  });
});
