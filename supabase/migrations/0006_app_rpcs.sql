-- Role-based write paths. Clients get NO direct write access to orders/events/settlements/locations:
-- everything goes through SECURITY DEFINER functions that check auth_role()/auth_shop()/auth_courier().

alter table orders add column if not exists allow_override boolean not null default false;
alter table orders add column if not exists customer_name text;

create or replace function bg_today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Baghdad')::date $$;
alter table orders alter column delivery_date set default bg_today();

-- ───────── tighten policies ─────────
drop policy if exists orders_shop_insert on orders;
drop policy if exists orders_shop_update on orders;
drop policy if exists events_insert on order_events;
drop policy if exists loc_insert on courier_locations;
drop policy if exists settle_shop_confirm on settlements;
drop policy if exists settle_courier_confirm on settlements;
drop policy if exists customers_shop_insert on customers;
drop policy if exists customers_shop on customers;
drop policy if exists orders_courier_today on orders;
-- A courier can no longer read the customers table (phone stays hidden); shops only see their own customers.
create policy customers_shop on customers for select using (
  exists (select 1 from orders o where o.customer_id = customers.id and o.shop_id = auth_shop()));
create policy customers_admin on customers for select using (
  auth_role() = 'company_admin' and exists (select 1 from orders o join shops s on s.id = o.shop_id
    where o.customer_id = customers.id and s.company_id = auth_company()));
create policy orders_courier_today on orders for select
  using (courier_id = auth_courier() and delivery_date = bg_today());

create function app_err(p text) returns jsonb language sql immutable as $$ select jsonb_build_object('ok', false, 'error', p) $$;

-- ───────── shop ─────────
create function shop_create_order(p_name text, p_phone text, p_address text, p_landmark text, p_items jsonb,
  p_amount int, p_zone uuid, p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare v_shop uuid := auth_shop(); v_co uuid; z zones; v_cust uuid; v_cour uuid; v_seq int; v_id uuid; v_tok text;
  v_lat double precision; v_lng double precision;
begin
  if v_shop is null or auth_role() <> 'shop_owner' then raise exception 'forbidden'; end if;
  select company_id into v_co from shops where id = v_shop;
  select * into z from zones where id = p_zone and company_id = v_co;
  if not found then raise exception 'bad_zone'; end if;
  if p_phone !~ '^07[0-9]{9}$' or length(trim(coalesce(p_name,''))) = 0 or length(trim(coalesce(p_address,''))) = 0
     or p_amount is null or p_amount < 0 or p_amount > 50000000
     or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20 then raise exception 'bad_input'; end if;
  if p_lat is not null and (p_lng is null or p_lat not between 29 and 38 or p_lng not between 38 and 49) then raise exception 'outside_iraq'; end if;
  insert into customers(phone, name) values (p_phone, left(trim(p_name), 80))
    on conflict (phone) do update set last_activity = now() returning id into v_cust;
  select c.id into v_cour from couriers c where c.company_id = v_co and c.active
    order by (c.zone_id = z.id) desc nulls last,
             (select count(*) from orders o where o.courier_id = c.id and o.delivery_date = bg_today()
                and o.status in ('created','confirmed','picked_up','at_hub','out_for_delivery','arriving')) asc limit 1;
  select coalesce(max(stop_seq), 0) + 1 into v_seq from orders where courier_id = v_cour and delivery_date = bg_today();
  v_lat := coalesce(p_lat, z.center_lat + (random() - 0.5) * 0.01);
  v_lng := coalesce(p_lng, z.center_lng + (random() - 0.5) * 0.01);
  insert into orders(shop_id, courier_id, customer_id, zone_id, customer_name, items, amount, fee, address_text, landmark, dest_lat, dest_lng, stop_seq)
  values (v_shop, v_cour, v_cust, z.id, left(trim(p_name), 80), p_items, p_amount, z.fee, left(trim(p_address), 200),
          left(trim(coalesce(p_landmark,'')), 160), v_lat, v_lng, v_seq)
  returning id, tracking_token into v_id, v_tok;
  insert into order_events(order_id, status, actor) values (v_id, 'created', 'shop:' || v_shop);
  return jsonb_build_object('id', v_id, 'token', v_tok);
end $$;

create function shop_mark_returned(p_order uuid) returns jsonb language plpgsql security definer set search_path = public as
$$ begin
  update orders set status = 'returned' where id = p_order and shop_id = auth_shop() and status = 'failed';
  if not found then return app_err('not_found'); end if;
  insert into order_events(order_id, status, actor, reason, photo_url)
    values (p_order, 'returned', 'shop:' || auth_shop(), 'returned_to_shop', '/api/photo/picked_up?o=' || p_order);
  return jsonb_build_object('ok', true);
end $$;

-- Lets the courier deliver with photo + GPS instead of the customer's code. Requires a logged reason.
create function shop_allow_override(p_order uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public as
$$ begin
  if length(trim(coalesce(p_reason,''))) < 5 then return app_err('reason_required'); end if;
  update orders set allow_override = true, override_reason = left(trim(p_reason), 200)
    where id = p_order and shop_id = auth_shop() and status in ('out_for_delivery','arriving');
  if not found then return app_err('not_found'); end if;
  insert into audit_log(actor, actor_role, action, order_id) values (auth.uid(), 'shop_owner', 'override_code', p_order);
  return jsonb_build_object('ok', true);
end $$;

create function shop_confirm_settlement(p_courier uuid) returns jsonb language plpgsql security definer set search_path = public as
$$ begin
  update settlements set shop_confirmed = true
    where shop_id = auth_shop() and courier_id = p_courier and day = bg_today() and courier_confirmed;
  if not found then return app_err('courier_not_confirmed'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- How many stops precede each order (shop sees its own orders, admin its company's).
create function orders_ahead(p_ids uuid[]) returns jsonb language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_object_agg(o.id, (
      select count(*) from orders x where x.courier_id = o.courier_id and x.delivery_date = o.delivery_date
        and x.stop_seq < o.stop_seq and x.status in ('confirmed','picked_up','at_hub','out_for_delivery','arriving'))), '{}'::jsonb)
   from orders o join shops s on s.id = o.shop_id
   where o.id = any(p_ids)
     and ((auth_role() = 'shop_owner' and o.shop_id = auth_shop()) or (auth_role() = 'company_admin' and s.company_id = auth_company())) $$;

-- ───────── courier ─────────
create function courier_orders() returns jsonb language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', o.id, 'ref', 'WT-' || upper(left(o.id::text, 6)), 'customer_name', o.customer_name, 'address', o.address_text, 'landmark', o.landmark,
     'lat', o.dest_lat, 'lng', o.dest_lng, 'status', o.status, 'items', o.items, 'amount', o.amount, 'fee', o.fee, 'stop_seq', o.stop_seq,
     'allow_override', o.allow_override, 'shop', s.name, 'cash_collected', o.cash_collected, 'attempts_left', greatest(0, 5 - o.code_attempts),
     'fail_reason', (select e.reason from order_events e where e.order_id = o.id and e.status = 'failed' order by e.ts desc limit 1),
     'window_from', o.window_from, 'window_to', o.window_to) order by o.stop_seq), '[]'::jsonb)
   from orders o join shops s on s.id = o.shop_id
   where o.courier_id = auth_courier() and o.delivery_date = bg_today() $$;

