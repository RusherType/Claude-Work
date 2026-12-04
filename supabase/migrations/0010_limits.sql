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
-- A person's first workspace gets the free trial; later ones start without one (for 12 months).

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

-- That order is the database's, not the client's: a signed-in person's new product is added
-- now, and an edit never moves it or changes its id or workspace (else back-dating a product, or
-- moving one in from another workspace, would bring it within the limit and push another out).
-- Server code (store sync) may keep the store's own dates.
create or replace function protect_product_keys() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.created_at := now();
    else
      if new.id is distinct from old.id or new.workspace_id is distinct from old.workspace_id then
        raise exception 'immutable_product_key' using errcode = '42501';
      end if;
      new.created_at := old.created_at;
    end if;
  end if;
  return new;
end $$;
revoke execute on function protect_product_keys() from public, anon, authenticated;
create trigger products_protect_keys before insert or update on products
  for each row execute function protect_product_keys();

-- A ceiling on every workspace, whoever adds the products (imports, store sync): far above any
-- plan's limit (Flow F: products over the limit still come in), but bounded.
create or replace function check_product_ceiling() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from (select distinct a.workspace_id from added a) w
    where (select count(*) from public.products p where p.workspace_id = w.workspace_id) > 50000
  ) then
    raise exception 'too_many_products';
  end if;
  return null;
end $$;
revoke execute on function check_product_ceiling() from public, anon, authenticated;
create trigger products_ceiling after insert on products
  referencing new table as added
  for each statement execute function check_product_ceiling();

