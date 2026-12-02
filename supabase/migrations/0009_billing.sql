-- CD-090: Stripe subscriptions.
--
-- Plans and their limits are data (billing_plans). Every workspace has one subscriptions row from
-- the moment it is created (a 14-day trial). Stripe is the source of truth for paid
-- subscriptions: the webhook, after verifying the event and fetching the subscription's current
-- state from Stripe, calls apply_stripe_subscription with the service role; Checkout links the
-- workspace's Stripe customer through link_stripe_customer, also service role only. Nothing else
-- writes billing state. Members read their own workspace's row, without the Stripe ids.

-- ============ 1. Plans ============
create table billing_plans (
  plan text primary key check (plan in ('trial', 'starter', 'growth', 'pro')),
  name text not null check (char_length(name) between 1 and 40),
  -- The Stripe price's lookup key (null for the trial, which Stripe never sees).
  lookup_key text unique check (lookup_key is null or lookup_key ~ '^[a-z0-9_]{1,80}$'),
  sku_limit integer not null check (sku_limit > 0),
  seats integer not null check (seats > 0),
  -- Shown on the page only; Stripe's price is what is charged.
  price_usd_cents integer not null check (price_usd_cents >= 0),
  trial_days integer check (trial_days is null or trial_days between 1 and 90),
  sort integer not null,
  check ((plan = 'trial') = (lookup_key is null)),
  check ((plan = 'trial') = (trial_days is not null))
);
alter table billing_plans enable row level security;
create policy billing_plans_read on billing_plans for select using (true);
revoke insert, update, delete, truncate on billing_plans from anon, authenticated;

-- docs/01-prd.md "Pricing". Starter's seats are not stated there: one.
insert into billing_plans (plan, name, lookup_key, sku_limit, seats, price_usd_cents, trial_days, sort)
values
  ('trial', 'Free trial', null, 100, 1, 0, 14, 0),
  ('starter', 'Starter', 'clearduty_starter_monthly', 100, 1, 4900, null, 1),
  ('growth', 'Growth', 'clearduty_growth_monthly', 1000, 3, 19900, null, 2),
  ('pro', 'Pro', 'clearduty_pro_monthly', 5000, 10, 49900, null, 3);

-- ============ 2. Subscriptions ============
alter table subscriptions
  add column stripe_price_id text,
  add column cancel_at_period_end boolean not null default false,
  -- A cancellation scheduled for a date (Stripe's cancel_at), with or without the period end.
  add column cancel_at timestamptz,
  -- When the state last applied was fetched from Stripe: an older fetch never overwrites a newer
  -- one, however the events that caused them were ordered or delivered.
  add column stripe_synced_at timestamptz,
  add column updated_at timestamptz not null default now();

update subscriptions set plan = 'trial' where plan is null;
update subscriptions set sku_limit = 100 where sku_limit is null;
update subscriptions set status = 'trialing' where status is null;
alter table subscriptions
  alter column plan set not null,
  alter column sku_limit set not null,
  alter column status set not null,
  alter column status set default 'trialing';
alter table subscriptions add constraint subscriptions_status check (status in (
  'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired',
  'paused'
));
alter table subscriptions add constraint subscriptions_plan
  foreign key (plan) references billing_plans (plan);

-- Members see their plan, status, limits and dates; the Stripe ids stay server-side.
revoke select on subscriptions from anon, authenticated;
grant select (workspace_id, plan, sku_limit, status, trial_ends_at, current_period_end,
  cancel_at_period_end, cancel_at, updated_at) on subscriptions to authenticated;

-- Every workspace starts on the trial.
create or replace function start_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.subscriptions (workspace_id, plan, sku_limit, status, trial_ends_at)
  select new.id, 'trial', b.sku_limit, 'trialing', now() + make_interval(days => b.trial_days)
  from public.billing_plans b where b.plan = 'trial'
  on conflict (workspace_id) do nothing;
  return new;
end $$;
revoke execute on function start_trial() from public, anon, authenticated;
create trigger workspaces_start_trial after insert on workspaces
  for each row execute function start_trial();

-- Workspaces created before this migration: a trial from their creation date.
insert into subscriptions (workspace_id, plan, sku_limit, status, trial_ends_at)
select w.id, 'trial', b.sku_limit, 'trialing', w.created_at + make_interval(days => b.trial_days)
from workspaces w cross join billing_plans b
where b.plan = 'trial'
on conflict (workspace_id) do nothing;
update subscriptions s set trial_ends_at = w.created_at + make_interval(days => b.trial_days)
from workspaces w, billing_plans b
where w.id = s.workspace_id and b.plan = 'trial' and s.plan = 'trial'
  and s.trial_ends_at is null;

-- ============ 3. Stripe events ============
-- Each event id once: a redelivered event changes nothing. Only the service role touches it.
-- The outcome and the Stripe ids are kept here (not in audit_log, which members read), so an
-- event that changed nothing can be found and looked into.
create table stripe_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9_]{1,250}$'),
  type text not null check (char_length(type) between 1 and 100),
  outcome text,
  workspace_id uuid references workspaces on delete set null,
  customer_id text check (char_length(customer_id) <= 255),
  subscription_id text check (char_length(subscription_id) <= 255),
  price_id text check (char_length(price_id) <= 255),
  received_at timestamptz not null default now()
);
alter table stripe_events enable row level security;
revoke all on stripe_events from anon, authenticated;

