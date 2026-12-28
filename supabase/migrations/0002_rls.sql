-- Row Level Security on EVERY table.
alter table companies         enable row level security;
alter table zones             enable row level security;
alter table shops             enable row level security;
alter table couriers          enable row level security;
alter table profiles          enable row level security;
alter table customers         enable row level security;
alter table orders            enable row level security;
alter table order_events      enable row level security;
alter table courier_locations enable row level security;
alter table settlements       enable row level security;
alter table audit_log         enable row level security;
alter table app_secrets       enable row level security;   -- no policies => nobody but service role

-- profiles: read own
create policy profiles_self on profiles for select using (user_id = auth.uid());

-- companies / zones: members of the company read; admin writes
create policy companies_read on companies for select using (id = auth_company());
create policy zones_read on zones for select using (company_id = auth_company());
create policy zones_admin on zones for all
  using (auth_role()='company_admin' and company_id = auth_company())
  with check (auth_role()='company_admin' and company_id = auth_company());

-- shops: owner sees own; admin sees the company's
create policy shops_owner on shops for select using (id = auth_shop());
create policy shops_admin on shops for select using (auth_role()='company_admin' and company_id = auth_company());

-- couriers: admin manages; a courier sees self; shops see couriers that deliver their orders
create policy couriers_admin on couriers for all
  using (auth_role()='company_admin' and company_id = auth_company())
  with check (auth_role()='company_admin' and company_id = auth_company());
create policy couriers_self on couriers for select using (id = auth_courier());
create policy couriers_shop on couriers for select using (
  exists (select 1 from orders o where o.courier_id = couriers.id and o.shop_id = auth_shop()));

-- orders
create policy orders_shop_select on orders for select using (shop_id = auth_shop());
create policy orders_shop_insert on orders for insert with check (shop_id = auth_shop());
create policy orders_shop_update on orders for update using (shop_id = auth_shop()) with check (shop_id = auth_shop());
create policy orders_courier_today on orders for select
  using (courier_id = auth_courier() and delivery_date = current_date);
create policy orders_admin on orders for all
  using (auth_role()='company_admin' and exists (select 1 from shops s where s.id = orders.shop_id and s.company_id = auth_company()))
  with check (auth_role()='company_admin' and exists (select 1 from shops s where s.id = orders.shop_id and s.company_id = auth_company()));
-- couriers change status only through RPCs / append-only events, never by direct UPDATE.

-- customers: visible only through your own orders
create policy customers_shop on customers for select using (
  exists (select 1 from orders o where o.customer_id = customers.id and (o.shop_id = auth_shop()
     or (o.courier_id = auth_courier() and o.delivery_date = current_date))));
create policy customers_shop_insert on customers for insert with check (auth_role() in ('shop_owner','company_admin'));

-- order_events: read what you can read in orders; insert as yourself; never update/delete
create policy events_read on order_events for select using (
  exists (select 1 from orders o where o.id = order_events.order_id));      -- inherits orders RLS
create policy events_insert on order_events for insert with check (
  exists (select 1 from orders o where o.id = order_events.order_id)
  and actor in ('shop:'||coalesce(auth_shop()::text,''), 'courier:'||coalesce(auth_courier()::text,'')));

-- courier_locations: only while the order is out for delivery and assigned to the courier
create policy loc_insert on courier_locations for insert with check (
  courier_id = auth_courier() and exists (
    select 1 from orders o where o.id = order_id and o.courier_id = auth_courier()
      and o.status in ('out_for_delivery','arriving')));
create policy loc_shop_read on courier_locations for select using (
  exists (select 1 from orders o where o.id = courier_locations.order_id and o.shop_id = auth_shop()));

-- settlements
create policy settle_shop on settlements for select using (shop_id = auth_shop());
create policy settle_shop_confirm on settlements for update using (shop_id = auth_shop()) with check (shop_id = auth_shop());
create policy settle_courier on settlements for select using (courier_id = auth_courier());
create policy settle_courier_confirm on settlements for update using (courier_id = auth_courier()) with check (courier_id = auth_courier());
create policy settle_admin on settlements for select using (
  auth_role()='company_admin' and exists (select 1 from shops s where s.id = settlements.shop_id and s.company_id = auth_company()));

-- audit_log: company admin reads; nobody writes directly (only security-definer functions)
create policy audit_admin on audit_log for select using (auth_role()='company_admin');

-- anon (public tracking) has NO table access: only get_public_order(token).
revoke all on all tables in schema public from anon;
revoke all on app_secrets from authenticated;

-- Realtime: broadcast changes (RLS applies to subscribers)
alter publication supabase_realtime add table orders, order_events, courier_locations;
