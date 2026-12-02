import { describe, expect, it } from "vitest";
import {
  carriedTrialEnd,
  daysLeft,
  hasLiveSubscription,
  statusWords,
} from "./plans";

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

  it("knows when a Stripe subscription still exists", () => {
    const live = (status: string, id: string | null = "sub_1") =>
      hasLiveSubscription({ status, stripe_subscription_id: id });
    expect(live("active")).toBe(true);
    expect(live("past_due")).toBe(true);
    expect(live("canceled")).toBe(false);
    expect(live("incomplete_expired")).toBe(false);
    expect(live("trialing", null)).toBe(false);
  });

  it("names statuses, and shows an unknown one as it is", () => {
    expect(statusWords("past_due")).toBe("Payment failed");
    expect(statusWords("toString")).toBe("toString");
  });
});
