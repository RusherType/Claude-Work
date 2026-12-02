import "server-only";
import { getStripe } from "@/lib/billing/stripe";
import { readStripeEvent } from "@/lib/billing/webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

type ApplyArgs =
  Database["public"]["Functions"]["apply_stripe_subscription"]["Args"];

// CD-090: Stripe's webhook. Nothing is read from the body until its signature is verified with
// STRIPE_WEBHOOK_SECRET; then only subscription events change billing state, through
// apply_stripe_subscription (idempotent, and an older event never overwrites a newer one).
// A 2xx tells Stripe the event is done; a 5xx makes it retry.

/** Stripe events are a few kilobytes; anything far bigger is not one. */
const MAX_BODY_BYTES = 512 * 1024;

export async function POST(req: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const db = createAdminClient();
  if (!stripe || !secret || !db)
    return new Response("Billing is not configured", { status: 503 });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return new Response("Too large", { status: 413 });
  const body = await req.text();
  if (Buffer.byteLength(body) > MAX_BODY_BYTES)
    return new Response("Too large", { status: 413 });

  let event: unknown;
  try {
    // Checks the signature and that the event is under 5 minutes old (replays are refused).
    event = await stripe.webhooks.constructEventAsync(body, signature, secret);
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }

  const read = readStripeEvent(event);
  if (read.kind !== "subscription")
    // Verified but nothing for us (another event type, or a shape we don't use): acknowledge,
    // since Stripe retrying would not change it.
    return Response.json({ received: true, outcome: read.kind });

  // The generated types mark every argument non-null; the function takes null for workspace,
  // period end and trial end.
  const { data, error } = await db.rpc(
    "apply_stripe_subscription",
    read.update as unknown as ApplyArgs,
  );
  if (error) return new Response("Could not record the event", { status: 500 });
  return Response.json({ received: true, outcome: data });
}
