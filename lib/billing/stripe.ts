import "server-only";
import Stripe from "stripe";

/** The Stripe API version this code was written against; pinned so Stripe can't change shapes. */
export const STRIPE_API_VERSION = "2026-10-28.endive" as const;

/** The Stripe client, or null when STRIPE_SECRET_KEY isn't configured (local and CI). */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    appInfo: { name: "ClearDuty" },
  });
}
