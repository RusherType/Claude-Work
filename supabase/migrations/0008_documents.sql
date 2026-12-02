-- CD-070 and CD-071: commercial invoices and classification sheets.
--
-- A document is a snapshot (documents.meta) built by the database from confirmed data, so it
-- cannot carry a code nobody confirmed (docs/02-architecture.md: "PDFs from confirmed data
-- only"). Its PDF (and, for a classification sheet, its CSV) is generated from that snapshot on
-- every download, so a downloaded document always matches the record. Only what a person types
-- (invoice number, date, parties, quantities and values) comes from the caller.
--
-- Clients cannot write documents (0002): only these functions do, after checking the role.
-- Errors: 42501 not allowed; 22023 invalid input (the message names the field); P0001 with a
-- message code: nothing_confirmed, too_many_lines, unconfirmed_product, missing_origin,
-- duplicate_number, document_limit, too_many_documents.
--
-- The checks below assume the documents table is empty, which holds in every environment (no
-- documents were written before CD-070/071).

-- ============ 1. The documents table ============
alter table documents alter column storage_path drop not null;
alter table documents add column title text;
alter table documents
  alter column kind set not null,
  alter column title set not null,
  alter column meta set not null,
  alter column created_by set not null,
  alter column created_at set not null;
-- 16 MB is above the largest snapshot the functions can build (a 2,000-product sheet with every
-- field at its longest, in 4-byte characters, is about 10 MB), so the cap only stops other data.
alter table documents add constraint documents_values check (
  char_length(title) between 1 and 200 and public.is_clean_text(title)
  and jsonb_typeof(meta) = 'object' and pg_column_size(meta) <= 16777216
);
create index documents_workspace_created on documents (workspace_id, created_at desc, id);
-- Invoice numbers are unique within a workspace.
create unique index documents_invoice_number on documents (workspace_id, (meta ->> 'number'))
  where kind = 'commercial_invoice';

-- ============ 1b. Profile names ============
-- A name is printed on documents ("confirmed by"), so it is bounded like every other text a
-- person types: 1-200 characters, not blank, with no control characters, line separators or
-- invisible direction marks and overrides (joiners stay: Persian and Indic scripts need them).
-- Before this, users could store a name of any length on their own profile (security audit H1).
create or replace function is_valid_profile_name(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select p_name is null or (
    char_length(p_name) between 1 and 200
    and p_name !~ '[\x01-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]'
    and public.is_not_blank(p_name)
  );
$$;

-- A name as a person gave it, made valid: controls become spaces, cut to 200, trimmed; else null.
create or replace function clean_profile_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select case when public.is_valid_profile_name(n) then n end
  from (select btrim(left(regexp_replace(left(p_name, 1000),
          '[\x01-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]', ' ', 'g'), 200)) as n) x;
$$;

update profiles set full_name = public.clean_profile_name(full_name)
where not public.is_valid_profile_name(full_name);
alter table profiles add constraint profiles_full_name_valid
  check (public.is_valid_profile_name(full_name));

-- Sign-up keeps working whatever name the identity provider sends.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, public.clean_profile_name(new.raw_user_meta_data ->> 'full_name'))
  on conflict (id) do nothing;
  return new;
end $$;

-- ============ 2. Limits that hold however the functions are called ============
create or replace function check_document_limits(p_workspace uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- One create at a time per workspace, so calls made in parallel can't all pass the counts.
  perform pg_advisory_xact_lock(hashtextextended('public.documents:' || p_workspace::text, 0));
  if (select count(*) from public.documents d where d.workspace_id = p_workspace) >= 2000 then
    raise exception 'document_limit';
  end if;
  -- Counted from the append-only audit log, so deleting documents does not reset it.
  if (select count(*) from public.audit_log a
      where a.workspace_id = p_workspace and a.actor_id = p_user
        and a.action = 'document.create'
        and a.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too_many_documents';
  end if;
end $$;
create index audit_log_actor_action on audit_log (workspace_id, actor_id, action, created_at);

-- The name shown for whoever confirmed a code: their profile name, else their email, while they
-- are a member of the workspace; "A former member" once they have left (as the product page
-- shows them), so a document never names someone outside the workspace.
create or replace function confirmer_name(p_user uuid, p_workspace uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_user is null then null
    when not exists (select 1 from public.memberships m
                     where m.workspace_id = p_workspace and m.user_id = p_user)
      then 'A former member'
    else (select left(coalesce(nullif(btrim(left(p.full_name, 400)), ''), u.email::text), 200)
          from auth.users u left join public.profiles p on p.id = u.id
          where u.id = p_user)
  end;
$$;

-- ============ 3. Classification sheet (CD-071) ============
-- Every product of the workspace with a confirmed or broker-verified current US code, sorted
-- by SKU. Products without one are counted (`excluded`) but never listed.
create or replace function create_classification_sheet(p_workspace uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v_lines jsonb;
  v_count integer;
  v_excluded integer;
  v_title text := 'Classification sheet ' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD');
  v_id uuid;
begin
  if uid is null or not public.can_decide(p_workspace) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform public.check_document_limits(p_workspace, uid);

  -- Each person's name is looked up once: a materialized CTE is computed a single time, where a
  -- joined subquery can be rescanned once per line (security audit N1).
  with names as materialized (
    select d.confirmed_by, public.confirmer_name(d.confirmed_by, p_workspace) as name
    from (select distinct c2.confirmed_by from public.classifications c2
          where c2.workspace_id = p_workspace and c2.is_current and c2.market = 'US'
            and c2.status in ('confirmed', 'broker_verified')
            and c2.confirmed_by is not null) d
  )
  select count(*), coalesce(jsonb_agg(x.line order by x.sku nulls last, x.title, x.id), '[]')
  into v_count, v_lines
  from (
    select p.id, p.sku, p.title, jsonb_build_object(
      'sku', p.sku,
      'title', p.title,
      'description', left(p.description, 300),
      'code', c.code,
      'origin', p.origin_country,
      'value', p.customs_value::text,
      'currency', case when p.customs_value is null then null else p.currency end,
      'status', c.status,
      'confirmed_by', n.name,
      'confirmed_on', to_char(c.confirmed_at at time zone 'UTC', 'YYYY-MM-DD')
    ) as line
    from public.products p
    join public.classifications c
      on c.product_id = p.id and c.workspace_id = p.workspace_id
      and c.is_current and c.market = 'US' and c.status in ('confirmed', 'broker_verified')
    left join names n on n.confirmed_by = c.confirmed_by
    where p.workspace_id = p_workspace
    order by p.sku nulls last, p.title, p.id
    limit 2001
  ) x;
  if v_count = 0 then raise exception 'nothing_confirmed'; end if;
  if v_count > 2000 then raise exception 'too_many_lines'; end if;

  select count(*) into v_excluded from public.products p
  where p.workspace_id = p_workspace
    and not exists (select 1 from public.classifications c
                    where c.product_id = p.id and c.workspace_id = p.workspace_id
                      and c.is_current and c.market = 'US'
                      and c.status in ('confirmed', 'broker_verified'));

  insert into public.documents (workspace_id, kind, title, meta, created_by)
  values (p_workspace, 'classification_sheet', v_title,
    jsonb_build_object('version', 1, 'market', 'US', 'lines', v_lines,
      'excluded', v_excluded),
    uid)
  returning id into v_id;

  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, data)
  values (p_workspace, uid, 'document.create', 'document', v_id,
    jsonb_build_object('kind', 'classification_sheet', 'title', v_title, 'lines', v_count));
  return v_id;
end $$;

-- ============ 4. Commercial invoice (CD-070) ============
-- p_invoice: { number, date, currency, incoterm, shipper, consignee } as the person typed them.
-- p_items: [{ product_id, quantity, unit_value }], 1-200, each product once, each with a
-- confirmed or broker-verified current US code and a country of origin.
create or replace function create_commercial_invoice(
  p_workspace uuid, p_invoice jsonb, p_items jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v_number text;
  v_date date;
  v_currency text;
  v_incoterm text;
  v_shipper text;
  v_consignee text;
  v_lines jsonb;
  v_bad text;
  v_title text;
  v_id uuid;
begin
  if uid is null or not public.can_decide(p_workspace) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_invoice) is distinct from 'object' then
    raise exception 'invalid_invoice' using errcode = '22023';
  end if;

  v_number := btrim(p_invoice ->> 'number');
  if v_number is null or char_length(v_number) not between 1 and 40
     or not public.is_clean_text(v_number) or not public.is_not_blank(v_number)
     or v_number ~ '[\r\n]' then
    raise exception 'invalid_number' using errcode = '22023';
  end if;
  if coalesce(p_invoice ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  begin
    v_date := (p_invoice ->> 'date')::date;
  exception when others then -- 2026-02-30 and the like
    raise exception 'invalid_date' using errcode = '22023';
  end;
  if v_date not between '2000-01-01' and '2100-12-31' then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  v_currency := p_invoice ->> 'currency';
  if coalesce(v_currency, '') !~ '^[A-Z]{3}$' then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  v_incoterm := p_invoice ->> 'incoterm';
  if v_incoterm is null or v_incoterm not in
     ('EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'FAS', 'FOB', 'CFR', 'CIF') then
    raise exception 'invalid_incoterm' using errcode = '22023';
  end if;
  -- Each party at most 10 lines, so both fit side by side on the first page of the PDF.
  v_shipper := btrim(p_invoice ->> 'shipper');
  if v_shipper is null or char_length(v_shipper) not between 1 and 600
     or not public.is_clean_text(v_shipper) or not public.is_not_blank(v_shipper)
     or cardinality(regexp_split_to_array(v_shipper, '\r\n|\r|\n')) > 10 then
    raise exception 'invalid_shipper' using errcode = '22023';
  end if;
  v_consignee := btrim(p_invoice ->> 'consignee');
  if v_consignee is null or char_length(v_consignee) not between 1 and 600
     or not public.is_clean_text(v_consignee) or not public.is_not_blank(v_consignee)
     or cardinality(regexp_split_to_array(v_consignee, '\r\n|\r|\n')) > 10 then
    raise exception 'invalid_consignee' using errcode = '22023';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 200
     or exists (
       select 1 from jsonb_array_elements(p_items) i
       where jsonb_typeof(i) is distinct from 'object'
         or coalesce(i ->> 'product_id', '')
            !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or coalesce(i ->> 'quantity', '') !~ '^[0-9]{1,7}$'
         or (i ->> 'quantity')::integer not between 1 and 1000000
         or coalesce(i ->> 'unit_value', '') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
     )
     or (select count(distinct i ->> 'product_id') from jsonb_array_elements(p_items) i)
        <> jsonb_array_length(p_items) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  perform public.check_document_limits(p_workspace, uid);
  if exists (select 1 from public.documents d
             where d.workspace_id = p_workspace and d.kind = 'commercial_invoice'
               and d.meta ->> 'number' = v_number) then
    raise exception 'duplicate_number';
  end if;

  -- The products are locked until the invoice is saved, so none can be edited (which would make
  -- its code outdated) between these checks and the snapshot below. Edits and code decisions lock
  -- a product the same way, so they wait.
  perform 1 from public.products p
  where p.workspace_id = p_workspace
    and p.id in (select (i ->> 'product_id')::uuid from jsonb_array_elements(p_items) i)
  order by p.id
  for share;

  -- Every product must be this workspace's, with a confirmed code; the detail lists the ids.
  select string_agg(i ->> 'product_id', ',') into v_bad
  from jsonb_array_elements(p_items) i
  where not exists (
    select 1 from public.products p
    join public.classifications c
      on c.product_id = p.id and c.workspace_id = p.workspace_id
      and c.is_current and c.market = 'US' and c.status in ('confirmed', 'broker_verified')
    where p.id = (i ->> 'product_id')::uuid and p.workspace_id = p_workspace
  );
  if v_bad is not null then
    raise exception 'unconfirmed_product' using detail = v_bad;
  end if;
  select string_agg(p.id::text, ',') into v_bad
  from jsonb_array_elements(p_items) i
  join public.products p on p.id = (i ->> 'product_id')::uuid and p.workspace_id = p_workspace
  where p.origin_country is null;
  if v_bad is not null then
    raise exception 'missing_origin' using detail = v_bad;
  end if;

  select jsonb_agg(jsonb_build_object(
      'sku', p.sku,
      'title', p.title,
      'description', left(p.description, 300),
      'code', c.code,
      'origin', p.origin_country,
      'status', c.status,
      'quantity', (i ->> 'quantity')::integer,
      'unit_value', ((i ->> 'unit_value')::numeric(12, 2))::text
    ) order by o)
  into v_lines
  from jsonb_array_elements(p_items) with ordinality as e(i, o)
  join public.products p on p.id = (i ->> 'product_id')::uuid and p.workspace_id = p_workspace
  join public.classifications c
    on c.product_id = p.id and c.workspace_id = p.workspace_id
    and c.is_current and c.market = 'US' and c.status in ('confirmed', 'broker_verified');

  -- Every item has its line (the lock above should make this impossible to miss).
  if coalesce(jsonb_array_length(v_lines), 0) <> jsonb_array_length(p_items) then
    raise exception 'unconfirmed_product';
  end if;

  v_title := 'Commercial invoice ' || v_number;
  insert into public.documents (workspace_id, kind, title, meta, created_by)
  values (p_workspace, 'commercial_invoice', v_title,
    jsonb_build_object('version', 1, 'number', v_number, 'date', v_date::text,
      'currency', v_currency, 'incoterm', v_incoterm, 'shipper', v_shipper,
      'consignee', v_consignee, 'lines', v_lines),
    uid)
  returning id into v_id;

  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, data)
  values (p_workspace, uid, 'document.create', 'document', v_id,
    jsonb_build_object('kind', 'commercial_invoice', 'title', v_title,
      'lines', jsonb_array_length(v_lines)));
  return v_id;
end $$;

-- ============ 5. Deleting a document ============
-- Owners and admins; audited.
create or replace function delete_document(p_document uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v_workspace uuid;
  v_title text;
  v_kind text;
begin
  if uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select d.workspace_id, d.title, d.kind into v_workspace, v_title, v_kind
  from public.documents d where d.id = p_document;
  if v_workspace is null
     or not public.has_role(v_workspace, array['owner', 'admin']::public.member_role[])
     or exists (select 1 from public.workspaces w
                where w.id = v_workspace and w.deleted_at is not null) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.documents where id = p_document and workspace_id = v_workspace;
  -- Deleted by someone else meanwhile: nothing to record.
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, data)
  values (v_workspace, uid, 'document.delete', 'document', p_document,
    jsonb_build_object('kind', v_kind, 'title', v_title));
end $$;

-- Signed-in users only; the functions check the role themselves. The helpers are internal.
revoke execute on function check_document_limits(uuid, uuid), confirmer_name(uuid, uuid),
  clean_profile_name(text)
  from public, anon, authenticated;
revoke execute on function create_classification_sheet(uuid),
  create_commercial_invoice(uuid, jsonb, jsonb), delete_document(uuid)
  from public, anon;
grant execute on function create_classification_sheet(uuid),
  create_commercial_invoice(uuid, jsonb, jsonb), delete_document(uuid)
  to authenticated;
