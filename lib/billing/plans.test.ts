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
