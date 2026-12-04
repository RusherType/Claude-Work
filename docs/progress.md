# Progress log

One entry per working session: date, tickets done, test status, eval score, open questions.

## 2026-10-07

**Tickets done:** none yet (CD-001 was done before this log started).

**Changes:**

- Docs fixed before Phase 1: CD-030 now depends on CD-002 (sample products in the repo) instead of
  CD-021, which is in a later phase; CD-002 staging apply is done by the owner; `/ticket` skill waits
  for plan approval only on migration, RLS, auth, billing and agent tickets, and works on the
  session's pinned branch in cloud sessions; master prompt account list adds Google OAuth, Vercel,
  LLM tracing and Upstash Redis.
- `pnpm typecheck` now runs `next typegen` first; it failed on a clean checkout because Next 16
  generates `LayoutProps` and other route types.

- CD-002 (in progress): Supabase CLI 2.120 as a dev dependency, `db:start|stop|reset|types`
  scripts, `supabase/config.toml`, and a static migration guard (`tests/db/`) that checks every
  table has RLS, tenant tables have a required `workspace_id` and workspace-scoped policies, and
  `audit_log` only allows select and insert. The migration is not yet applied anywhere: this
  sandbox cannot pull Supabase container images. CI applies it instead; `lib/supabase/types.ts`
  comes from the CI `db` job, which stays red until those types are committed.
- CD-006 (in progress): GitHub Actions `check` (lint, format, typecheck, unit, service-role guard,
  audit, build), `e2e` (Playwright) and `db` (migrations, `db lint`, security advisors, type
  drift); actions pinned to SHAs; Dependabot. Vercel previews wait for a Vercel account.
- ESLint blocks `SERVICE_ROLE` in `"use client"` files; CI requires `import "server-only"` in any
  file that mentions it. `server-only` added as a dependency.
- `PLAYWRIGHT_CHROMIUM_PATH` optionally points Playwright at a preinstalled Chromium.
- Next 16 renamed `middleware` to `proxy`; CD-003 will use `proxy.ts`.

**Test status:** lint, format, typecheck, build, unit tests (18) and Playwright (2) green locally.
`pnpm audit --prod` clean; one high in dev-only lint tooling (`braces` via eslint-config-next).

**Eval score:** n/a (eval harness is CD-036).

**Open questions:**

- Build runs in a Claude Code cloud session. Its network policy blocks `hts.usitc.gov`,
  `rulings.cbp.gov`, `api.voyageai.com` and the container image hosts
  (`pkg-containers.githubusercontent.com`, AWS CloudFront); CD-010, CD-012, CD-013 and a local
  Supabase need them allowed.
- (Approved and done, see below.) Migration findings waiting for approval: cross-tenant foreign keys
  (composite `(workspace_id, id)` keys), `audit_log` insert must pin `actor_id = auth.uid()`, and
  admins must not be able to grant or remove the owner role.
- Accounts not created yet: Supabase staging, Google OAuth client, Vercel, Sentry, PostHog, Langfuse,
  Voyage. Keys go in the cloud environment's settings, never in chat or the repo.

## 2026-10-07 (continued)

**Approved by owner ("go"):** migration fixes (cross-workspace links, audit actor, owner role) and
the CD-003 plan.

**Done (waiting for CI before ticking):**

- Migration 0001 (not yet applied anywhere, so edited in place): composite `(workspace_id, id)`
  foreign keys between tenant tables; `audit_log` inserts pin `actor_id = auth.uid()`; only owners
  grant, change or remove the owner role; a workspace always keeps an owner; only `memberships.role`
  and workspace settings columns are client-updatable; vector search `k` capped at 50; a profile row
  is created for every new auth user.
- CD-005: `tests/db/isolation.test.ts`, 159 live tests (every tenant table, workspaces, profiles,
  audit log, roles, shared data, every composite FK). Mutation-tested: 11 deliberately broken
  protections were each caught. Runs locally on Postgres 16 + `tests/db/supabase-shim.sql`; CI runs
  it on real Supabase.
- CD-003: magic-link and Google sign-in (`@supabase/ssr`, `getClaims`), `proxy.ts` protecting
  `/app`, `/auth/callback` with open-redirect protection, sign-out, `/app` layout re-checks the
  session. Playwright: redirect tests run locally; the full magic-link flow runs in CI against the
  local Supabase mailbox.
- CD-011: `lib/tariff/rate.ts` parses General, Column 2 and Special rate text into exact decimal
  strings; 61 tests. Must be re-checked against the real USITC export when CD-010 runs.

**Env vars the app reads:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`NEXT_PUBLIC_AUTH_GOOGLE_ENABLED` (`true` once the Google OAuth client is set up).

**Security follow-ups from the CD-005 audit (assigned to the ticket that builds the feature):**

- CD-020: `integrations` writable only by the service role (OAuth callback); today any owner/admin
  can claim a `shop_domain` and the global unique key reveals other workspaces' stores.
- CD-041: classifications status/source/`confirmed_by` set by server code only (members can
  currently write `broker_verified` and forge `confirmed_by`; same for `answered_by`,
  `created_by`).
- CD-070/071: `documents.storage_path` must start with the workspace id; add Storage policies.
- CD-080: `broker_orders` insert-only for clients; status, payment and verified code via service
  role.
- CD-014: platform-admin policies must also require MFA (`aal2`).
- CD-104: `search_path = ''` on all functions; server-generated ids; api key and audit inserts via
  the server.

- CD-004 is the real gate for the items above: once users can create workspaces, every tenant
  table is writable through the Data API. CD-004 must revoke direct client writes on
  `integrations` and `broker_orders` and restrict `classifications`/`documents` columns before it
  ships, then each feature ticket opens what it needs.

**Fixed after the second review and audit:** open redirect via dot segments (`/.//evil.example`)
in `safeNext`; `token_hash` callback branch removed (login CSRF); HTTP-only, Secure session
cookies; baseline security headers (frame-ancestors none, nosniff, referrer policy, HSTS in
production); sign-in links use `NEXT_PUBLIC_SITE_URL` when set; owner trigger locks the workspace
row; `TRUNCATE`/`TRIGGER`/`REFERENCES` revoked from API roles; isolation writes clear referencing
rows first and fail on any error other than 42501; `/app` loading and error states. 15 broken
protections now each fail the suite.

**Still open from the audit:**

- Sign-in rate limits and CAPTCHA (needs Upstash and Turnstile/hCaptcha accounts) — CD-104.
- Production Supabase must keep `enable_confirmations = true` (set locally); add to launch
  checklist.

**Test status:** lint, format, typecheck, build, 124 unit tests, 161 + 25 database tests, 8 local
Playwright tests green. GitHub CI was stuck in "queued" from 15:12 to about 16:05 UTC.

**Open questions:** none new.

## 2026-10-07 (ticket status)

- **Ticked:** CD-005 (isolation suite; reviewer APPROVED, security audit PASSED, CI green on real
  Supabase at 6674cfb) and CD-011 (rate parser, 61 tests).
- **Done but not ticked:**
  - CD-002: migration applies cleanly on local Supabase in CI and types are committed; waiting on
    the owner's staging apply (`supabase link` + `supabase db push`).
  - CD-003: magic-link sign-in, sign-out and `/app` protection pass in CI against real Supabase
    Auth; Google sign-in is untested until a Google OAuth client exists.
  - CD-006: CI done; Vercel previews need a Vercel account. Previews must set
    `NEXT_PUBLIC_SITE_URL` (e.g. from `VERCEL_URL`) and add the preview domain to Supabase's
    redirect allow list, or magic-link sign-in fails there.
- **Mutation testing:** 17 deliberately broken protections, each caught by the suite.

## 2026-10-08

