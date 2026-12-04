# 6. Backend Schema

Tenant data is scoped by `workspace_id` and protected by RLS; shared reference data (tariff lines, rulings, measures, fees) is readable by any signed-in user and written only by the service role. Everything that changes over time carries effective dates.

**The full migration is `supabase/migrations/0001_init.sql`.** It is the source of truth; update this file when it changes.

## Tables

| Table | Kind | Holds | Write access |
| --- | --- | --- | --- |
| `workspaces`, `memberships`, `profiles` | Tenant | Companies, members, roles | Created by `create_workspace` / `accept_invitation`; settings and roles by owner/admin |
| `integrations` | Tenant | Shopify shop, Vault secret id for token | Server (OAuth callback, CD-020) |
| `products` | Tenant | Catalog items and extracted facts | Owner/admin/member |
| `classifications` | Tenant | Every code suggested/confirmed/overridden/verified, per market; one current per product+market | Agent jobs and confirm/override functions (CD-032, CD-041) |
| `agent_questions` | Tenant | Agent questions and seller answers | Agent jobs and answer function (CD-034) |
| `agent_runs` | Tenant | Model, prompt version, tool calls, tokens, cost | Service role only |
| `quotes`, `quote_lines` | Tenant | Saved landed-cost calculations | Owner/admin/member |
| `alerts`, `alert_items` | Tenant | Tariff-change notices and affected SKUs | Jobs (CD-061) |
| `documents` | Tenant | Commercial invoices and classification sheets, as snapshots of confirmed data | `create_commercial_invoice` / `create_classification_sheet` / `delete_document` only (CD-070/071) |
| `broker_orders` | Tenant | Paid verification requests | Server after payment (CD-080) |
| `subscriptions` | Tenant | Stripe billing state | Service role only (webhooks) |
| `billing_plans` | Shared | Plans: Stripe price lookup key, SKU limit, seats, displayed price, trial length | Migrations only (read by anyone) |
| `stripe_events` | Private | Each Stripe event received: outcome, workspace and the customer, subscription and price ids | `apply_stripe_subscription` only |
| `api_keys` | Tenant | Hashed API keys | Server (CD-114) |
| `invitations` | Tenant | Pending invites: email, role, SHA-256 of the token, expiry (7 days) | `create_invitation` / `accept_invitation` / `revoke_invitation` only |
| `audit_log` | Tenant | Append-only decision record | Database functions and triggers only |
| `tariff_revisions`, `tariff_lines` | Shared | Each schedule release and its lines + embeddings | Service role |
| `rulings`, `ruling_chunks` | Shared | CBP rulings and embedded chunks | Service role |
| `tariff_measures` | Shared | Chapter 99 overlays by line, origin, mode, date | Platform admin |
| `fee_schedules` | Shared | MPF, HMF, carrier fees by date | Service role |

## Enums

- `member_role`: owner, admin, member, viewer
- `class_status`: queued, needs_answer, in_review, suggested, confirmed, broker_verified, outdated
- `class_source`: ai, override, broker
- `market_code`: US, UK, EU, CA, AU

## Conventions

- HTS codes stored as digits only (`6109100012`); formatted with dots in the UI.
- `tariff_measures.origin_countries = '{**}'` means all origins.
- Money is `numeric`, never float.
- `fee_schedules.fee_type` is one of `mpf_formal`, `mpf_informal`, `hmf`, `carrier_brokerage`,
  `informal_entry_limit`; the limit itself is stored in `flat_amount`. Every row has a `pct` or a
  `flat_amount`.
- Percentages are stored as percent: `fee_schedules.pct` 0.3464 means 0.3464%, and
  `tariff_measures.rate_value` 25 means 25%. A `flat_per_item` measure stores US dollars per item.
- `tariff_measures.hts_prefixes` and `excluded_prefixes` hold digits only, matching the start of
  the 10-digit code.