-- ============ 4. Linking the workspace's Stripe customer ============
-- Called by Checkout (server code, service role) after it creates the workspace's customer, so a
-- workspace has one Stripe customer from its first Checkout on. p_actor is the owner who started
-- Checkout, checked again here. Returns linked, already_linked (this customer was linked before),
-- mismatch (another one is linked), not_owner or unknown_workspace. The audit row names who, not
-- the customer id (members read audit_log; the id stays in subscriptions).
create or replace function link_stripe_customer(p_workspace uuid, p_customer text, p_actor uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions;
begin
  if p_customer !~ '^cus_[A-Za-z0-9_]{1,250}$' then
    raise exception 'invalid_customer' using errcode = '22023';
  end if;
  select sub.* into s from public.subscriptions sub
  join public.workspaces w on w.id = sub.workspace_id and w.deleted_at is null
  where sub.workspace_id = p_workspace
  for update of sub;
  if not found then return 'unknown_workspace'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.workspace_id = p_workspace and m.user_id = p_actor and m.role = 'owner'
  ) then
    return 'not_owner';
  end if;
  if s.stripe_customer_id = p_customer then return 'already_linked'; end if;
  if s.stripe_customer_id is not null then return 'mismatch'; end if;
  update public.subscriptions set stripe_customer_id = p_customer, updated_at = now()
  where workspace_id = p_workspace;
  insert into public.audit_log (workspace_id, actor_id, action, entity, data)
  values (p_workspace, p_actor, 'billing.customer', 'subscription', '{}'::jsonb);
  return 'linked';
end $$;
revoke execute on function link_stripe_customer(uuid, text, uuid) from public, anon, authenticated;
grant execute on function link_stripe_customer(uuid, text, uuid) to service_role;

-- ============ 5. Applying a subscription ============
-- Called by the webhook route (service role) for customer.subscription.* events, with the
-- subscription's current state as fetched from Stripe. Returns what happened, and records it on
-- the event: applied, duplicate (event seen before), stale (fetched before the state already
-- applied), unknown_workspace, customer_mismatch, other_subscription (another subscription of
-- the workspace is still live), unknown_price.
--
-- What the workspace may use follows the status: a paid plan's SKU limit applies while the
-- subscription is active or past due (a grace period). While Stripe's trial runs (someone paid
-- before our trial ended), or once it is canceled, unpaid, incomplete or paused, the trial's
-- limit applies; `plan` still names the plan subscribed to.
create or replace function apply_stripe_subscription(
  p_event_id text,
  p_event_type text,
  p_fetched_at timestamptz,
  p_workspace uuid,
  p_customer text,
  p_subscription text,
  p_status text,
  p_lookup_key text,
  p_price text,
  p_cancel_at_period_end boolean,
  p_cancel_at timestamptz,
  p_current_period_end timestamptz,
  p_trial_end timestamptz
)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions;
  v_plan public.billing_plans;
  v_trial public.billing_plans;
  v_workspace uuid;
  v_outcome text;
