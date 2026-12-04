-- CD-091: SKU limits and the paywall.
--
-- One rule decides whether a workspace may use ClearDuty (plan_access): its own trial while it
-- runs, else a paid plan that is active, past due (a grace period) or in Stripe's trial. Once
-- that ends, a signed-in person's writes to the working tables are refused ('plan_ended');
-- background jobs and deletions are not affected, and no data is removed.
--
-- The SKU limit: a workspace's first N products (oldest first, ties by id) are within its plan's
-- limit. The rest stay queued: classification_allowed() is what the classification jobs ask
-- before any AI work. Products can still be added (imports, store sync) and people can still
-- decide codes on any of them.
--
-- A person's first workspace gets the free trial; later ones start without one.

-- ============ 1. Who may use what ============
create or replace function plan_access(p_plan text, p_status text, p_trial_ends_at timestamptz)
returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_trial_ends_at > now(), false)
      or (p_plan is distinct from 'trial' and p_status in ('active', 'past_due', 'trialing'));
$$;

-- For the paywall trigger: reads the subscription whoever the caller is. Not callable by clients
-- (it would tell anyone whether any workspace pays).
create or replace function workspace_has_access(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.plan_access(s.plan, s.status, s.trial_ends_at)
    from public.subscriptions s where s.workspace_id = p_workspace
  ), false);
$$;
revoke execute on function workspace_has_access(uuid) from public, anon, authenticated;

-- ============ 2. The SKU limit ============
alter table products alter column created_at set default now();
update products set created_at = now() where created_at is null;
alter table products alter column created_at set not null;
-- The order the limit counts in.
create index products_workspace_order on products (workspace_id, created_at, id);

-- Of the given products, those beyond the workspace's limit. Read with the caller's rights, so a
-- member sees their own workspace only. At most 500 ids per call (a page of the catalog).
create or replace function over_limit_products(p_workspace uuid, p_ids uuid[])
returns table (id uuid)
language plpgsql stable set search_path = '' as $$
declare
  v_limit integer;
  v_last record;
begin
  if coalesce(cardinality(p_ids), 0) > 500 then
    raise exception 'too_many_ids' using errcode = '22023';
  end if;
  select s.sku_limit into v_limit from public.subscriptions s where s.workspace_id = p_workspace;
  if v_limit is null then return; end if;
  -- The last product within the limit; none when the workspace has no more than the limit.
  select p.created_at, p.id into v_last from public.products p
  where p.workspace_id = p_workspace
  order by p.created_at, p.id
  offset greatest(v_limit, 1) - 1 limit 1;
  if v_last.id is null then return; end if;
  return query
    select p.id from public.products p
    where p.workspace_id = p_workspace and p.id = any(p_ids)
      and (p.created_at, p.id) > (v_last.created_at, v_last.id);
end $$;

-- What the classification jobs ask before any AI work on a product: ok, over_limit (stays
-- queued), plan_ended or unknown_product. Read with the caller's rights.
create or replace function classification_allowed(p_workspace uuid, p_product uuid)
returns text
language plpgsql stable set search_path = '' as $$
declare
  s record;
begin
  if not exists (
    select 1 from public.products p where p.id = p_product and p.workspace_id = p_workspace
  ) then
    return 'unknown_product';
  end if;
  select sub.plan, sub.status, sub.trial_ends_at into s
  from public.subscriptions sub where sub.workspace_id = p_workspace;
  if not found or not public.plan_access(s.plan, s.status, s.trial_ends_at) then
    return 'plan_ended';
  end if;
  if exists (select 1 from public.over_limit_products(p_workspace, array[p_product])) then
    return 'over_limit';
  end if;
  return 'ok';
end $$;

-- The billing state the app shows: whether the plan is in force, and how many products the
-- workspace has against its limit. Read with the caller's rights (members only).
create or replace function workspace_billing(p_workspace uuid)
returns table (
  has_access boolean,
  plan text,
  status text,
  trial_ends_at timestamptz,
  sku_limit integer,
  skus bigint,
  over_limit bigint
)
language sql stable set search_path = '' as $$
  select public.plan_access(s.plan, s.status, s.trial_ends_at), s.plan, s.status,
    s.trial_ends_at, s.sku_limit, c.n, greatest(c.n - s.sku_limit, 0)
  from public.subscriptions s
  cross join lateral (
    select count(*) as n from public.products p where p.workspace_id = s.workspace_id
  ) c
  where s.workspace_id = p_workspace;
$$;

revoke execute on function over_limit_products(uuid, uuid[]), classification_allowed(uuid, uuid),
  workspace_billing(uuid) from public, anon;
grant execute on function over_limit_products(uuid, uuid[]), classification_allowed(uuid, uuid),
  workspace_billing(uuid) to authenticated, service_role;

-- ============ 3. The paywall ============
-- A signed-in person's writes once the plan has ended, through any route (direct or through the
-- database functions). Background jobs (no signed-in user) and deletions are not affected.
create or replace function require_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.workspace_has_access(new.workspace_id) then
    raise exception 'plan_ended' using errcode = 'CD402',
      hint = 'The workspace''s plan has ended. Choose a plan in Billing.';
  end if;
  return new;
end $$;
revoke execute on function require_plan() from public, anon, authenticated;

create trigger products_require_plan before insert or update on products
  for each row execute function require_plan();
create trigger classifications_require_plan before insert or update on classifications
  for each row execute function require_plan();
create trigger agent_questions_require_plan before update on agent_questions
  for each row execute function require_plan();
create trigger quotes_require_plan before insert on quotes
  for each row execute function require_plan();
create trigger documents_require_plan before insert on documents
  for each row execute function require_plan();

-- ============ 4. One free trial per person ============
-- The people who have had a free trial, by a hash of their email (so a deleted and re-created
-- account doesn't get another). Server only.
create table trial_claims (
  email_sha256 bytea primary key check (octet_length(email_sha256) = 32),
  claimed_at timestamptz not null default now()
);
alter table trial_claims enable row level security;
revoke all on trial_claims from anon, authenticated;

create or replace function start_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_first boolean := true;
begin
  -- The person creating the workspace (create_workspace runs as them); none for server code.
  select lower(u.email) into v_email from auth.users u where u.id = auth.uid();
  if v_email is not null then
    insert into public.trial_claims (email_sha256)
    values (sha256(convert_to(v_email, 'UTF8')))
    on conflict (email_sha256) do nothing;
    v_first := found;
  end if;
  insert into public.subscriptions (workspace_id, plan, sku_limit, status, trial_ends_at)
  select new.id, 'trial', b.sku_limit, 'trialing',
    case when v_first then now() + make_interval(days => b.trial_days) else now() end
  from public.billing_plans b where b.plan = 'trial'
  on conflict (workspace_id) do nothing;
  return new;
end $$;
revoke execute on function start_trial() from public, anon, authenticated;