- **Special programs and exemptions (CD-014):**
  - `special_programs`: who may claim each Special-column symbol (`A`, `A+`, `S`, `AU`), its
    countries, and whether qualifying goods skip the MPF.
  - `tariff_measures.exempt_programs`: null means nobody has checked, so the engine sends lines
    claiming a program to review; `'{}'` means no program is exempt.
  - Until rows are published, multilateral program claims (A, P, S, ...) go to review.
- Code that reads numeric columns for the landed-cost engine selects them as text
  (`rate_value::text`). PostgREST returns numeric as a JSON number, which the engine rejects.
- Embeddings are 1024-dimension; change the column type if the chosen Voyage model differs.
- Links between tenant rows use composite foreign keys on `(workspace_id, <parent>_id)` referencing
  `(workspace_id, id)`, so a row can only point at a parent in its own workspace (FK checks bypass
  RLS, so this is enforced by the keys, not the policies).
- `memberships`: owners manage every membership; admins manage non-owner memberships only, so only
  an owner can grant, change or remove the owner role. Only `role` is updatable, and a deferred
  constraint trigger keeps at least one owner in every workspace.
- `workspaces`: users can update settings columns only. There is no client delete: deleting is a
  soft delete (`deleted_at`) with a 7-day grace period, done by the server after an owner check.
- Anyone may leave a workspace (`mem_self_delete`); the owner trigger still keeps one owner.
- Products with confirmed codes or broker orders cannot be deleted by clients
  (`products_protect_records`), since the cascade would erase compliance records.
- `is_member`, `has_role`, `is_platform_admin` and every other SECURITY DEFINER function pin
  `search_path = ''` (checked by a test).
- `audit_log`: no client insert, update or delete; rows are written only by database functions and
  triggers, with `actor_id = auth.uid()`.
- Trigger `on_auth_user_created` creates a `profiles` row for every new auth user.

## Database functions

- `is_member(ws)`, `has_role(ws, roles[])`, `is_platform_admin()` — RLS helpers.
- `current_revision(market)` — latest imported revision (may not be in force yet; decisions use
  `revision_in_force`).
- `match_tariff_lines(embedding, revision_id, k)` and `match_rulings(embedding, hts_prefix, k)` — vector search for agent tools (revoked rulings excluded; `k` is clamped to 1–50).
- `active_measures(code, origin, mode, on_date)` — published overlays that apply.
- `content_hash` is computed by the database (`product_content_hash`, SHA-256) from everything the code can depend on: title, description, product type, tags, facts, images, customs value and currency, and weight (some HTS lines split on value or weight). A value sent by a client is never stored. Trigger `products_outdated` marks a confirmed or broker-verified code `outdated` when that hash changes (or when a client sends a different hash: a needless re-check at worst). Vendor and origin do not mark codes outdated.
- Constraint trigger `memberships_keep_owner` (`ensure_workspace_has_owner`) — deferred to commit; rejects any change that leaves an existing workspace with no owner. Account deletion (GDPR) must therefore delete the workspace or hand ownership over before deleting a sole owner's auth user.
- Trigger `on_auth_user_created` (`handle_new_user`) — creates the `profiles` row for each new auth user; sign-up metadata cannot set `is_platform_admin`.

- `create_workspace(name, home_country, business_type)` — creates the workspace with the caller as owner (max 20 owned per user) and audits it.
- `create_invitation(workspace, email, role)` — owner/admin only; only owners invite (or replace an invitation for) owners; at most 200 unexpired open invitations; returns the plain token once and stores its SHA-256; replaces any open invite for that address. Audit rows record the role, not the email.
- `accept_invitation(token)` — the signed-in user's confirmed email must match; single use; the inviter must still hold the role needed to send it and the workspace must not be deleted; adds the membership (keeps an existing role) and audits it.
- `revoke_invitation(invitation)` (admins cannot revoke owner invitations; audited only when something changed) and `workspace_members(workspace)` (members with emails, for members only).
- Trigger `memberships_audit` — every membership insert, role change and removal is written to `audit_log` with the acting user. `quotes.created_by` is always set to the signed-in user.

