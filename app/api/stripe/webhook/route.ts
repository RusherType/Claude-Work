import "server-only";
import Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import {
  readStripeEvent,
  subscriptionUpdate,
  type EventRef,
} from "@/lib/billing/webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

// CD-090: Stripe's webhook. Nothing is read from the body until its signature is verified with
// STRIPE_WEBHOOK_SECRET. For a subscription event, the subscription's current state is fetched
// from Stripe and applied through apply_stripe_subscription (idempotent per event). A 2xx tells
// Stripe the event is done; a 5xx makes it retry, so only failures a retry can fix return one.
// Outcomes that change nothing are logged (ids and outcome only, no personal data); Sentry picks
// server logs up once it is connected (CD-007). The proxy does not run on this route.

type ApplyArgs =
  Database["public"]["Functions"]["apply_stripe_subscription"]["Args"];

/** Stripe events are a few kilobytes; anything far bigger is not one. */
const MAX_BODY_BYTES = 512 * 1024;

/** The body as text, refusing more than `max` bytes without reading past them. */
async function readBody(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const note = (outcome: string, event?: EventRef, extra?: object) =>
  console.warn("stripe webhook", {
    outcome,
    event: event?.id,
    type: event?.type,
    ...extra,
  });

export async function POST(req: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const db = createAdminClient();
  if (!stripe || !secret || !db)
    return new Response("Billing is not configured", { status: 503 });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });
  const body = await readBody(req, MAX_BODY_BYTES);
  if (body === null) return new Response("Too large", { status: 413 });

  let event: unknown;
  try {
    // Checks the signature and that the event is under 5 minutes old (replays are refused).
    event = await stripe.webhooks.constructEventAsync(body, signature, secret);
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }

  const read = readStripeEvent(event);
  if (read.kind === "ignored")
    return Response.json({ received: true, outcome: "ignored" });
  if (read.kind === "invalid") {
    // Verified but not a shape we can use: a retry would not change it.
    note(`invalid ${read.reason}`, read.event);
    return Response.json({ received: true, outcome: "invalid" });
  }

  // Taken before asking: Stripe reads the state after this moment, so a state stamped later
  // than a change has seen it, and an older state never wins over a newer one (whereas a stamp
  // taken after a slow answer could make a state read before a change look newer than it).
  const fetchedAt = new Date();
  let subscription: Stripe.Subscription;
  try {
    subscription = await stripe.subscriptions.retrieve(read.subscriptionId);
  } catch (e) {
    if (
      e instanceof Stripe.errors.StripeInvalidRequestError &&
      e.code === "resource_missing"
    ) {
      note("subscription missing", read.event);
      return Response.json({ received: true, outcome: "missing" });
    }
    note("subscription fetch failed", read.event);
    return new Response("Could not fetch the subscription", { status: 500 });
  }

  const current = subscriptionUpdate(read.event, subscription, fetchedAt);
  if (current.kind === "invalid") {
    note(`invalid ${current.reason}`, read.event, {
      subscription: read.subscriptionId,
    });
    return Response.json({ received: true, outcome: "invalid" });
  }

  // The generated types mark every argument non-null; the function takes null for workspace,
  // cancellation date, period end and trial end.
  const { data, error } = await db.rpc(
    "apply_stripe_subscription",
    current.update as unknown as ApplyArgs,
  );
  if (error) {
    note("database error", read.event, { code: error.code });
    return new Response("Could not record the event", { status: 500 });
  }
  if (data !== "applied" && data !== "duplicate")
    note(data, read.event, { subscription: read.subscriptionId });
  return Response.json({ received: true, outcome: data });
}
