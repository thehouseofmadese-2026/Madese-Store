-- ─────────────────────────────────────────────────────────────────────────────
--  House of Madese — database lock-down (row level security)
--
--  Run in Supabase → SQL Editor. Safe to run more than once.
--
--  Who can do what after this:
--    • Visitors (anon key, not logged in): nothing on these tables.
--    • Logged-in shoppers: read and edit ONLY their own profile, read ONLY their
--      own orders, and file a return request ONLY for one of their own orders.
--    • The owner account (app_metadata role = "owner"): read every order and
--      return request and change their status, from the admin panel.
--    • The website's server code (/api/*, service_role key) is not affected:
--      Supabase lets the service_role key bypass these rules, so checkout,
--      COD orders and photo uploads keep working.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── STEP 0 (look first): which tables in "public" have row level security off?
--    Run this line on its own first. Any row with rls_on = false is open to
--    anyone who has the site's public key.
select c.relname as table_name, c.relrowsecurity as rls_on
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by 1;


-- ── STEP 1: mark YOUR account as the store owner.
--    Replace the email below with the email you log in to the admin panel with,
--    then log out of the admin panel and back in so the new mark takes effect.
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"owner"}'::jsonb
where email = 'YOUR-OWNER-EMAIL@example.com';


-- ── STEP 2: turn on row level security and replace the old rules.
do $$
declare
  t   text;
  pol record;
begin
  foreach t in array array['orders', 'profiles', 'return_requests'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Table % does not exist yet, skipped', t;
      continue;
    end if;
    execute format('alter table public.%I enable row level security', t);
    -- remove every old rule on the table (the old "any logged-in user can read
    -- and update all orders" rule included), so only the rules below remain
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;
    -- visitors who are not logged in get no direct access at all
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- orders: rows are only ever created by the server (service_role key)
do $$ begin
  if to_regclass('public.orders') is not null then
    create policy "owner reads all orders" on public.orders
      for select to authenticated
      using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');
    create policy "owner updates orders" on public.orders
      for update to authenticated
      using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner')
      with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');
    create policy "customer reads own orders" on public.orders
      for select to authenticated
      using (customer_id::text = auth.uid()::text);
  end if;
end $$;

-- profiles: one row per shopper, keyed by their login id
do $$ begin
  if to_regclass('public.profiles') is not null then
    create policy "customer reads own profile" on public.profiles
      for select to authenticated
      using (id::text = auth.uid()::text);
    create policy "customer creates own profile" on public.profiles
      for insert to authenticated
      with check (id::text = auth.uid()::text);
    create policy "customer updates own profile" on public.profiles
      for update to authenticated
      using (id::text = auth.uid()::text)
      with check (id::text = auth.uid()::text);
  end if;
end $$;

-- return_requests: shoppers file them, the owner reads and updates them
do $$ begin
  if to_regclass('public.return_requests') is not null then
    create policy "customer files return for own order" on public.return_requests
      for insert to authenticated
      with check (
        customer_id::text = auth.uid()::text
        and exists (
          select 1 from public.orders o
          where o.customer_id::text = auth.uid()::text
            and (o.order_id::text = return_requests.order_id::text
                 or o.payment_id::text = return_requests.order_id::text)
        )
      );
    create policy "owner reads return requests" on public.return_requests
      for select to authenticated
      using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');
    create policy "owner updates return requests" on public.return_requests
      for update to authenticated
      using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner')
      with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');
  end if;
end $$;


-- ── STEP 3 (check): every row here should say rls_on = true, and the owner
--    account should show role "owner".
select c.relname as table_name, c.relrowsecurity as rls_on
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by 1;

select email, raw_app_meta_data ->> 'role' as role
from auth.users
where raw_app_meta_data ->> 'role' = 'owner';