create function courier_action(p_order uuid, p_action text, p_code text default null, p_reason text default null, p_cash int default null,
  p_photo boolean default false, p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as
$$ declare c uuid := auth_courier(); o orders; a text; left_ int;
begin
  if c is null then raise exception 'forbidden'; end if;
  select * into o from orders where id = p_order and courier_id = c for update;
  if not found then return app_err('not_found'); end if;
  a := 'courier:' || c;
  if p_action = 'pickup' then
    if o.status <> 'confirmed' then return app_err('bad_state'); end if;
    if not coalesce(p_photo, false) then return app_err('photo_required'); end if;
    update orders set status = 'picked_up' where id = o.id;
    insert into order_events(order_id,status,actor,photo_url,lat,lng) values (o.id,'picked_up',a,'/api/photo/picked_up?o=' || o.id,p_lat,p_lng);
  elsif p_action = 'hub' then
    if o.status <> 'picked_up' then return app_err('bad_state'); end if;
    update orders set status = 'at_hub' where id = o.id;
    insert into order_events(order_id,status,actor,lat,lng) values (o.id,'at_hub',a,p_lat,p_lng);
  elsif p_action = 'start' then
    if o.status not in ('picked_up','at_hub') then return app_err('bad_state'); end if;
    update orders set status = 'out_for_delivery' where id = o.id;          -- trigger issues the handover code
    insert into order_events(order_id,status,actor,lat,lng) values (o.id,'out_for_delivery',a,p_lat,p_lng);
  elsif p_action = 'arrive' then
    if o.status <> 'out_for_delivery' then return app_err('bad_state'); end if;
    update orders set status = 'arriving' where id = o.id;
    insert into order_events(order_id,status,actor,lat,lng) values (o.id,'arriving',a,p_lat,p_lng);
  elsif p_action = 'deliver' then
    if o.status not in ('out_for_delivery','arriving') then return app_err('bad_state'); end if;
    if p_cash is not null and (p_cash < 0 or p_cash > 50000000) then return app_err('bad_cash'); end if;
    if coalesce(p_code, '') <> '' then
      if o.code_attempts >= 5 then return app_err('locked'); end if;
      if o.handover_expires_at < now() then return app_err('expired'); end if;
      if o.handover_code_hash is distinct from encode(digest(p_code || o.id::text, 'sha256'), 'hex') then
        update orders set code_attempts = code_attempts + 1 where id = o.id;
        left_ := greatest(0, 5 - o.code_attempts - 1);
        return jsonb_build_object('ok', false, 'error', case when left_ = 0 then 'locked' else 'bad_code' end, 'attempts_left', left_);
      end if;
    elsif o.allow_override and coalesce(p_photo, false) and p_lat is not null and p_lng is not null then
      insert into audit_log(actor, actor_role, action, order_id) values (auth.uid(), 'courier', 'deliver_override', o.id);
    else
      return app_err('code_required');
    end if;
    update orders set status = 'delivered', cash_collected = coalesce(p_cash, o.amount + o.fee) where id = o.id;
    insert into order_events(order_id,status,actor,photo_url,lat,lng) values (o.id,'delivered',a,'/api/photo/delivered?o=' || o.id,p_lat,p_lng);
  elsif p_action = 'fail' then
    if o.status not in ('out_for_delivery','arriving') then return app_err('bad_state'); end if;
    if p_reason not in ('no_answer','wrong_address','refused','postponed') then return app_err('bad_reason'); end if;
    update orders set status = 'failed' where id = o.id;
    insert into order_events(order_id,status,actor,reason,lat,lng) values (o.id,'failed',a,p_reason,p_lat,p_lng);
  else
    return app_err('unknown_action');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- GPS is stored ONLY for orders that are currently out for delivery.
create function courier_ping(p_lat double precision, p_lng double precision) returns jsonb language plpgsql security definer set search_path = public as
$$ declare c uuid := auth_courier(); n int;
begin
  if c is null then raise exception 'forbidden'; end if;
  if p_lat not between 29 and 38 or p_lng not between 38 and 49 then raise exception 'outside_iraq'; end if;
  insert into courier_locations(courier_id, order_id, lat, lng)
    select c, id, p_lat, p_lng from orders where courier_id = c and status in ('out_for_delivery','arriving');
  get diagnostics n = row_count;
  return jsonb_build_object('stored', n > 0);
end $$;

-- Courier reports cash handed to each shop (allocated in order). The platform only records it.
create function courier_handover(p_amount int) returns jsonb language plpgsql security definer set search_path = public as
$$ declare c uuid := auth_courier(); r record; rest int := p_amount; give int;
begin
  if c is null then raise exception 'forbidden'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 500000000 then return app_err('bad_amount'); end if;
  for r in select shop_id, coalesce(sum(cash_collected), 0)::int due, count(*)::int n from orders
           where courier_id = c and status = 'delivered' and delivery_date = bg_today() group by shop_id loop
    give := least(r.due, rest); rest := rest - give;
    insert into settlements(shop_id, courier_id, day, delivered_count, cash_collected, cash_handed_over, courier_confirmed, shop_confirmed)
      values (r.shop_id, c, bg_today(), r.n, r.due, give, true, false)
      on conflict (shop_id, courier_id, day) do update set delivered_count = excluded.delivered_count,
        cash_collected = excluded.cash_collected, cash_handed_over = excluded.cash_handed_over, courier_confirmed = true, shop_confirmed = false;
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- The customer's phone is never sent to the courier's screen; the call button resolves it server-side.
create function courier_call_target(p_order uuid) returns text language plpgsql security definer set search_path = public as
$$ declare p text;
begin
  select cu.phone into p from orders o join customers cu on cu.id = o.customer_id
   where o.id = p_order and o.courier_id = auth_courier() and o.status in ('out_for_delivery','arriving');
  if p is not null then insert into audit_log(actor, actor_role, action, order_id) values (auth.uid(), 'courier', 'call_customer', p_order); end if;
  return p;
end $$;

-- ───────── grants ─────────
revoke execute on function app_err(text), shop_create_order(text,text,text,text,jsonb,int,uuid,double precision,double precision),
  shop_mark_returned(uuid), shop_allow_override(uuid,text), shop_confirm_settlement(uuid), orders_ahead(uuid[]), courier_orders(),
  courier_action(uuid,text,text,text,int,boolean,double precision,double precision), courier_ping(double precision,double precision),
  courier_handover(int), courier_call_target(uuid) from public, anon;
grant execute on function shop_create_order(text,text,text,text,jsonb,int,uuid,double precision,double precision),
  shop_mark_returned(uuid), shop_allow_override(uuid,text), shop_confirm_settlement(uuid), orders_ahead(uuid[]), courier_orders(),
  courier_action(uuid,text,text,text,int,boolean,double precision,double precision), courier_ping(double precision,double precision),
  courier_handover(int), courier_call_target(uuid) to authenticated;
