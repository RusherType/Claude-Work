-- CD-090: Stripe subscriptions.
--
-- Plans and their limits are data (billing_plans). Every workspace has one subscriptions row from
-- the moment it is created (a 14-day trial). Stripe is the source of truth for paid
-- subscriptions: its webhooks, verified by the app, call apply_stripe_subscription with the
-- service role, and nothing else writes billing state. Clients read their own workspace's row.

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
  -- When the last Stripe event applied was created: an older event never overwrites a newer one.
  add column stripe_event_at timestamptz,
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
create table stripe_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9_]{1,250}$'),
  type text not null check (char_length(type) between 1 and 100),
  received_at timestamptz not null default now()
);
alter table stripe_events enable row level security;
revoke all on stripe_events from anon, authenticated;

-- ============ 4. Applying a subscription event ============
-- Called by the webhook route (service role) for customer.subscription.* events after the
-- signature is verified. Returns what happened: applied, duplicate (event seen before), stale
-- (older than the state already applied), unknown_workspace, customer_mismatch, unknown_price.
create or replace function apply_stripe_subscription(
  p_event_id text,
  p_event_type text,
  p_event_created timestamptz,
  p_workspace uuid,
  p_customer text,
  p_subscription text,
  p_status text,
  p_lookup_key text,
  p_price text,
  p_cancel_at_period_end boolean,
  p_current_period_end timestamptz,
  p_trial_end timestamptz
)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions;
  v_plan public.billing_plans;
  v_workspace uuid;
begin
  insert into public.stripe_events (id, type) values (p_event_id, p_event_type)
  on conflict (id) do nothing;
  if not found then return 'duplicate'; end if;

  -- The workspace named in the subscription's metadata (set by our Checkout), else the one the
  -- customer already belongs to.
  select w.id into v_workspace from public.workspaces w
  where w.id = p_workspace and w.deleted_at is null;
  if v_workspace is null then
    select s2.workspace_id into v_workspace from public.subscriptions s2
    where s2.stripe_customer_id = p_customer;
  end if;
  if v_workspace is null then return 'unknown_workspace'; end if;

  select * into s from public.subscriptions where workspace_id = v_workspace for update;
  if not found then return 'unknown_workspace'; end if;
  -- A workspace keeps one Stripe customer; another customer's events never change it.
  if s.stripe_customer_id is not null and s.stripe_customer_id <> p_customer then
    return 'customer_mismatch';
  end if;
  if s.stripe_event_at is not null and p_event_created < s.stripe_event_at then
    return 'stale';
  end if;
  select * into v_plan from public.billing_plans b where b.lookup_key = p_lookup_key;
  if not found then return 'unknown_price'; end if;
  if p_status not in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete',
                      'incomplete_expired', 'paused') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  update public.subscriptions set
    stripe_customer_id = p_customer,
    stripe_subscription_id = p_subscription,
    stripe_price_id = p_price,
    plan = v_plan.plan,
    sku_limit = v_plan.sku_limit,
    status = p_status,
    cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
    current_period_end = p_current_period_end,
    trial_ends_at = coalesce(p_trial_end, s.trial_ends_at),
    stripe_event_at = p_event_created,
    updated_at = now()
  where workspace_id = v_workspace;

  insert into public.audit_log (workspace_id, actor_id, action, entity, data)
  values (v_workspace, null, 'billing.subscription', 'subscription',
    jsonb_build_object('event', p_event_type, 'plan', v_plan.plan, 'status', p_status,
      'cancel_at_period_end', coalesce(p_cancel_at_period_end, false)));
  return 'applied';
end $$;

revoke execute on function apply_stripe_subscription(text, text, timestamptz, uuid, text, text,
  text, text, text, boolean, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function apply_stripe_subscription(text, text, timestamptz, uuid, text, text,
  text, text, text, boolean, timestamptz, timestamptz) to service_role;