- `import_products(workspace, rows jsonb)` (CD-022): security invoker, so RLS applies.
  - **Who and how many:** owner, admin or member only, and never into a deleted workspace; 1–1,000 rows, each with a SKU and title, and no repeated SKU.
  - **Upsert:** upserts manual products by SKU. Manual means no integration and no external id; the unique index `products_manual_sku_key` covers these, so deleting an integration never collides with them.
  - **Blanks and currency:** blank fields never overwrite stored values. A customs value always comes with its currency, and neither is stored without the other.
  - **Returns:** `inserted`, `updated`, `unchanged`.
- Product value checks, the same limits as the import's Zod schema, so the Data API cannot skip
  them:
  - title 1–500 characters and not blank, SKU up to 100, description up to 20,000, vendor and
    product type up to 200, with no control characters (`is_clean_text`, `is_not_blank`);
  - ISO country and currency formats; value and weight non-negative and not NaN; a value always
    has a currency;
  - at most 250 tags of up to 100 characters, and at most 250 https image links of up to 2,000
    characters, with no empty elements (`all_match`);
  - `facts` is a JSON object of at most 64 KB.

- **Reference data editing (CD-014), for `tariff_measures`, `fee_schedules` and `special_programs`:**
  - **Who:** only platform admins whose session passed a TOTP check in the last 12 hours
    (`is_platform_admin_mfa()`: `is_platform_admin()`, JWT `aal = aal2` and a `totp` entry in
    `amr` under 12 hours old) can insert, update or delete. Everyone signed in reads published
    rows; admins with a fresh second factor also see drafts.
  - **Reading for quotes:** RLS shows drafts to an admin with a fresh second factor, so every
    loader that feeds the landed-cost engine filters `published = true` explicitly (like
    `active_measures`), whoever is signed in.
  - **Market:** `market` defaults to `US` on all three tables; other markets arrive with their
    packs.
  - **Author columns:** `created_by` and `published_by` are not granted to users, so select
    explicit columns (`select *` fails). Who changed what is in `reference_audit`.
  - **Second-factor attempts:** `admin_mfa_attempts` is private (RLS on, no policies). Only
    `record_mfa_event(kind)` and `mfa_failures_recent()` touch it; the app allows 5 wrong codes per
    admin per 15 minutes.
  - **Publishing (trigger `guard_reference_row`):** rows are drafts until `published`. Publishing
    stamps `published_at` and `published_by`, and `created_by` is always the inserting user.
  - **Published rows:** a signed-in user can never edit, unpublish or delete one. It accepts one
    end date (`effective_to`, not before its start). Server jobs with no signed-in user are not
    limited, like `protect_product_records`.
  - **Audit:** every insert, update and delete is written to `reference_audit` (table, row id,
    action, actor, old and new row), readable only by admins with aal2.
  - **Value checks match the landed-cost engine:**
    - digits-only HTS prefixes (2–10 digits);
    - ISO or `**` origins;
    - known modes, fee types and rate types;
    - a percentage or flat amount on every fee, with the informal limit in `flat_amount`;
    - min ≤ max, end ≥ start, and https sources.

- `catalog_items` (CD-023): view over products and their current US classification, with
  `security_invoker = true`, so the products and classifications policies apply. It is select-only
  for signed-in users and covered by the isolation suite. `catalog_facets(workspace)` counts
  products per status, origin and chapter for the catalog filters. Trigram indexes on product
  title and SKU keep search fast at 10,000+ products.

- `products.facts` (CD-024, used by CD-030):
  `{ materials: [{ name, percent | null }] (≤ 8; percent as a string, total ≤ 100), function, user,
  form, missing? }`. Validated by `lib/catalog/facts.ts`. Sellers edit it on the product page; the
  agent fills it and owns `missing`. It is part of the content hash, so an edit marks a confirmed
  code Outdated.
- Product edits from the page are conditional on the `updated_at` the page loaded (as text, to
  keep microseconds), so a save never overwrites a newer edit.