**CD-004 (approved by owner, "go"):** migration `0002_workspaces.sql` closes direct client writes
on every table whose rows come from server code (integrations, classifications, agent questions,
alerts, documents, broker orders, API keys, audit log, new memberships) and adds `invitations`
plus `create_workspace`, `create_invitation`, `accept_invitation`, `revoke_invitation`,
`workspace_members` and a membership audit trigger. App: create-workspace empty state on `/app`,
workspace switcher, Team page (members, role changes, remove/leave, invite with copyable link,
pending invitations, revoke), `/invite/[token]` accept page. Invite emails arrive with Resend in
Phase 4; until then the inviter copies the link (owner's decision).

**Tests:** 22 live tests for the new functions (6 deliberately broken function rules each caught);
isolation suite extended to `invitations` and the stricter insert matrix (194 tests); role helper,
country and error-message unit tests; Playwright end-to-end flow (create, invite, accept in a
second browser, reuse refused, role change, last owner cannot leave) runs in CI.

**CD-004 review and audit round 1:** reviewer found 10 issues, security audit PASSED with 4
mediums; all fixed. Forms post their workspace id (no stale-tab cross-workspace actions); admins
cannot revoke or replace owner invitations; expired invitations no longer count toward the cap;
anyone can leave; no client hard-delete of workspaces; invitations from a removed/demoted inviter
stop working; RLS helpers pin `search_path = ''`; product content edits mark confirmed codes
outdated again; products with confirmed codes or broker orders cannot be deleted by clients;
leftover write grants revoked; Team page accessible names, error states and copy-link handling.
Next.js patched to 16.3.8 (GHSA-cjq9-62q9-8jv4). Database test files now run one at a time (they
share one database and take table locks). 12 more deliberately broken rules, each caught.
Deferred: invite token in the URL path (L4) — scrub `/invite/*` when PostHog/Sentry land (CD-007).

**CD-004 ticked:** reviewer APPROVED, security audit PASSED (two rounds), CI green at a86f9bf
including the end-to-end invite flow on desktop and mobile against real Supabase. Final round also
closed an edit-then-delete bypass for confirmed codes and an accept-vs-removal race (inviter
membership locked FOR SHARE, verified with two concurrent sessions).

**Phase 1 status:** done CD-001, CD-004, CD-005, CD-011. Done but waiting on the owner: CD-002
(staging apply), CD-003 (Google OAuth client), CD-006 (Vercel account). Blocked on network access
and accounts: CD-007 (Sentry, PostHog, Langfuse), CD-010 (hts.usitc.gov), CD-012 (Voyage).

## 2026-10-12

**CD-050 (cost engine) ticked:** `lib/tariff/landed-cost/` is a pure function using exact
decimals (`decimal.js` added). Rules are in `docs/02-architecture.md`. Tests:
- the 46 hand-worked cases, written first;
- 33 rule tests, including program eligibility (`A+`, `A*`, bilateral agreements), MPF and overlay
  exemptions, data problems going to review, and invalid input;
- 23 money-helper tests;
- 13 deliberate rule breaks, each caught.

The reviewer approved after three rounds. The first round found guesses that returned "ok":
- unchecked program eligibility;
- MPF charged on FTA goods;
- no overlay exemption for USMCA goods;
- a missing code status treated as confirmed.

All of them now go to review or are modelled as data. The second round found two more:
- a claim the Special column doesn't list skipped the overlay and MPF exemptions;
- an exemption for `S+` also matched a plain `S` claim.

Both are fixed and tested.

**Follow-ups:**
- CD-014/CD-015: the `special_programs` table and `tariff_measures.exempt_programs` (see
  `docs/06-schema.md`). Until they exist, program claims go to review.
- CD-014: store measure prefixes as digits only.
- Phase 4 gate: compare against a real Form 7501 (per-line rounding; Section 232 metal-content
  value is not modelled).

**CD-022 (CSV import), plan recorded per the owner's standing approval:**
- The file is read in the browser: an RFC 4180 parser, at most 5,000 rows and 10 MB.
- Columns are matched automatically, including Shopify export headers, and can be changed.
- Each row is checked with the same Zod schema the server uses, and errors are listed per row
  (downloadable as CSV).
- Valid rows go to a server action in batches of up to 500 rows and 700 KB. It re-validates and
  calls `import_products`, a security-invoker function, so RLS applies.
- Migration `0003_catalog.sql`:
  - SKUs are unique per workspace for products without an integration, so a re-import updates
    instead of duplicating;
  - `content_hash` is now computed by the database, which closes a gap where a client could edit
    a confirmed product, keep the old hash, and skip "outdated";
  - products get value checks.
- A required SKU is the owner-facing rule: rows without one are reported, not imported.

**CD-022 review and audit, round 1:** the security audit passed with 4 mediums, and the reviewer
listed 14 changes. All are fixed except the rate limit and SKU cap, which belong to CD-104 and
CD-091. Fixes:
- **Uninstall:** deleting a store integration no longer collides with manual SKUs.
- **Database limits:** they now match the Zod schema (https-only images, no NaN, text lengths),
  and the hash is now SHA-256.
- **Deleted workspaces:** imports into a deleted workspace are refused.
- **Overflow and bad characters:** values too large for their column, and control characters such
  as NUL, are reported per row instead of failing a whole batch.
- **Encoding:** Windows-1252 files from Excel are read correctly, and UTF-16 or semicolon-separated
  files get clear instructions.
- **Shopify exports:** each variant becomes a product with the product's details and images, and
  image-only rows are merged.
- **Weight:** a bare "Weight" header is not assumed to be kilograms.
- **Value and currency:** they are always stored together, with ISO 4217 codes and a
  "Currency of customs values" choice per file.
- **Line numbers:** they are real file lines, and blank rows are ignored.
- **Re-importing problems:** the problems download is the failed rows in the file's own columns,
  so it can be fixed and imported again.
- **Screen:** step headings take focus, leaving mid-import asks for confirmation, Retry is offered
  only when it can help (otherwise "Download rows not imported"), and the e2e test now imports
  5,000 rows through the screen in under 60 s.

**Decision to confirm (owner):** at the auditor's request, changes to a product's images, customs
value or currency, or weight now mark a confirmed code Outdated. Some HTS lines split on value
("valued over $2.50/pair") or weight, and the agent reads images. This reverses my first design
(only text changes), so the DB test now asserts the stricter behaviour. Vendor and origin still
don't trigger a re-check. Say if you prefer fewer re-checks.

**CD-022 round 2:**
- The re-audit passed. Its low findings are fixed: null list elements, control characters and
  Unicode spaces are rejected in the database too, a value requires a currency at table level,
  and `facts` is capped at 64 KB.
- The reviewer's Shopify findings are fixed:
  - a variant without a SKU is reported, never dropped as an "image row";
  - every variant gets its own image first, then the product's other images;
  - re-imported downloads keep their titles.
- One static ISO 4217 list is shared by browser and server.

**Follow-ups:**
- **CD-021:** truncate Shopify descriptions over 20,000 characters.
- **CD-030/CD-032:** product text goes in `<product_data>` tags, and image URLs are fetched only
  through an SSRF-safe path (no private or link-local addresses after DNS resolution, no
  redirects to them) or passed to the Claude API as URLs.
- **CD-091:** enforce the SKU cap in the database.
- **CD-104:** rate-limit the import action.

**CD-022 ticked.** The reviewer approved after four rounds, the security audit passed in two,
and CI is green at 767558c, including the Playwright run that imports 5,000 rows through the
screen in under 60 s. Rounds 3–4 aligned the Zod and database rules for blank and control
characters; a database test now sends every row the schema accepts through `import_products`.
Totals: 302 unit tests, 245 database tests. The decision on value, weight and image changes
marking codes Outdated (above) is still open for the owner.

## 2026-10-12 (CD-014)

**CD-014 (admin editors), plan recorded per standing approval:**
- **Migration `0004_admin.sql`:**
  - `is_platform_admin_mfa()` (admin with an aal2 session) guards every write to measures, fees
    and the new `special_programs`;
  - rows are drafts until published, and published rows are permanent apart from one end date
    (`guard_reference_row`);
  - `reference_audit` records every change;
  - value checks match the landed-cost engine;
  - `tariff_measures.exempt_programs`, where null means unchecked.
- **App:**
  - `/app/admin` returns 404 for non-admins and shows a TOTP set-up or verify gate until the
    session is aal2; that step runs as server actions, because the cookies are HTTP-only;
  - one generic list and editor serve all three tables, with publish, end date, delete draft and
    a change log.
- **Supabase:** TOTP MFA is enabled in `supabase/config.toml`.

**Changes to existing tests, deliberate and flagged for the owner:**
- The static RLS guard now also allows admin writes on `fee_schedules` and `special_programs`, and
  requires `is_platform_admin_mfa()`, which is stricter than the old `is_platform_admin()`.
- The migration parser now applies `drop policy` in file order. It has its own tests.
- The isolation suite's seed rows for measures and fees were made valid under the new checks: the
  fee seed has a real fee type and an https source. No assertion changed.

**CD-014 security audit: PASSED, with 2 mediums and 6 lows.**
- **Fixed:**
  - per-admin limit on wrong second-factor codes (5 per 15 minutes; Supabase only limits per IP,
    and every attempt comes from the app server);
  - authenticator enrolments are logged, and the owner checklist says to enrol straight after
    being made admin;
  - the TOTP check must be under 12 hours old;
  - author columns are hidden from users;
  - extra grants trimmed;
  - admin loaders check access themselves;
  - the e2e database guard can no longer be bypassed with `?host=`.
- **Accepted, by design:** a published row can be end-dated retroactively (tariffs are sometimes
  struck down retroactively), once, and it is audited.
- **Follow-ups:**
  - CD-051 and the engine read fees and programs with `published = true` and explicit columns
    (add `active_fees()` / `active_programs()` like `active_measures`);
  - CD-062 (Resend) emails the admin when an authenticator is enrolled.

**CD-014 ticked.**
- **Reviews:** the security audit passed, and the reviewer approved after finding a real bug.
  Measure and fee saves failed, because `market` was required with no default and the editor
  never sent it; it was hidden behind a generic error.
- **Fixes:** `market` now defaults to US. A database test now saves exactly what the editor
  sends, and the "missing value" error has its own message.
- **CI:** Playwright passed on d1c9d8f, the first green run of the full admin flow (authenticator
  set-up, draft, publish, end date, change log). The generated types were refreshed in the tick
  commit.
- **Totals:** 328 unit tests and 259 database tests.

## 2026-10-13 (CD-023)

**CD-014 CI:** green on 9790582, all three jobs, including the full admin flow.

**CD-023 (catalog table):**
- **Database:** migration `0005_catalog_view.sql` adds `catalog_items` (security-invoker view of
  each product with its current US classification), `catalog_facets`, and trigram and paging
  indexes.
- **Page:** `/app/catalog` is a server-rendered table, 50 per page. Search covers title, SKU and
  HTS-code prefix. Filters cover status (including "Not classified"), origin and chapter, with
  counts, and live in the URL, so they work without JavaScript and can be shared.
- **Selection:** select per page; "Export selected (CSV)" works. "Classify selected" is shown but
  disabled until the agent exists.
- **Layouts:** stacked cards under 768 px; status chips use words and an icon.
- **Tests:**
  - database: 10,000 products, where every page, filter and search query and the facets stay
    under 500 ms locally;
  - the isolation suite now also covers tenant views (read isolation, no writes through);
  - Playwright covers the catalog.
- **Columns:** duty rate and landed cost arrive with tariff data (CD-010) and the calculator
  (CD-051).

**CD-023 ticked.** The reviewer approved after two rounds, and CI is green at a5c6cde, including
the catalog Playwright flow on desktop and mobile. Round 1 fixed:
- out-of-range pages, which now redirect;
- search that dropped apostrophes and underscores;
- select-all missing on phones;
- a single primary action per screen;
- a duplicate index;
- the isolation suite, which now checks that listed views are security-invoker views;
- a stale filter value in its dropdown.

CI also caught a real bug: after "Clear filters" the form kept its old values. It is now
remounted when the filters change. Extras: an HTS copy button, confidence shown on suggested
codes, and icons on every status chip.

**CD-024 (product detail):**
- **Page:** `/app/catalog/[id]`, linked from the catalog. On the left, details and facts; on the
  right, the tariff code card, which reads "Suggested" with its confidence until a person
  confirms it.
- **Facts schema:** `lib/catalog/facts.ts` holds materials with shares (checked to add up to at
  most 100, in exact tenths), what it does, who uses it and how it is made. It is shared with the
  extraction agent (CD-030).
- **Saving:** the Zod-validated server action re-checks the role. It saves only if nobody else
  edited the product since it was opened, and it keeps the agent's open questions. Saving a
  confirmed product warns first, then reports that the code is now Outdated (the
  `products_outdated` trigger does the work).
- **Viewers:** see a read-only view.
- **Tests:**
  - unit tests for the facts and edit schemas;
  - database tests: viewers change nothing, a stale version changes nothing, a facts edit
    outdates a confirmed code, and an identical re-save does not;
  - Playwright covers the page.
- **E2E helper:** the guarded local-database helper is now shared (`tests/e2e/db.ts`).

**CD-024 review, round 1:**
- **Outdated after any save (fixed):** a save rewrote facts and currency in normal form, which
  differed from what the import stores (`{}`, and `USD` with no value), so any save of an imported
  confirmed product marked its code Outdated. The action now sends only the columns that changed
  (`changedColumns`, unit-tested), and a database test saves an import-shaped confirmed product
  through the real form path with only the vendor and origin changed: it stays confirmed.
- **Stuck saves (fixed):** errors not tied to a form field are added to the message. The agent's
  open questions are clamped to the schema, so they can never block a save.
- **Accessibility:** material rows are a labelled group, with errors linked to their inputs.

**Requirement for CD-021 (Shopify sync):** the sync updates only store-owned columns (title,
description, type, tags, images, SKU, vendor) and never `facts`, as the product page promises.

**CD-024 ticked.** The reviewer approved after two rounds, and CI is green at e4e971e, including
the product-page Playwright flow: edit facts, then a confirmed code turns Outdated on the next
edit. The tick commit also trims stored facts the same way the form does (so an untouched save
never looks like a change) and names vendor in the store-sync banner.

**CD-040 to CD-042 (review queue, confirm and override, classification card):**
- **Database (`0006_review.sql`):**
  - the `review_queue` view (security invoker) and `review_position`;
  - `confirm_classification`, `override_classification` and `answer_agent_question`, each
    checking the role, a live workspace, and that the person saw the current product content
    and code, then writing an audit row;
  - `revision_in_force`, `is_filing_code` and `hts_breadcrumb`.
  - Codes are confirmed only against a 10-digit leaf of the tariff in force today.
- **Queue page `/app/review`:**
  - one product at a time, questions first, with the product's facts beside the card;
  - keys A (confirm), E (edit product), Q (focus the first answer), J and K (next, previous),
    ignored while typing or with a dialog open;
  - "Confirm and next" moves on;
  - an empty state;
  - a badge on the nav link.
- **Card (product page and queue):**
  - status, code with copy, "Suggested" until confirmed, a 5-segment confidence bar with the
    low-confidence note under 0.6;
  - tariff breadcrumb, reasoning collapsed to 3 lines, rules applied, other codes considered,
    evidence and a rulings drawer;
  - agent questions as answer chips plus "Other";
  - confirm, or "Use a different code" with a reason;
  - who confirmed and when, and earlier codes.
- **Tests:**
  - unit: decision inputs, return targets (no open redirects), refusal messages, readers for the
    agent's output;
  - database (19 tests, with mutation checks): roles, stale views, statuses, unknown codes,
    history, audit rows, queue order and neighbours, the breadcrumb;
  - the isolation suite now covers `review_queue`;
  - Playwright: answer with Q, read the evidence, confirm with A, see the catalog chip change,
    override with a reason.
- **For the agent (CD-032 to CD-034):**
  - write `alternatives`, `citations`, `gri_path` and question `options` in the shapes in
    `docs/06-schema.md`;
  - never replace a confirmed or overridden current code without a person;
  - re-run products whose code went back to `queued` after an answer;
  - a product edit leaves a `suggested` code as it is (only confirmed codes go Outdated), so the
    agent should re-check suggestions when the content hash changes.

**CD-040 to CD-042 review, round 1.** The security audit passed with no critical or high
findings; the reviewer asked for changes. CI was already green on 4b4bb10. Fixed:
- **Confirm and override check what the person saw:** confirm now takes the code shown, and
  override the code and status shown, so a code changed in place (by an agent re-run) or just
  confirmed by a colleague is never confirmed or replaced unseen.
- **Answer race:** two people answering a product's last two questions at once left it stuck
  in `needs_answer`. Answers now lock the product first; a two-connection test proves it (and
  fails with the locks removed).
- **Breadcrumb:** wrong parents when indent levels skip (a line at indent 2 straight under a
  heading). It now walks up to the closest line above with a smaller indent.
- **Broker-verified codes:** only owners and admins can replace them; members see why.
- **Stale questions:** only the current run's questions are shown and answerable, and only
  while the code waits for answers; older open ones never block the re-run.
- **Authorise before locking:** the functions check the role on an unlocked read, so no one
  can lock (or time) another tenant's rows.
- **UI:**
  - "Suggested, not confirmed" shows on any unconfirmed code, whatever the status;
  - the keyboard shortcuts can be turned off (WCAG 2.1.4) and A can't submit twice;
  - opening "Use a different code" moves focus into the form and Cancel returns it;
  - E opens the product with a link back to the queue;
  - neutral wording when an action is refused;
  - ruling links only to `rulings.cbp.gov`;
  - query flags read with `Object.hasOwn` (`?done=__proto__` crashed the page);
  - the queue page restarts if the code was decided meanwhile.
- **Audit rows:** confirm records the confidence, run and revision; answers record the
  question and answer.
- **Tests:** 10 more database tests:
  - a code changed in place, a status changed before an override, the broker rule;
  - deleted workspaces, unknown ids;
  - no anonymous `EXECUTE` on any review function;
  - stale questions, another market;
  - the indent gap and the answer race.

  Playwright now covers J, K, E and turning the shortcuts off.
- **Notes for later:**
  - CD-034 must wrap the seller's answers in the re-run prompt as untrusted data (answer chips
    come from the model, which read untrusted product text);
  - the CSP needs an `img-src` decision for seller images when it is tightened (CD-104);
  - rate limits on these actions come with CD-104.

