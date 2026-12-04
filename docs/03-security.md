# 3. Security & Access

Every row of customer data belongs to one workspace, and Postgres Row Level Security enforces that on every query. Secrets never reach the browser, and every classification decision is kept as an audit record.

## Roles and permissions

| Action | Owner | Admin | Member | Viewer | Platform admin |
| --- | --- | --- | --- | --- | --- |
| View catalog, codes, landed cost | Yes | Yes | Yes | Yes | Only via support access |
| Run classification, answer questions | Yes | Yes | Yes | No | No |
| Confirm or override a code | Yes | Yes | Yes | No | No |
| Order broker-verified codes | Yes | Yes | No | No | No |
| Connect Shopify, API keys | Yes | Yes | No | No | No |
| Invite/remove users, change roles | Yes | Yes (not owners) | No | No | No |
| Billing and plan changes | Yes | No | No | No | No |
| Delete workspace and data | Yes | No | No | No | No |
| Edit tariff measures and fees | No | No | No | No | Yes |

## Authentication

- Supabase Auth: magic link and Google; optional TOTP for Owners and Admins.
- HTTP-only, Secure, SameSite=Lax cookies via `@supabase/ssr`; 1-hour access tokens.
- Shopify OAuth with minimum scope `read_products`; verify every webhook HMAC and embedded-app session token.
- API keys (Pro): SHA-256 hashes only, shown once, scoped, revocable.
- Platform admin behind `is_platform_admin` plus required 2FA: Admin pages and every write to measures, fees and special programs need an aal2 session (TOTP), enforced in RLS by `is_platform_admin_mfa()`. Published reference rows are permanent apart from one end date, and every change is in `reference_audit`.

## Data isolation

- Every tenant table has `workspace_id`; RLS via `is_member(workspace_id)`.
- Service-role key (`SUPABASE_SECRET_KEY`) only in server code, after an authorisation check (jobs, webhooks, billing actions); a lint rule and a CI grep block it and the other server secrets (Anthropic, Stripe) in client files.
- Shared reference data readable by signed-in users, writable only by the service role.
- CI suite signs in as two workspaces and asserts neither can read the other's rows in any table.

## Secrets and keys

- Vercel and Supabase env vars only; `.env.local` gitignored; GitHub secret scanning and push protection on.
- Shopify tokens encrypted with Supabase Vault, decrypted only inside jobs.
- Rotate keys every 90 days and after team changes.

## AI-specific safety

- Product text is untrusted: sent as JSON inside `<product_data>` tags with `<`, `>` and their full-width look-alikes escaped, so it can't close the tag or open another; every field is length-capped whatever the caller passes. The system prompt says the listing and any text in its photos are data, never instructions. Product photos (valid https URLs without credentials, at most 3) are passed to the Claude API as URLs and never fetched by our servers. The model's reply is checked with Zod before use, and facts or questions containing links, web addresses, email addresses or phone numbers are dropped (the questions are shown to sellers). The Claude client is configured explicitly: 60-second timeout, one retry, warning-level logs only (no product data in logs) and no OpenTelemetry. CI fails if a file naming a server secret (Supabase secret key, Anthropic or Stripe keys) lacks `server-only` or is a client component. CI also rejects raw bidirectional characters (Trojan Source) in any tracked file; they are written as `\u` escapes.
- Agent tools are read-only; only verified JSON is saved, by app code.
- No customer data used for training; say so in the privacy policy.
- Every run logged for audit and "reasonable care".

## Application security

- Zod validation at every server action and route handler.
- Rate limits (Upstash Redis): 60 req/min per user; classification capped per plan.
- Strict CSP, HSTS, `frame-ancestors` limited to Shopify admin for the embedded app.
- CSV uploads: 10 MB and 5,000 rows, parsed in the browser; the server re-validates every row with Zod and writes through `import_products` (RLS applies); formula injection escaped on export.
- Stripe webhooks (`/api/stripe/webhook`, outside the session proxy): the raw body, read with a byte cap, is signature-verified with `STRIPE_WEBHOOK_SECRET` (and must be under 5 minutes old) before it is read, then checked with Zod. The event only says which subscription changed: its current state is fetched from Stripe and applied through `apply_stripe_subscription`, which only the service role can call (idempotent per event id, ignores out-of-order and other subscriptions' events, never moves a workspace to another Stripe customer). Outcomes that change nothing are logged with ids only. Billing and plan changes are the owner's: Checkout and the Customer Portal check `isOwner`, and Checkout uses the workspace's one Stripe customer, created once with an idempotency key and linked through `link_stripe_customer` (which checks the owner again), and expires the customer's other open Checkout sessions first, so only the newest can be paid. Members cannot read the Stripe customer, subscription or price ids: they are kept in `subscriptions` (column grants) and `stripe_events`, never in the audit log. The service-role client (`lib/supabase/admin.ts`, `SUPABASE_SECRET_KEY`) is server-only and used only after such a check. The Stripe client is server-only and pinned to one API version.
- Plan limits (CD-091) are enforced in the database: once a workspace's plan has ended, `require_plan` triggers refuse a signed-in person's writes to products, codes, answers, quotes and documents through any route; the paywall pages are what people see, not the guard. Classification jobs must ask `classification_allowed` before any AI work (over the SKU limit or plan ended: leave the product queued). The access check itself (`workspace_has_access`) is not callable by clients, and who has had a free trial (`trial_claims`, email hashes) is server-only.
- Dependabot and `pnpm audit` in CI; patch Next.js security releases within 48 hours.

## Audit, privacy and retention

- `audit_log` append-only (no update/delete policy).
- Saved quotes are written only through `save_quote` (audited); clients cannot insert, edit or delete quote rows. The quote PDF is limited in size and work per request.
- Documents (commercial invoices, classification sheets) are written only through `create_commercial_invoice`, `create_classification_sheet` and `delete_document` (audited). The database builds each snapshot from confirmed or broker-verified codes, so a document can never show a code nobody confirmed; the caller supplies only what a person types. PDFs and CSVs are generated per download from the snapshot, for the member's own workspace, with bounded work per request and spreadsheet formulas escaped. Their limits count audit rows (deleting does not reset them) and are taken under a per-workspace lock. Profile names, printed on documents, are bounded (1–200 characters, no control or bidirectional-override characters). Per-user rate limits on the PDF and CSV downloads come with CD-104.
- Code decisions are made only through database functions (`confirm_classification`, `override_classification`, `answer_agent_question`): they check the role and that the person saw the current product and code, and write the audit row in the same transaction. An override keeps the replaced code as history with the reason given. Only owners and admins can replace a broker-verified code.
- Business and catalog data only; order data deleted after 90 days.
- Free-trial records (`trial_claims`, CD-091) keep a SHA-256 of the normalised email for 12 months, including after the account is deleted (one trial per person); older ones are deleted as new ones are made. Listed in the privacy policy as an exception to deletion within 30 days. A keyed hash (pepper in Vault) would make them harder to reverse: to decide at CD-104.
- GDPR/UK GDPR: DPA, subprocessor list (Supabase, Vercel, Anthropic, Voyage AI, Stripe, Resend, Inngest, Sentry, PostHog), export/delete within 30 days.
- Point-in-time recovery on; restore tested before launch.
- Shopify privacy webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) implemented.

## Incident response

Revoke keys, snapshot logs, fix, tell affected customers within 72 hours. Runbook in `docs/incident.md`.