begin
  insert into public.stripe_events (id, type, customer_id, subscription_id, price_id)
  values (p_event_id, p_event_type, p_customer, p_subscription, p_price)
  on conflict (id) do nothing;
  if not found then return 'duplicate'; end if;

  if p_status not in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete',
                      'incomplete_expired', 'paused') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  -- The workspace named in the subscription's metadata (set by our Checkout), else the one the
  -- customer is linked to; never a deleted workspace.
  select w.id into v_workspace from public.workspaces w
  where w.id = p_workspace and w.deleted_at is null;
  if v_workspace is null then
    select s2.workspace_id into v_workspace from public.subscriptions s2
    join public.workspaces w on w.id = s2.workspace_id and w.deleted_at is null
    where s2.stripe_customer_id = p_customer;
  end if;

  if v_workspace is null then
    v_outcome := 'unknown_workspace';
  else
    select * into s from public.subscriptions where workspace_id = v_workspace for update;
    select * into v_plan from public.billing_plans b where b.lookup_key = p_lookup_key;
    if s.workspace_id is null then
      v_outcome := 'unknown_workspace';
    -- A workspace keeps one Stripe customer; another customer's events never change it.
    elsif s.stripe_customer_id is not null and s.stripe_customer_id <> p_customer then
      v_outcome := 'customer_mismatch';
    -- While one subscription is live, another one's events don't replace it.
    elsif s.stripe_subscription_id is not null and s.stripe_subscription_id <> p_subscription
          and s.status not in ('canceled', 'incomplete_expired') then
      v_outcome := 'other_subscription';
    elsif s.stripe_synced_at is not null and p_fetched_at < s.stripe_synced_at then
      v_outcome := 'stale';
    elsif v_plan.plan is null then
      v_outcome := 'unknown_price';
    end if;
  end if;

  if v_outcome is not null then
    update public.stripe_events set outcome = v_outcome, workspace_id = v_workspace
    where id = p_event_id;
    return v_outcome;
  end if;

  select * into v_trial from public.billing_plans b where b.plan = 'trial';
  update public.subscriptions set
    stripe_customer_id = p_customer,
    stripe_subscription_id = p_subscription,
    stripe_price_id = p_price,
    plan = v_plan.plan,
    sku_limit = case when p_status in ('active', 'past_due') then v_plan.sku_limit
                     else v_trial.sku_limit end,
    status = p_status,
    cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
    cancel_at = p_cancel_at,
    current_period_end = p_current_period_end,
    trial_ends_at = coalesce(p_trial_end, s.trial_ends_at),
    stripe_synced_at = p_fetched_at,
    updated_at = now()
  where workspace_id = v_workspace;

  -- The customer, subscription and price ids stay in stripe_events (service role only), found
  -- by the event id: members read audit_log.
  insert into public.audit_log (workspace_id, actor_id, action, entity, data)
  values (v_workspace, null, 'billing.subscription', 'subscription',
    jsonb_build_object('event_id', p_event_id, 'event', p_event_type,
      'plan', v_plan.plan, 'status', p_status,
      'cancel_at_period_end', coalesce(p_cancel_at_period_end, false)));
  update public.stripe_events set outcome = 'applied', workspace_id = v_workspace
  where id = p_event_id;
  return 'applied';
end $$;

revoke execute on function apply_stripe_subscription(text, text, timestamptz, uuid, text, text,
  text, text, text, boolean, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function apply_stripe_subscription(text, text, timestamptz, uuid, text, text,
  text, text, text, boolean, timestamptz, timestamptz, timestamptz) to service_role;