-- Who may read a workspace's limits: its members, and server code (jobs, no signed-in user).
-- Clients without a session can't call these functions at all.
create or replace function can_read_limits(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is null or public.is_member(p_workspace);
$$;
revoke execute on function can_read_limits(uuid) from public, anon, authenticated;

-- Of the given products, those beyond the workspace's limit: for members (and server code) only.
-- At most 500 ids per call (a page of the catalog).
create or replace function over_limit_products(p_workspace uuid, p_ids uuid[])
returns table (id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer;
  v_last record;
begin
  if coalesce(cardinality(p_ids), 0) > 500 then
    raise exception 'too_many_ids' using errcode = '22023';
  end if;
  if not public.can_read_limits(p_workspace) then return; end if;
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
-- queued), plan_ended or unknown_product (also for anyone who isn't a member).
create or replace function classification_allowed(p_workspace uuid, p_product uuid)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  s record;
begin
  if not public.can_read_limits(p_workspace) or not exists (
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
-- workspace has against its limit. Members only (no row for anyone else); the count needs no
-- per-row policy check, so it stays cheap on a large catalog.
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
language sql stable security definer set search_path = '' as $$
  select public.plan_access(s.plan, s.status, s.trial_ends_at), s.plan, s.status,
    s.trial_ends_at, s.sku_limit, c.n, greatest(c.n - s.sku_limit, 0)
  from public.subscriptions s
  cross join lateral (
    select count(*) as n from public.products p where p.workspace_id = s.workspace_id
  ) c
  where s.workspace_id = p_workspace and public.can_read_limits(p_workspace);
$$;

-- Every AI run on a product is recorded in agent_runs before it starts (CD-032 onwards), so the
-- limit and the plan are enforced there too, whichever job forgets to ask.
create or replace function require_classification_allowed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_allowed text;
begin
  if new.product_id is not null then
    v_allowed := public.classification_allowed(new.workspace_id, new.product_id);
    -- (A product of another workspace is the foreign key's to refuse.)
    if v_allowed in ('over_limit', 'plan_ended') then
      raise exception '%', v_allowed using errcode = 'CD402';
    end if;
  end if;
  return new;
end $$;
revoke execute on function require_classification_allowed() from public, anon, authenticated;
create trigger agent_runs_require_allowed before insert on agent_runs
  for each row execute function require_classification_allowed();

revoke execute on function over_limit_products(uuid, uuid[]), classification_allowed(uuid, uuid),
  workspace_billing(uuid) from public, anon;
grant execute on function over_limit_products(uuid, uuid[]), classification_allowed(uuid, uuid),
  workspace_billing(uuid) to authenticated, service_role;

-- ============ 3. The paywall ============
-- A signed-in person's writes once the plan has ended, through any route (direct or through the
-- database functions). Background jobs (no signed-in user) and deletions are not affected. Only
-- a member's write is checked here (anyone else is refused by row-level security, without
-- learning whether the workspace pays). A store link being removed (integration_id cleared when
-- the integration is deleted) is not a change of content, so it is allowed.
create or replace function require_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_member(new.workspace_id) then
    return new;
  end if;
  if tg_table_name = 'products' and tg_op = 'UPDATE' then
    if old.integration_id is not null and new.integration_id is null
       and (to_jsonb(new) - array['integration_id', 'updated_at', 'content_hash'])
         = (to_jsonb(old) - array['integration_id', 'updated_at', 'content_hash']) then
      return new;
    end if;
  end if;
  if not public.workspace_has_access(new.workspace_id) then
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
-- Who has had a free trial in the last 12 months, by a one-way hash of their email (so a deleted
-- and re-created account doesn't get another). Server only; claims older than 12 months are
-- deleted as new ones are made. A soft control: someone with several real addresses can still
-- get several trials.
create table trial_claims (
  email_sha256 bytea primary key check (octet_length(email_sha256) = 32),
  claimed_at timestamptz not null default now()
);
create index trial_claims_claimed_at on trial_claims (claimed_at);
alter table trial_claims enable row level security;
revoke all on trial_claims from anon, authenticated;

-- The same person's addresses hash alike: lower case, without a "+tag", and for Gmail without
-- dots ("Jo.Doe+shop@gmail.com" is "jodoe@gmail.com").
create or replace function trial_email_key(p_email text) returns bytea
language plpgsql immutable set search_path = '' as $$
declare
  v text := lower(btrim(p_email));
  v_local text;
  v_domain text;
begin
  if v is null or v !~ '^[^@]+@[^@]+$' then return null; end if;
  v_local := regexp_replace(split_part(v, '@', 1), '\+.*$', '');
  v_domain := split_part(v, '@', 2);
  if v_domain in ('gmail.com', 'googlemail.com') then
    v_local := replace(v_local, '.', '');
    v_domain := 'gmail.com';
  end if;
  return sha256(convert_to(v_local || '@' || v_domain, 'UTF8'));
end $$;
revoke execute on function trial_email_key(text) from public, anon, authenticated;

-- People who created a workspace before this migration have had their trial.
insert into trial_claims (email_sha256, claimed_at)
select k, min(created_at) from (
  select public.trial_email_key(u.email::text) as k, a.created_at
  from audit_log a join auth.users u on u.id = a.actor_id
  where a.action = 'workspace.create' and a.created_at > now() - interval '12 months'
) c
where k is not null
group by k
on conflict (email_sha256) do nothing;

create or replace function start_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key bytea;
  v_first boolean := true;
  v_trial public.billing_plans;
begin
  select * into v_trial from public.billing_plans b where b.plan = 'trial';
  if v_trial.plan is null then raise exception 'no_trial_plan'; end if;
  -- The person creating the workspace (create_workspace runs as them). Server code (no person)
  -- starts it on the trial; a CD-021 store install must name who it claims the trial for.
  if auth.uid() is not null then
    select public.trial_email_key(u.email::text) into v_key
    from auth.users u where u.id = auth.uid();
    if v_key is null then
      v_first := false;
    else
      delete from public.trial_claims where claimed_at < now() - interval '12 months';
      insert into public.trial_claims (email_sha256) values (v_key)
      on conflict (email_sha256) do nothing;
      v_first := found;
    end if;
  end if;
  -- No trial: no end date (the app says "no free trial", not "ended today").
  insert into public.subscriptions (workspace_id, plan, sku_limit, status, trial_ends_at)
  values (new.id, 'trial', v_trial.sku_limit, 'trialing',
    case when v_first then now() + make_interval(days => v_trial.trial_days) end)
  on conflict (workspace_id) do nothing;
  return new;
end $$;
revoke execute on function start_trial() from public, anon, authenticated;

-- Someone who has had a trial and changes their email keeps having had it.
create or replace function claim_trial_on_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new bytea := public.trial_email_key(new.email::text);
begin
  if v_new is not null and exists (
    select 1 from public.trial_claims c
    where c.email_sha256 = public.trial_email_key(old.email::text)
  ) then
    insert into public.trial_claims (email_sha256) values (v_new)
    on conflict (email_sha256) do nothing;
  end if;
  return new;
end $$;
revoke execute on function claim_trial_on_email_change() from public, anon, authenticated;
create trigger on_auth_user_email_change after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function claim_trial_on_email_change();
