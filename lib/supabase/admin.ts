import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "./types";

/**
 * The service-role client, for server code that acts without a user: the Stripe webhook (CD-090)
 * and jobs. It bypasses RLS, so it is used only after the caller is verified some other way (a
 * webhook signature), and never imported by client components ("server-only" makes that a build
 * error). Null when the secret key isn't configured.
 */
export function createAdminClient() {
  const url = z.url().safeParse(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url.success || !key) return null;
  return createClient<Database>(url.data, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