- **Review and decisions (CD-040 to CD-042, `0006_review.sql`):**
  - **Tariff in force:** `revision_in_force(market)` is the latest revision whose
    `effective_from` is today or earlier (`current_revision` also returns future ones).
    `is_filing_code(revision, code)` is true for a 10-digit leaf line of that revision.
    `hts_breadcrumb(revision, code)` returns the heading, each parent line and the line itself:
    a line's parent is the closest line above it with a smaller indent (indents can skip
    levels). This relies on `tariff_lines.id` being schedule order, so **the CD-010 importer
    must insert each revision as one ordered stream** (no parallel or reordered batches).
  - **Queue:** `review_queue` is a security-invoker view of current codes that need a person
    (`needs_answer`, `in_review`, `outdated`, `suggested`, in that priority, oldest first).
    `review_position(workspace, at, market)` returns the item at `at` (or the first one), the
    previous and next ids, its position and the total.
  - **Who:** `can_decide(workspace)` is owners, admins and members of a workspace that is not
    deleted. Each decision function checks it on an unlocked read first, then locks the product
    and then the classification or question (the same order as the product triggers), so
    decisions on one product run one at a time, never deadlock, and nobody can lock another
    tenant's rows.
  - **Confirm:** `confirm_classification(classification, code, content_hash)` accepts the
    current code only, and only when its code and the product's content hash are the ones the
    person saw. The status must be `suggested`, `in_review` or `outdated` and the code a filing
    line of the tariff in force. It sets `confirmed`, `confirmed_by`, `confirmed_at` and the
    revision, and writes `classification.confirm` (code, previous status, confidence, run,
    revision, content hash) to `audit_log`.
  - **Override:** `override_classification(product, expected_id, expected_code,
    expected_status, code, reason, content_hash, market)`: the expected values are the current
    classification the person saw (all null when there was none), so a code a colleague just
    confirmed or changed is never replaced unseen. It needs a 3–500 character reason. A
    `broker_verified` code can be replaced only by an owner or admin. The old row stays as
    history (`is_current = false`); the new row is `confirmed` with source `override`. It
    writes `classification.override` with the previous code, the reason and the revision.
  - **Answers:** `answer_agent_question(question, answer)` takes a 1–300 character answer, once,
    and only for a question of the run behind the product's current `needs_answer` code
    (`agent_run_id` matches; older questions are stale). When that run has no open questions
    left, the code goes back to `queued` for the agent (CD-034 starts the re-run). It writes
    `question.answer` with the question and answer.
  - **Errors:** 42501 not allowed (also no session: `not_authenticated`), 22023 invalid input,
    P0001 `stale`, `not_confirmable`, `unknown_code`, `broker_verified`, `already_answered`.
  - **Agent output (CD-032 writes, CD-042 shows):** `alternatives` is
    `[{ code (10 digits), why }]` (at most 5 shown), `citations` is
    `[{ kind: 'ruling', number, note? } | { kind: 'note', ref, note? }]`, `gri_path` is
    `['GRI 1', 'GRI 6', ...]`, and `agent_questions.options` is 2–5 answer strings. The page reads
    them leniently (`lib/classification/result.ts`) and leaves out anything malformed.

