import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "./types";

/**
 * The service-role client, for server code that acts without a user or must read what RLS
 * hides: the Stripe webhook and Checkout (CD-090), and jobs. It bypasses RLS, so it is used only
 * after the caller is verified some other way (a webhook signature, or the owner's role checked
 * first), and never imported by client components ("server-only" makes that a build error).
 * Null when the secret key isn't configured.
 *
 * The key is SUPABASE_SECRET_KEY (docs/owner-checklist.md); SUPABASE_SERVICE_ROLE_KEY, the older
 * name, is read too, so an environment set up from an older template still works.
 */
export function createAdminClient() {
  const url = z.url().safeParse(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url.success || !key) return null;
  return createClient<Database>(url.data, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