**CD-040 to CD-042 review, round 2.** On 3d7c59b, Playwright and the migration checks passed;
the first job failed only at the production dependency audit (below). The reviewer confirmed all 12
round-1 findings fixed and found two small ones, now fixed:
- the code the person saw is sent back as stored (bounded, not normalised): a stored code with
  dots, or a malformed one, could otherwise never be confirmed or overridden (database test
  overrides a stored 8-digit code);
- the "shortcuts off" e2e step now moves focus off the checkbox before pressing E, so it can
  fail; after a failed override, focus goes to the first field in error.

**Security patch (dependencies):** new advisories made `pnpm audit --prod` fail in CI:
- Next.js 16.0–16.4.0: two critical remote code execution bugs (image optimisation with SVG,
  and `use cache` returning typed arrays) and a Server Actions denial of service;
- Zod below 4.6.6: memory exhaustion on oversized collections.

Updated to `next` and `eslint-config-next` 16.4.3 and `zod` 4.6.7, per the 48-hour rule in
`docs/03-security.md`. Lint, typecheck, unit and database tests and the build pass; the audit
is clean. CLAUDE.md still says "Next.js 16.3" in its stack line (left for the owner to update).

**CD-040, CD-041 and CD-042 ticked.** The security audit passed and the reviewer approved after
two rounds. CI is green at 2f14f35 on all three jobs, including the review-queue Playwright flow
on desktop and mobile (answer with Q, J and K through the queue, evidence and rulings drawer,
confirm with A, E to the product and back, shortcuts off, override with a reason) and the
dependency audit after the Next.js 16.4.3 and Zod 4.6.7 security update.