- **Quotes (CD-051, `0007_quotes.sql`):**
  - `quotes` stores what was quoted:
    - name, origin, mode, entry date and currency;
    - the exchange rate the person entered (`fx_rate_to_usd`, US dollars per unit, never built
      in), plus carrier, status (`ok` / `needs_review`) and the tariff revision used;
    - `totals`: the engine's shipment result (entry type, shipment fees, totals, warnings) and
      data notices.
  - `quote_lines` keep the title, SKU and code used, the quantity and unit value, whether the code
    was only suggested, and the engine's line result (`breakdown`). There is one line per
    `position` (1–100), so a quote holds at most 100 lines.
  - Checks match the calculator's Zod schema (including entry dates from 2000 to 2100) and
    refuse NaN and JSON over 32 KB. Every column a quote needs is `not null`. Deleting a product
    sets `product_id` to null and keeps the line.
  - **Writes only through `save_quote(workspace, quote, lines)`** (security definer; owners,
    admins and members of a live workspace; one transaction; audited as `quote.save`). Clients
    cannot insert, edit or delete quote rows, so a saved quote is never changed afterwards.
    The figures are the caller's own: the app prices on the server before saving, but a member
    calling the function directly can save any figures under their own name.
  - **Limits inside `save_quote`** (they hold however it is called): 2,000 quotes per workspace
    (`quote_limit`) and 60 saves per person per hour (`too_many_quotes`).
  - `delete_quote(quote)`: owners and admins of a live workspace; the lines go with it; audited
    as `quote.delete`.
  - The PDF is refused (422) for a quote of more than 1,500 printed rows, rather than cut off.
  - The calculator page lists the newest 20 quotes; `/app/landed-cost/quotes` pages through all
    of them, so every quote can be opened, downloaded or deleted.
  - A saved quote is shown and printed as stored, never recomputed. On the way back it is
    checked with Zod, and "Source" links are taken from the published measure and fee rows by
    id, never from the stored JSON.
  - `revision_on(market, date)` is the tariff revision in force on a date: a quote's base rates
    come from the revision in force on its entry date, like its measures, fees and programs.
  - **Column 2 countries** are a reserved `special_programs` row with symbol `C2` (HTSUS General
    Note 3(b)): countries, effective dates, source and the admin publish workflow, like any
    program. The calculator reads it as the engine's `column2Countries` and never treats `C2` as
    a program a line can claim. While no `C2` row is in force on the entry date, every quote
    is priced at General rates and marked `needs_review`, with a notice.