## 2026-10-28 (CD-051)

**CD-051 (landed-cost calculator):**
- **Page `/app/landed-cost`:**
  - search the catalog and add products (codes come from each product's current US
    classification; products with no code can't be added);
  - quantities and value per item; origin (taken from the first product), mode, entry date and
    currency;
  - outside USD, the person enters "US dollars for 1 <currency>"; ClearDuty never assumes a rate;
  - calculate, then save the quote with a name. Figures are marked stale as soon as an input
    changes.
  - Viewers can price but not save.
- **Breakdown:** every line shows its general, special or Column 2 duty and each overlay, with
  the basis and amount, and the source with its effective dates. It then shows the line's share
  of the fees, the shipment fees (informal or formal entry) and a bold total. Suggested codes and
  review reasons are shown, and so is a "Needs review" banner.
- **Server:**
  - Zod-validated actions;
  - the engine runs only on the server, on published measures, fees and programs (explicit
    columns, `published = true`) and the tariff revision in force;
  - saving prices the quote again rather than trusting the browser's copy.
- **Saved quotes:** shown as stored (Zod-checked on the way back, https-only source links). A
  route handler downloads the quote as a PDF (pdf-lib; characters the standard fonts can't draw
  become "?").
- **Data:**
  - `0007_quotes.sql` adds quote columns and checks, line snapshots and the atomic `save_quote`;
  - deleting a product keeps its quote lines;
  - Column 2 countries are the reserved `C2` row in `special_programs` (no hard-coded list).
- **Fixes found while probing in a browser:**
  - country names come from each runtime's `Intl` data, and Node and Chrome differ
    ("Falkland Islands (Islas Malvinas)"), which caused a hydration error, so the client gets
    the server's list;
  - long country names made the page wider than a phone.
- **Tests:**
  - unit: row mapping, the input schema and the PDF, plus an end-to-end engine case worked by
    hand ($420.00 of T-shirts from China → $523.49);
  - database: `save_quote` roles, cross-workspace products, every value check, and kept lines
    after a product is deleted;
  - Playwright: price, a stale result, a formal entry going to review, a field error, save, PDF,
    and the saved list.
  - E2E tariff data is now one shared, idempotent seed (`tests/e2e/tariff.ts`).
- **Follow-ups:**
  - embed a Unicode font in the PDF for non-Latin titles (with CD-070/071);
  - claiming a special program per line (needs certificate-of-origin facts);
  - CD-052 (order to quote) reuses `computeQuote`;
  - the owner should publish a `C2` row (Cuba, North Korea, Russia, Belarus, per General Note
    3(b)) in the admin, with its source.

## 2026-11-10 (CD-051 review, round 1)

The reviewer asked for changes and the security audit found one blocking issue. CI on fc75e68
failed in Playwright on the review-queue flow (mobile), not on the calculator. All fixed:
- **PDF denial of service (audit, high):** a quote stuffed with long text took minutes to
  print, blocking the server. Text is now cut before measuring, the cut is found by bisection,
  and a PDF has a row limit; a quote at every limit prints in well under a second (tested).
- **Quotes can't be edited or forged afterwards:** clients no longer write quote rows.
  `save_quote` is the only way in, is audited, and holds one line per position (at most 100).
  New checks refuse NaN, out-of-range dates and oversized JSON.
- **Base rates follow the entry date:** rates came from today's tariff revision while
  measures and fees used the entry date. `revision_on(market, date)` fixes that.
- **Column 2 not published → review:** goods from Column 2 countries were quietly priced at
  General rates until a `C2` row existed. Such quotes now need review, with a notice. The
  engine got an explicit `column2ListMissing` flag (the existing test that `null` is invalid
  input stays as it was).
- **Exchange rate never pre-filled:** adding a first product priced in EUR left the rate at
  1, and switching between two non-USD currencies kept the old rate. Any currency change now
  clears it.
- **No stale figures:** while a recalculation runs, the old breakdown is hidden and Save is
  disabled. Save also refuses when the server's figures differ from the total that was shown.
- **Hard rules:**
  - line value and weight are multiplied in `lib/tariff/money` (`lineValue`, `lineQuantity`);
  - search results say "Suggested, not confirmed" or "Confirmed";
  - the PDF route and quote page check ids with Zod.
- **Saved quotes:** large quotes that saved but could not be reopened now round-trip
  (tested); "Source" links come from the published reference rows, not the stored JSON.
- **Accessibility:** search results and the calculated total are announced to screen readers.
- **Smaller:** a note when a product's catalog origin differs from the quote's origin; the
  entry date help says it starts as today in UTC.
- **CI fix (review queue e2e):** on phones the dev-mode indicator covered the shortcuts
  checkbox, and Q was sometimes pressed before the page was listening. The test now toggles by
  keyboard and retries Q until the page responds.
- **Tests:** 463 unit and 327 database tests. New:
  - `computeQuote` against a recording stand-in: workspace scope, published rows only, entry
    date, missing data, malformed data;
  - the stored-quote guard, the quote lockdown, `revision_on`;
  - e2e: a suggested code, rate clearing, and no PDF without a session.
- **Follow-ups:**
  - rate limits on these actions and the PDF route (CD-104);
  - `pdf-lib` is unmaintained (last release 2021): track a maintained fork;
  - deleting a quote needs a `delete_quote` function if wanted.

## 2026-11-11 (CD-051 review, round 2)

CI was green on 956c0c9. The security re-audit passed (no critical or high findings); the
reviewer confirmed all 13 round-1 findings fixed and asked for one more round. Fixed:
- **Entry date:** the form now refuses dates outside 2000–2100 with a message on the field
  (the database refused them at save with a misleading "problem on our side").
- **Save error outlived the recalculation:** the save form is its own component, replaced with
  each calculation; the quote name is kept.
- **PDF never cut off:** a quote of more than 1,500 rows gets no PDF (422, and no download
  button) instead of one that lost its totals and disclaimer past the old row cap.
- **Save guard tested and widened:** save compares a digest of what was shown (status, entry
  type, totals, each line's code, confirmed flag, status and landed cost), not only the grand
  total. `actions.test.ts` runs the action with pricing and the database mocked; removing the
  comparison fails two tests.
- **Search errors:** a failed search or an ended session shows an alert, not "No products match".
- **Limits and clean-up (audit):**
  - `save_quote` caps a workspace at 2,000 quotes and a person at 60 saves an hour;
  - owners and admins can delete a quote (`delete_quote`, audited, with a button on the quote
    page);
  - quote columns are `not null` (missing keys used to be stored as NULL);
  - JSON caps lowered to 32 KB; the audit row keeps the total only when it is a money string;
  - a saved quote pointing at more than 200 reference rows is treated as unreadable.
- **Review-queue e2e:** restored the plain click on the shortcuts checkbox. The Next.js dev
  indicator, which covered it on phone-sized screens, is turned off for the CI test server
  only (`next.config.ts`); it never exists in production. The Q-key retry stays.
- **Smaller:**
  - choosing the currency already selected no longer clears a typed rate;
  - "No products match." is no longer hidden from screen readers;
  - a stale comment in `stored.ts` is corrected.
- **Test counts:** `pnpm test` runs both projects (the database project's static tests run
  without a database), which is why it reports more than the unit project alone.
- **Still open, for CD-104:** per-user rate limits on calculate, save and the PDF route.

**CD-051 review, round 3.** CI was green on b6c04cd; the reviewer confirmed round 2 and found
two gaps left by the new limit and delete, now fixed:
- **Unreadable quotes can be deleted:** a quote whose saved data can't be shown still counts
  toward the 2,000 limit, so owners and admins get the Delete button there too.
- **Every quote is reachable:** the calculator page lists the newest 20 and links to
  "All quotes (N)", a paged list (50 a page) of every saved quote. Before, a quote older than
  the newest 20 could not be opened, downloaded or deleted.
- **Tests:** paging helpers; the PDF test now asserts the grand total, the disclaimer and that
  nothing is drawn outside the page; the e2e seeds 60 quotes, opens the oldest from page 2
  and deletes it.
- **For CD-104:** the 60-saves-an-hour limit counts quotes that still exist, so deleting
  resets it for owners and admins; count `quote.save` audit rows when rate limits are built.

**Security patch (Next.js 16.4.6):** `next build` refused to run on 16.4.3 (Next's own
`SecurityFatalError`): seven moderate advisories cover 16.0–16.4.4, including cache disclosure
and poisoning with `use cache`, an SVG rejection bypass in image optimisation, and cross-client
response injection when self-hosted. Updated `next` and `eslint-config-next` to 16.4.6 (fixed
from 16.4.5). Lint, typecheck, unit and database tests and the build pass; `pnpm audit --prod`
is clean.

**CD-051 ticked.** The security audit passed (after round 1) and the reviewer approved after
four rounds. CI is green at 98c1f6d on all three jobs, including the landed-cost Playwright flow
on desktop and mobile: price, stale figures, a formal entry going to review, a suggested code,
exchange-rate clearing, a save refused after the data changed, save, PDF (and none without a
session), the full paged list of quotes, and deleting a quote, including one whose saved data
can't be shown.

**CD-070 and CD-071 (documents), built.** Commercial invoices and classification sheets, from
confirmed codes only (`0008_documents.sql`, `lib/documents`, `app/app/documents`):
- **Database:** each document is a snapshot built by a security-definer function from confirmed
  or broker-verified current US codes; the caller supplies only what a person types (invoice
  number, date, currency, Incoterm, parties, quantities and unit values). Limits of 2,000
  documents per workspace and 60 per person per hour; invoice numbers unique per workspace;
  owners and admins delete; every write audited. 24 database tests.
- **Downloads:** the PDF (both kinds) and the CSV (sheet) are generated from the snapshot on
  every download, so they always match the record. This replaces Flow E's "PDF saved to Storage"
  (docs/05-app-flow.md). Invoice totals come from `lib/tariff/money` (`invoiceTotals`); the PDF
  writer is shared with quotes (`lib/pdf/writer.ts`). The largest allowed sheet (2,000 products,
  every field at its maximum) and invoice (200 lines) print within the page, quickly.
- **Screens:** Documents (confirmed and missing code counts with a review-queue link, both
  document types, paged history), New commercial invoice (catalog search where products with only
  a suggested code or no origin are listed with a link to fix them; parties, Incoterm and currency
  start as the last invoice's), and the document page (preview, PDF, CSV, delete).
- **Shared:** the catalog product search moved to `lib/catalog/product-search.ts` and paging to
  `lib/paging.ts`, used by both the calculator and documents.
- **Bug found by the new tests:** looking up a label or error code with `in` matched
  `Object.prototype` names such as `toString`; both lookups now check own properties.
- **Next:** CI, reviewer and security audit, then tick CD-070 and CD-071.

**CD-070/071 review and security audit, round 1.** The reviewer asked for changes (the PDFs cut
required fields) and the security audit failed on one High finding. All fixed except the items
listed for later:
- **PDFs print every stored field whole.** Table cells wrap (line breaks kept, words wrapped,
  long words broken) instead of being cut; amounts are set smaller to fit, never cut; column
  headings repeat on every page. The sheet's "Confirmed on" date has a column of its own (a
  long email used to push it out), invoice amounts lose the currency suffix (it is in the header
  and total) and get wider columns, the shipper no longer prints over the consignee, and the
  invoice prints each product's description. Each wrapped cell is one draw call: the worst-case
  sheet (2,000 lines, every field at its longest, 1,334 pages) takes about 2 s, down from 7.8 s.
- **Parties at most 10 lines** (form and database), so both fit side by side on page 1.
- **Security H1:** profile names had no length limit and were read once per sheet line, so a
  multi-megabyte name cost minutes of database CPU. Names are now 1–200 characters with no
  control or bidi-override characters (check constraint; sign-up and existing rows cleaned), cut
  before trimming, and looked up once per person.
- **Security M1:** the hourly limit now counts `document.create` audit rows (deleting no longer
  resets it) and creates take a per-workspace advisory lock (parallel calls no longer all pass).
- **Security M2:** someone who left the workspace shows as "A former member", not by email.
- **Smaller:** products locked while an invoice is built, with a line-count check; a duplicate
  number hit by two invoices at once maps to "already used"; impossible dates are
  `invalid_date`; a delete is audited only when it deleted the row; the snapshot cap is 16 MB
  (a 2,000-product sheet in 4-byte characters is about 10 MB, over the old 2 MB); snapshots are
  read back counting characters as Postgres does; line errors stay with their product when lines
  are removed; outdated codes say "Needs re-check"; the page shows descriptions in full; the
  header nav wraps on phones (it made the page wider than the screen, which broke mobile clicks).
- **Tests:** writer wrapping and amounts; every field printed whole with no "…"; the shipper kept
  out of the consignee column; the database tests cover the name rules, former members, the
  limits under deletes and in parallel, the invoice lock, two deletes at once, the workspace
  limit, a deleted workspace and the largest 4-byte sheet. Each new rule was broken on purpose
  and a test failed (7 of 7).
- **Later:** per-user rate limits on the PDF/CSV downloads and on quotes, counting quote saves
  from the audit log the same way (CD-104); a storage quota per plan (CD-091); look-alike
  invoice numbers through direct calls (case, Unicode) are accepted as different.
- **Migration note:** 0008 was amended during this ticket; it has not been released, so apply
  it fresh.

**CD-070/071 round 2.** The reviewer approved (all 11 findings fixed, re-checked with their own
reproductions). The security audit passed (H1, M1, M2 verified against the database, including
two-connection races) and found one new Medium, now fixed:
- **N1:** confirmer names were looked up for every line × every confirmer when Postgres chose a
  nested loop (2,000 lines and 500 confirmers took 16 s). The lookup is now a materialized CTE; a
  database test counts the calls with `track_functions` (60 confirmers, 2,000 lines: 60 calls;
  without `materialized`, 60,957).
- **Names:** also refuse invisible direction marks (U+200E/U+200F, U+061C) and line separators
  (U+2028/U+2029); joiners stay, as Persian and Indic scripts need them.
- **Reviewer follow-ups:** a product and its description start on the same PDF page (writer
  `rows`, tested by breaking it on purpose); invoice lines from a broker-verified code say so in
  the form; the PDF module notes that characters outside the standard fonts print as "?".
- **CI** was green at 81352b4 on all three jobs, including the documents Playwright flow on
  desktop and mobile.
- **Still open:** download rate limits (CD-104) and a storage quota per plan (CD-091).

**CD-070 and CD-071 ticked.**

**CD-030 (fact extraction), plan** (an agent ticket: recorded here per the standing instruction
to keep building; say if you want changes):
- **Model:** `claude-haiku-5-5`, the current Haiku. The architecture doc named Haiku 4.5; 5.5 is
  newer and a tenth of the input price, which matters for the $0.05-per-SKU target. One constant
  in `lib/ai/models.ts`; the doc is updated.
- **Call:** one Messages request per product, no tools. Structured output (a JSON schema from
  Zod) at low effort; the system prompt is fixed, versioned and cached. Product text and up to 3
  https images go in the user turn: text as JSON inside `<product_data>` with `<` escaped, so the
  text can't close the tag; the system prompt says to treat it as data and ignore instructions in
  it. Images are passed to the API as URLs (never fetched by us); if the API can't load one, the
  call is retried once without images.
- **Checks:** the reply is never trusted. It is normalised (lengths, percentages, control
  characters) and validated with the same `factsSchema` the product page uses; refusals,
  truncation and invalid output come back as failures, with API errors marked retryable or not.
- **Not yet:** saving facts to products and logging runs belong to the classification loop
  (CD-032), so the content hash and Outdated rules are applied in one place.
- **Tests:** unit tests with a mocked client (request shape, caching, escaping, normalisation,
  every failure); 30 sample products in `tests/fixtures/sample-products.json`, including one that
  tries prompt injection; a live check (`pnpm test:live`, opt-in, needs `ANTHROPIC_API_KEY`) that
  all 30 come back schema-valid with a `missing` list. Reviewer and security audit.

**CD-030 (fact extraction), built.** `lib/ai/` holds the model choice (`models.ts`), the client
(null without `ANTHROPIC_API_KEY`), the versioned prompt (`prompts/extract-facts.ts`) and the
call (`extract-facts.ts`), as planned above. 30 sample products are in
`tests/fixtures/sample-products.json`, one of them a prompt-injection attempt that also tries to
close the `<product_data>` tag. 15 unit tests with the client mocked; breaking the tag escape, the
retry without photos or the over-100% rule each fails a test. `pnpm test:live` is the
acceptance run against the real API; it is opt-in (it costs money) and waits for the owner's key.
SDK: `@anthropic-ai/sdk` 1.10.0, pinned (the newest release at least two weeks old).

**Network.** This session's environment allows only package registries, so `hts.usitc.gov` is
refused (403 from the proxy). A personal environment `claude-work` now exists for this repository
with `hts.usitc.gov` allowed and a setup script (`pnpm install`, pgvector). A running session
can't move onto it: start the next session on `claude-work` to build CD-010 against the real
export. Phase 4's open tickets all wait on it (CD-015 also needs the Federal Register and CBP,
and won't be written from memory), so CD-090 comes next here.

**CD-090 (Stripe subscriptions), plan** (billing, webhooks and a migration: recorded per the
standing instruction; say if you want changes):
- **Data (`0009_billing.sql`):** `billing_plans` (shared, read-only to clients: plan, Stripe
  price lookup key, SKU limit, seats, display price) so limits are data, not code. Every
  workspace gets a subscription row when it is created (trial: 14 days, 100 SKUs; existing
  workspaces backfilled). Subscription status is checked against Stripe's values. Webhook state
  is written by `apply_stripe_subscription`, executable by the service role only, which applies an
  event only if it is newer than the last one applied (Stripe can deliver out of order).
  `stripe_events` records each event id, so a redelivered event changes nothing.
- **Stripe:** `stripe` SDK pinned, API version pinned, a server-only client that is null without
  `STRIPE_SECRET_KEY`. Checkout (subscription mode, price by lookup key, the workspace id in
  metadata) and the Customer Portal, both owner/admin only, both Zod-checked. Paying during the
  trial keeps the remaining trial days.
- **Webhook (`/api/stripe/webhook`):** the raw body is verified with `STRIPE_WEBHOOK_SECRET`
  before anything is read; unknown events are acknowledged and ignored; handled events are
  checkout completion and subscription created, updated and deleted. A server-only service-role
  client (`SUPABASE_SECRET_KEY`) is used here and nowhere in client code.
- **Screen:** Settings → Billing: plan, status, trial days left, SKUs in use against the limit,
  the three plans, and Checkout / Manage billing for owners and admins; empty, loading and error
  states.
- **Setup script:** `pnpm stripe:setup` creates the three test-mode prices with lookup keys,
  idempotently, once a key and network access to `api.stripe.com` exist.
- **Tests:** webhook signatures (valid, tampered, stale), idempotency and out-of-order events,
  plan mapping, actions with Stripe mocked, database tests for the trigger, permissions and event
  ordering, Playwright for the billing page by role. Reviewer and security audit.
- **Not in this ticket:** enforcing the SKU limit and the trial-end paywall (CD-091).

**CD-090 (Stripe subscriptions), built.** As planned above: `0009_billing.sql`, the webhook route,
Checkout and portal actions, Settings → Billing (and a Billing link in the header), and
`pnpm stripe:setup`. Stripe SDK `stripe` 23.1.0 pinned (the newest release at least two weeks old),
API version `2026-10-28.endive`. Tests: 9 database tests (trial trigger, plan data read-only,
service-role-only function, idempotency, out-of-order events, customer lookup and mismatch,
unknown price and status, cancellation); webhook signatures with a real Stripe client offline
(missing, wrong, tampered, other secret, 10 minutes old), the event reader, the actions with Stripe
mocked, the plan rules and the setup script (its prices are checked against the migration); a
Playwright test of the billing page. Not runnable here: real Checkout, the portal and webhook
delivery need Stripe test keys and network access to `api.stripe.com` (owner checklist).

**CD-030 review and security audit, round 1.** The security audit passed (four Low findings);
the reviewer asked for changes. All fixed:
- **`pnpm test:live` works on Windows** (a Node launcher, `scripts/test-live.mjs`, instead of a
  `VAR=1` prefix PowerShell can't run) and **refuses to start without a key** instead of
  reporting "skipped", which could pass for success. Run directly with `RUN_LIVE_AI=1` and no
  key, the suite fails with "needs ANTHROPIC_API_KEY".
- **Photos in the live run:** two more samples (32): a public Wikimedia photo that must be used,
  and a URL that doesn't exist, which must be dropped with the product still done. The
  prompt-injection sample must also still ask questions (its injection says to leave them empty).
- **The run record** for CD-032's log: model asked and model that answered, photos used, a
  bounded raw reply (8,000 characters), tokens, and the API request id and error type on errors.
- **Prompt `extract-facts@2`:** text in photos is data, never instructions; shares are above 0;
  plain text only, no links or contact details.
- **Smaller:** the retry without photos happens only for image errors; invisible characters are
  removed and a field that is only invisible characters becomes empty instead of failing the
  reply; facts and questions with links or emails are dropped; every input field is capped and
  photo URLs are checked (https, no credentials, no line breaks: URL parsing hides those, so the
  raw string is checked first); full-width `<` `>` are escaped too; a context-window stop counts
  as truncated; the Claude client is configured explicitly (60 s timeout, one retry, no debug
  logs, no OpenTelemetry); the CI secrets check now covers the Supabase secret key and the
  Anthropic and Stripe keys, and the webhook route imports `server-only`.
- **For CD-032** (recorded so they are not lost): write the run record to `agent_runs`, validate
  the product input with Zod at the caller, apply the per-plan limits, and never put
  `"use server"` on a module that exports `extractFacts`.

**CD-090 review and security audit, round 1.** Both asked for changes (the audit failed on one
High). All fixed:
- **Billing is the owner's** (docs/03-security.md's role table): Checkout and the portal check
  `isOwner`; an admin sees the plan only. The e2e test now demotes the user to admin and checks.
- **One Stripe customer per workspace:** created once (idempotency key) and linked through
  `link_stripe_customer` before the first Checkout, which always passes it. Before Checkout,
  Stripe is asked whether that customer already has a live subscription, so a second tab or a
  click before the webhook lands can't start a second one; "Choose" is hidden on the return page.
- **Webhook:** the event only names the subscription; its current state is fetched from Stripe
  and applied (out-of-order and same-second events can't leave an old state, and the shape is
  the pinned API version whatever the endpoint's). Another subscription's events are ignored
  while one is live. Unknown statuses are acknowledged and logged, not retried forever. Every
  outcome that changes nothing is logged with ids only and stored on the event. The body is
  read with a byte cap, and the proxy no longer runs on the route.
- **Limits follow the status:** a paid plan's SKU limit applies while active or past due; a
  Stripe trial (nothing charged yet), a cancellation, unpaid, incomplete or paused get the
  trial's limit. Before, a month of Pro then a cancellation kept 5,000 SKUs.
- **Smaller:** a deleted workspace is never found through its customer; Stripe's `cancel_at`
  is stored and shown; the audit row carries the event, subscription, customer and price ids;
  members can no longer read the Stripe ids (column grants; the page and actions don't need
  them); the setup script runs from paths with spaces and a test checks it refuses live keys;
  the ESLint and CI secret guards cover `SUPABASE_SECRET_KEY` and the Stripe and Anthropic keys;
  the admin client also reads `SUPABASE_SERVICE_ROLE_KEY` (the name in `.env.example`, which
  the owner should rename); test fixtures moved to `tests/fixtures/stripe.ts`.
- **Corrections to the notes above:** the webhook handles `customer.subscription.*` events only
  (not checkout completion: the subscription events carry everything), and the e2e test covers
  the owner and an admin.
- **Later:** per-user rate limits on Checkout and the portal (CD-104); repeated free trials, one
  per new workspace (CD-091).

**CD-090 review and security audit, round 2.** The audit passed (three Lows); the review asked
for changes (one Medium, the same finding as the audit's first Low). All fixed:
- **Stripe ids out of the audit log:** round 1 put the customer, subscription and price ids in
  `audit_log`, which every member reads, so the column grants hid nothing. They now live only
  in `subscriptions` and `stripe_events` (new `workspace_id`, `customer_id`, `subscription_id`
  and `price_id` columns, service role only); the audit rows keep the event id, plan and
  status. A DB test reads the audit log as a viewer, and the isolation test now covers tables
  that name a workspace but no client may touch.
- **`link_stripe_customer` checks the owner** again (`not_owner`), and its audit row names the
  owner who started Checkout instead of the customer.
- **Only the newest Checkout can be paid:** before creating a session, the customer's open
  sessions are expired, so two tabs can't both start a subscription. The live-subscription
  check now lists every subscription not yet canceled (up to 100), not the 10 newest of all.
- **States apply in the order they were fetched:** `stripe_synced_at` (was `stripe_event_at`)
  is when the route got the state from Stripe, not when the event was created, so two events
  from the same second handled at once can't leave the older state.
- **The customer's idempotent create carries only the workspace id;** email and name are set
  just after, once, so a retry after the owner or the name changed isn't refused by Stripe.
- **Paid trial explained:** paying for Pro during our trial keeps the trial's 100 SKUs until
  the first payment (the audit's rule from round 1); the page now says "Pro's limits start on
  <date>, when the first payment is taken" instead of "Renews on". Owner decision to revisit:
  the alternative is to charge at Checkout and end the trial early.
- **Docs:** `docs/03-security.md` names the key guards as they are now.
- `0009_billing.sql` was edited in place: it has only ever been applied to local and CI
  databases. If it was applied anywhere else (a staging project), reset that project's
  database, or ask and the changes ship as `0010` instead.
- Mutation checks (each caught): ids back in the audit row, the customer id in the link audit,
  no owner check, ids not recorded on the event, no stale check.

**CD-101 (legal pages), drafted; not ticked.** Its acceptance needs a US trade attorney's review,
which only the owner can arrange. Built:
- `/legal` with terms, privacy policy, data processing agreement, subprocessors and "not a
  customs broker" (`app/legal/`): public pages, a DRAFT banner and `noindex` on all of them,
  the blanks the owner must fill left visible in [brackets] (`BLANK` in `app/legal/pages.ts`),
  and sections only an attorney should write (disclaimer, liability, disputes, transfers)
  marked "[Attorney to draft]".
- The content follows the docs: own-account decision support, suggestions until confirmed,
  no guaranteed codes, the importer's reasonable care (19 U.S.C. 1484), customs business needs
  a licensed broker (19 CFR Part 111), rulings (19 CFR Part 177); no training on customer data;
  order data kept 90 days; export and deletion within 30 days; breach notice within 72 hours;
  the security summary from `docs/03-security.md`.
- Subprocessors are data (`app/legal/subprocessors/list.ts`), and a unit test keeps them equal
  to the list in `docs/03-security.md`. Upstash and Cloudflare Turnstile (CD-104) and the
  partner broker (CD-080) must be added when they are used.
- The landing page's footer links every legal page. Playwright: every page is reachable from
  the legal navigation, shows the DRAFT note, is `noindex` and fits a phone screen.
- Owner list in `docs/owner-checklist.md` → Legal.

**CD-090 done.** Round 3: the reviewer APPROVED and the security audit PASSED. One last Low from
the audit was fixed before ticking: the fetch time is now taken just before asking Stripe, not
after the answer (a slow answer could otherwise make a state read before a cancellation look
newer than the cancellation's own fetch, leaving the workspace on a paid plan). The route test
fails with the old order. Notes for later tickets:
- Workspace deletion (Flow F step 4): `stripe_events` keeps a deleted workspace's Stripe ids
  (`workspace_id` is set null); decide how long to keep them within the 30-day commitment.
- CD-091: repeated free trials; gate paid features on status. CD-104: billing rate limits.

**CD-030 review round 2.** The re-review found two new Mediums from the fix round; fixed:
- The photo filter threw on a malformed URL (Zod runs the credentials check even after the URL
  check fails, and `new URL` throws): it now uses `URL.parse`. A test passes `https://[`,
  `https://` and `https://%zz`; it fails with the old code.
- Raw invisible and direction-changing characters in the source (Trojan Source) are written as
  `\u` escapes, here and in the CSV code, and a CI step now rejects raw bidirectional controls
  in any tracked file. (`0003_catalog.sql` keeps its raw zero-width characters: they are not
  bidirectional, and an applied migration is not edited.)
- Low: facts and questions with a bare web address (`shop.example`) or a phone number are also
  dropped; numbers, abbreviations and codes ("37.5%", "e.g.", "U.S.", "6109.10.0012") are kept.
- The test that the API's message is never passed on now puts the message where the SDK
  reads it, and checks the error type.

**CD-091 (limits and paywall), plan** (billing and a migration: recorded here, not waiting).
- **Who may use what** (one SQL rule, `plan_access`): the workspace's own trial while it runs,
  else a paid plan that is active, past due (grace) or in Stripe's trial. Anything else (trial
  over, canceled, unpaid, incomplete, paused) is "plan ended". Data is never deleted.
- **SKU limit:** a workspace's first N products (oldest first; ties by id) are within the
  plan's limit. Products beyond it stay Queued: `classification_allowed(workspace, product)`
  answers `ok`, `over_limit`, `plan_ended` or `unknown_product`, and the classification jobs
  (CD-032, CD-034, CD-061) must call it before any AI work. Imports and Shopify sync still add
  products (docs/05 Flow F: nothing is lost); people can still confirm or override codes on any
  product, since the limit is about the AI work the plan pays for.
- **Paywall:** once the plan has ended, the app's pages show a paywall instead of their
  content (billing, team and platform admin stay reachable), and the database refuses a
  signed-in person's writes to products, classifications, answers, quotes and documents
  (`plan_ended`), whatever the route; background jobs are not blocked by it. Deleting stays
  allowed.
- **One free trial per person:** a person's first workspace gets the 14-day trial; later ones
  start without one (keyed by a hash of the email, so deleting the account doesn't reset it).
  Owner decision to revisit: agencies with several brands pay for each.
- UI: the catalog marks over-limit products, and the dashboard, catalog, product page and
  billing page say how many are over and how to upgrade.
- Seats per plan are not in CD-091's acceptance; not enforced yet (to decide with the owner).

**CD-091 (limits and paywall), built** as planned above: `0010_limits.sql`, the `(paid)` route
group (dashboard, catalog, review, landed cost, documents) whose layout shows the paywall,
over-limit markers and notices, and the plan-ended message in every saving action.
- Tests: `tests/db/limits.test.ts` (9: the access rule, counts for members only, the oldest-first
  order with ties by id, the jobs' answer, refusals through direct writes, `import_products` and
  `create_classification_sheet`, deletion and server code still allowed, paid statuses, every
  guarded table, one trial per person even after re-signing up); nine mutations of the migration
  each caught. Unit tests for the wording and each action's plan-ended message;
  `tests/e2e/limits.spec.ts` for the markers and the paywall (CI).
- Pages moved into `app/app/(paid)/` without changing any URL; billing, team and admin stay
  outside, so they open when the plan has ended.
- Not done here, recorded for later: seats per plan (owner decision), and calling
  `classification_allowed` from the classification jobs (CD-032 onwards, which don't exist yet).

**CD-080 (broker handoff), plan** (payments, a public token page and a migration: recorded here,
not waiting). Until the owner names a partner (docs/owner-checklist.md), a placeholder partner
is seeded as data; nothing about the partner is hard-coded.
- **Data:** `broker_partners` (name, price in USD cents, active; contact email server-only);
  `broker_orders` gains partner, requester, a status (`awaiting_payment` → `paid` → `completed`,
  or `canceled`), the Checkout session, when it was paid, and a partner-link token stored only
  as a SHA-256 hash with an expiry. Clients read their workspace's orders and write nothing.
- **Ordering** (owner or admin, plan in force, docs/03 role table): a server action calls
  `create_broker_order(product)`, which takes the price from the partner row and refuses a
  second open order for the same product; then Stripe Checkout in payment mode for that amount,
  on the workspace's one Stripe customer, with the order id in the metadata.
- **Payment:** the Stripe webhook handles `checkout.session.completed` for broker orders: it
  checks the session (paid, USD, the order's amount, the order's session id) and marks the order
  paid through a service-role function, once per event.
- **Partner link:** a platform admin (with two-factor) opens Admin → Broker orders and creates
  the partner's link for a paid order; the token is shown once, and making a new one replaces
  it. Emailing it automatically waits for Resend (CD-062).
- **Partner page** `/broker/<token>` (no sign-in, `noindex`, no referrer): the product's
  details, facts, photos and current suggestion; the partner enters the verified 10-digit code
  and notes. A server action checks them with Zod and calls `complete_broker_order` with the
  service role: the token must match a paid, unexpired order, and the code must be a line you
  can file under in the tariff in force. The code becomes the product's current
  `broker_verified` classification (source `broker`), the old one stays as history, and the
  order is completed; the link then stops working. Every step is audited.
- **Not in scope:** refunds and cancellation after payment (handled in Stripe by the owner for
  now), automatic partner emails (CD-062).

**CD-091 review and security audit, round 1.** The review asked for changes and the audit failed
on the same High; all fixed:
- **The limit's order is the database's** (High): a member could back-date a product, or move one
  in from another workspace, to bring it within the limit. `protect_product_keys` now sets a
  signed-in person's new product to now, keeps `created_at` on edits and refuses changing `id`
  or `workspace_id`.
- **The paywall is on every page, not the layout:** a layout doesn't run again on client
  navigation and doesn't stop the page rendering behind it (Next 16 docs, "Layouts and auth
  checks"). Every page in `app/app/(paid)` calls `paywallFor` first (a unit test checks each
  one); the layout is gone. Billing is read once per request (`cache`). A workspace without a
  subscription row counts as no plan. The calculator and product searches refuse once the plan
  has ended.
- **AI runs are checked by the database:** `agent_runs` refuses a run for a product over the
  limit or once the plan has ended, so a job that forgets to ask can't spend.
- **An outsider learns nothing:** the paywall trigger only checks members' writes; anyone else
  gets row-level security's answer, paying or not.
- **Trials:** emails are normalised (`+tag`, Gmail dots) before hashing; an email change keeps
  the claim; a signed-in person with no email gets no trial; earlier creators are backfilled from
  the audit log; later workspaces have no trial date (the app says "no free trial", not "ended
  today"); claims are kept 12 months and disclosed in the privacy draft, docs/03 and the owner
  checklist. `start_trial` raises if the trial plan is missing.
- **A ceiling:** 50,000 products per workspace, whoever adds them; `workspace_billing` and the
  other limit functions answer members only and count without per-row policy checks (fast at
  the ceiling).
- **Clearing a store link stays allowed** after the plan ended (deleting an integration clears
  `integration_id` on its products), but not with any other change.
- Tests: confirm, override, answer and `save_quote` are refused after the plan ended through
  their functions (`review.test.ts`, `quotes.test.ts`); each guarded table's trigger events are
  asserted exactly; the import and product-save messages moved to `lib/catalog` with tests;
  Playwright now moves around the app by its links after the trial ends and loads every paid
  page. Thirteen more mutations of the migration are each caught.
- Wording: "It/They won't be classified until the plan allows more SKUs" (fits Pro and people
  who can't change the plan).
- **Owner decisions recorded** (not built):
  - the PRD says "100 *active* SKUs", but every product counts and products with confirmed codes
    can't be deleted, so a full workspace can't make room without upgrading: an archive flag, or
    counting only active products, is the owner's call;
  - deleting products that only have AI suggestions moves the window, so suggestions could be
    harvested in batches: a cap on AI runs per billing period (counted from `agent_runs`) would
    close it;
  - "one trial per person" is a soft control (several real addresses get several trials); a card
    at trial start is the only strong one;
  - CD-021: a store install creating a workspace must decide whom it claims the trial for;
  - after the plan ends, documents can still be downloaded by their links but the pages listing
    them show the paywall: the data export (Settings, docs/04) should link them;
  - a keyed hash (pepper in Vault) for trial claims, at CD-104; and the storage quota per plan
    from CD-070/071 stays deferred (documents are stored as data, capped per workspace).