- **Documents (CD-070/071, `0008_documents.sql`):**
  - A document is a snapshot in `documents.meta`, built by the database from confirmed data, so
    it can never carry a code nobody confirmed. Its PDF (and a sheet's CSV) is generated from
    that snapshot on every download, so a download always matches the record. Nothing goes to
    Storage: `storage_path` is unused and nullable (Flow E's "PDF saved to Storage" became this,
    see docs/05-app-flow.md).
  - `kind`, `title` (1–200 clean characters), `meta` (a JSON object of at most 16 MB, above the
    largest snapshot the functions build: about 10 MB for 2,000 lines of 4-byte characters),
    `created_by` and `created_at` are `not null`. Invoice numbers are unique per workspace
    (unique index on `meta->>'number'` for invoices).
  - **Writes only through the functions below** (security definer; clients cannot insert, edit
    or delete documents; each write is audited as `document.create` / `document.delete`).
  - `create_classification_sheet(workspace)`: owners, admins and members of a live workspace.
    Lists every product with a `confirmed` or `broker_verified` current US code (SKU, title,
    description cut to 300 characters, code, origin, customs value and currency, status, who
    confirmed it and the UTC date), sorted by SKU, then title. `meta` is
    `{version: 1, market: 'US', lines, excluded}`, where `excluded` counts the products left out.
  - `create_commercial_invoice(workspace, invoice, items)`: same roles. `invoice` is
    `{number, date, currency, incoterm, shipper, consignee}` as the person typed it, checked like
    the form (number one line of 1–40 characters, ISO date 2000–2100, ISO currency code,
    Incoterms 2020, parties 1–600 clean characters on at most 10 lines, so both fit side by side
    on the PDF's first page). `items` is 1–200
    `{product_id, quantity (1–1,000,000), unit_value (up to 10 digits and 2 decimals)}`, each
    product once. Every product must have a confirmed or broker-verified current US code and a
    country of origin; the code, origin, title and SKU come from the database, never the caller.
    The products are locked (`for share`) from the checks until the invoice is saved, so an edit
    can't make a line drop out; an invoice with fewer lines than items is refused.
    `meta` is `{version: 1, number, date, currency, incoterm, shipper, consignee, lines}`; totals
    are not stored but computed by `lib/tariff/money` when shown or printed.
  - `delete_document(document)`: owners and admins of a live workspace; audited only when it
    deleted the row (two people deleting at once record one delete).
  - **Limits inside the functions** (they hold however they are called): 2,000 documents per
    workspace (`document_limit`) and 60 per person per hour (`too_many_documents`), counted from
    `document.create` audit rows so deleting does not reset it. Creates in one workspace take a
    transaction advisory lock first, so parallel calls can't all pass the counts. A sheet holds
    at most 2,000 products (`too_many_lines`).
  - **Errors:** 42501 not allowed; 22023 invalid input, the message naming the field
    (`invalid_number`, `invalid_date`, `invalid_currency`, `invalid_incoterm`, `invalid_shipper`,
    `invalid_consignee`, `invalid_items`); P0001 `nothing_confirmed`, `too_many_lines`,
    `unconfirmed_product` / `missing_origin` (detail: the product ids), `duplicate_number`,
    `document_limit`, `too_many_documents`.
  - The confirmer's name is their profile name, else their email, while they are a member of
    the workspace, and "A former member" once they have left (as the product page shows them).
    Each person is looked up once per sheet (a materialized CTE: as a joined subquery the lookup
    was rescanned once per line).
  - **Profile names** (`profiles.full_name`) are 1–200 characters, not blank, with no control
    characters, line separators or invisible direction marks and overrides; joiners are allowed
    (`is_valid_profile_name`, a check constraint). Sign-up
    cleans the name the identity provider sends (`clean_profile_name`); existing names were
    cleaned the same way.
  - On the way back each snapshot is checked with Zod (`lib/documents/stored.ts`); one that does
    not match is not shown or printed, but an owner or admin can still delete it.

- **Billing (CD-090, `0009_billing.sql`):**
  - `billing_plans` holds each plan's Stripe price lookup key, SKU limit, seats, displayed price
    (US cents) and, for the trial, its length: limits are data. Starter's seats are not in the
    PRD; it has one.
  - Every workspace has one `subscriptions` row, created with the workspace by a trigger
    (`start_trial`): plan `trial`, status `trialing`, the trial's SKU limit, ending 14 days on.
    `plan`, `sku_limit` and `status` are `not null`; `status` is one of Stripe's statuses and
    `plan` references `billing_plans`.
  - Members can read `plan`, `sku_limit`, `status`, the trial, period and cancellation dates
    (column grants); the Stripe customer, subscription and price ids are server-side only:
    they are kept in `subscriptions` and `stripe_events`, never in `audit_log` (which members
    read).
  - `link_stripe_customer(workspace, customer, actor)` (service role only): Checkout creates
    the workspace's Stripe customer once and links it before the first Checkout (`linked`,
    `already_linked`, `mismatch` when another is linked, `not_owner` unless the actor is an
    owner of that workspace, `unknown_workspace` for a missing or deleted one). A workspace has
    one Stripe customer. The `billing.customer` audit row names the owner, not the customer.
  - Only `apply_stripe_subscription` (service role only) changes the rest, with the
    subscription's current state as the webhook fetches it from Stripe: it records the event id
    in `stripe_events` first (a redelivery returns `duplicate`), finds the workspace from the
    subscription's metadata or else its customer (never a deleted workspace), never moves a
    workspace to another customer (`customer_mismatch`), ignores another subscription's events
    while one is live (`other_subscription`), ignores a state fetched before the one already
    applied (`stale`; `stripe_synced_at` is when the route asked Stripe for the applied state, taken before the
    request, so a state read before a change never wins over one read after it), takes the plan from
    the price's lookup key (`unknown_price` otherwise), stores the outcome, workspace and Stripe
    ids on the event, and writes a `billing.subscription` audit row with the event id, plan and
    status.
  - **What a workspace may use follows the status:** a paid plan's SKU limit applies while the
    subscription is `active` or `past_due` (a grace period); while Stripe's trial runs (someone
    paid before ours ended: nothing is charged yet) or once it is canceled, unpaid, incomplete or
    paused, the trial's limit applies. `plan` still names the plan subscribed to, and the billing
    page says when a paid trial's limits start.
- **Limits and paywall (CD-091, `0010_limits.sql`):**
  - `plan_access(plan, status, trial_ends_at)` is the one rule: the workspace's own trial while
    it runs, else a paid plan that is `active`, `past_due` or `trialing` (Stripe's trial).
    Anything else means the plan has ended.
  - `workspace_billing(workspace)`, `over_limit_products` and `classification_allowed` are
    security definer and answer only members (and server code with no signed-in user); their
    counts skip the per-row policy check, so they stay cheap on a large catalog.
    `workspace_billing` returns whether the plan is in force, the plan, status, trial end, SKU
    limit, product count and how many are over.
  - **SKU limit:** `products.created_at` is now `not null`; a workspace's first N products by
    `(created_at, id)` are within the limit (index `products_workspace_order`). That order is
    the database's: `protect_product_keys` sets a signed-in person's new product to now, keeps
    `created_at` on edits, and refuses changing a product's `id` or `workspace_id` (42501
    `immutable_product_key`); server code (store sync) may keep the store's dates.
    `over_limit_products(workspace, ids)` returns which of up to 500 given products are beyond
    it (the catalog marks them). `classification_allowed(workspace, product)` returns `ok`,
    `over_limit`, `plan_ended` or `unknown_product`. The jobs ask it before any AI work, and
    `agent_runs` enforces it: a run for a product over the limit, or once the plan has ended,
    is refused (`CD402` with that answer as the message).
  - **Ceiling:** at most 50,000 products per workspace, whoever adds them (`too_many_products`,
    checked once per statement).
  - **Paywall:** a `require_plan` trigger on `products` (insert, update), `classifications`
    (insert, update), `agent_questions` (update), `quotes` (insert) and `documents` (insert)
    refuses a member's write once the plan has ended (SQLSTATE `CD402`, message `plan_ended`),
    whether it comes directly or through a database function. Anyone who isn't a member is left
    to row-level security, so they learn nothing about another workspace's plan. Server code
    without a signed-in user (store sync, jobs, webhooks) and deletions are not affected, and
    clearing a product's store link (when its integration is deleted) is allowed.
    `workspace_has_access` (security definer, used by the trigger) is not callable by clients.
  - **One free trial per person:** `start_trial` records the creator in `trial_claims`: the
    SHA-256 of their email, normalised by `trial_email_key` (lower case, no `+tag`, Gmail
    without dots), kept 12 months; earlier creators were backfilled from the audit log, and an
    email change carries the claim to the new address. Later workspaces, and a signed-in person
    with no email, start with `trial_ends_at` null (no trial). A workspace created by server code
    (no person) gets the trial: CD-021 must decide whom a store install claims it for. It raises
    `no_trial_plan` if the trial plan is missing, so every workspace has a subscription row.

## Tests

- `tests/db/rls-coverage.test.ts` statically checks every migration: RLS on every table, a required
  `workspace_id` on tenant tables, policies scoped by workspace, read-only shared data.
- `tests/db/isolation.test.ts` (CD-005) signs in as members of two workspaces against a live
  database and proves neither can read, change, move or link to the other's rows in any tenant
  table, that each role can only insert what docs/03-security.md allows, and covers `workspaces`,
  `profiles`, `audit_log`, owner rules and shared reference data. It refuses to run against a
  non-local database.
  - CI: runs against `supabase start` with `TEST_DATABASE_URL` and `REQUIRE_DB_TESTS=1`.
  - Locally with Supabase: `pnpm db:start`, then
    `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres pnpm test:db`.
  - Locally on plain Postgres (no Docker): create an empty database, apply
    `tests/db/supabase-shim.sql` and then the migrations with `psql`, and point
    `TEST_DATABASE_URL` at it. The shim fakes `auth.users`, `auth.uid()` and the Supabase roles;
    never apply it to a Supabase project.
