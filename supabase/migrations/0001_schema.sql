-- وين طلبي؟ — schema (PostgreSQL / Supabase)
create extension if not exists pgcrypto with schema extensions;

create type order_status as enum (
  'created','confirmed','picked_up','at_hub','out_for_delivery','arriving',
  'delivered','failed','rescheduled','returned'
);
create type user_role as enum ('company_admin','shop_owner','courier');

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  retention_days int not null default 90 check (retention_days between 1 and 3650),
  created_at timestamptz not null default now()
);

create table zones (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  fee int not null check (fee >= 0),                 -- IQD
  avg_min_per_stop numeric not null default 8,
  center_lat double precision, center_lng double precision,
  polygon jsonb
);

create table shops (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  phone text,
  created_at timestamptz not null default now()
);

create table couriers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  phone text not null unique,
  pin_hash text,                                      -- crypt(pin, gen_salt('bf'))
  telegram_chat_id bigint,
  zone_id uuid references zones(id),
  active boolean not null default true
);

-- Links auth.users to a role and the one entity they may touch.
create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role user_role not null,
  company_id uuid references companies(id),
  shop_id uuid references shops(id),
  courier_id uuid references couriers(id)
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  name text not null,
  saved_lat double precision, saved_lng double precision,
  landmark text,
  last_activity timestamptz not null default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  courier_id uuid references couriers(id),
  customer_id uuid not null references customers(id),
  zone_id uuid references zones(id),
  tracking_token text not null unique
    default encode(extensions.gen_random_bytes(24), 'hex'),   -- 192-bit
  status order_status not null default 'created',
  items jsonb not null default '[]',
  amount int not null check (amount >= 0),            -- IQD, goods
  fee int not null default 0 check (fee >= 0),
  payment_method text not null default 'cod',
  address_text text not null,
  landmark text,
  dest_lat double precision, dest_lng double precision,
  voice_note_url text,
  delivery_date date not null default current_date,
  window_from timestamptz, window_to timestamptz,     -- reschedule window
  stop_seq int,                                       -- suggested route order
  eta_from timestamptz, eta_to timestamptz,
  handover_code_hash text,
  handover_expires_at timestamptz,
  code_attempts int not null default 0,
  override_reason text,
  cash_collected int,
  created_at timestamptz not null default now()
);
create index on orders (shop_id, created_at desc);
create index on orders (courier_id, delivery_date);

-- Append-only timeline.
create table order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete cascade,
  status order_status not null,
  actor text not null,                                -- 'shop:<id>' | 'courier:<id>' | 'customer' | 'system'
  photo_url text,
  lat double precision, lng double precision,
  reason text,
  ts timestamptz not null default now()
);
create index on order_events (order_id, ts);

create table courier_locations (
  id bigint generated always as identity primary key,
  courier_id uuid not null references couriers(id),
  order_id uuid not null references orders(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  ts timestamptz not null default now()
);
create index on courier_locations (order_id, ts desc);

create table settlements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  courier_id uuid not null references couriers(id),
  day date not null,
  delivered_count int not null default 0,
  cash_collected int not null default 0,
  cash_handed_over int not null default 0,
  courier_confirmed boolean not null default false,
  shop_confirmed boolean not null default false,
  unique (shop_id, courier_id, day)
);

create table audit_log (
  id bigint generated always as identity primary key,
  actor uuid,
  actor_role text,
  action text not null,                               -- 'view_customer', 'override_code', ...
  order_id uuid,
  customer_id uuid,
  ts timestamptz not null default now()
);

-- Server-only secret used to derive the 4-digit handover code. No grants to API roles.
create table app_secrets (k text primary key, v text not null);
insert into app_secrets values ('handover', encode(extensions.gen_random_bytes(32),'hex'))
  on conflict do nothing;

-- ───────────── helpers ─────────────
create function auth_role() returns user_role language sql stable security definer set search_path = public as
$$ select role from profiles where user_id = auth.uid() $$;
create function auth_company() returns uuid language sql stable security definer set search_path = public as
$$ select company_id from profiles where user_id = auth.uid() $$;
create function auth_shop() returns uuid language sql stable security definer set search_path = public as
$$ select shop_id from profiles where user_id = auth.uid() $$;
create function auth_courier() returns uuid language sql stable security definer set search_path = public as
$$ select courier_id from profiles where user_id = auth.uid() $$;

-- order_events: append-only (even for service role through API)
create function forbid_mutation() returns trigger language plpgsql as
$$ begin raise exception 'order_events is append-only'; end $$;
create trigger order_events_immutable before update or delete on order_events
  for each row execute function forbid_mutation();

-- ───────────── handover code ─────────────
-- Deterministic 4-digit code (so the customer page can display it) while only the hash is stored.
create function derive_code(p_order uuid) returns text language sql stable security definer
  set search_path = public, extensions as
$$ select lpad((('x' || substr(encode(hmac(p_order::text, (select v from app_secrets where k='handover'), 'sha256'),'hex'),1,8))::bit(32)::bigint % 10000)::text, 4, '0') $$;

create function issue_handover_code(p_order uuid) returns void language plpgsql security definer
  set search_path = public, extensions as
$$ begin
  update orders set handover_code_hash = encode(digest(derive_code(p_order) || p_order::text,'sha256'),'hex'),
                    handover_expires_at = now() + interval '12 hours', code_attempts = 0
  where id = p_order;
end $$;

-- Courier submits the code. Max 5 attempts, expires.
create function verify_handover(p_order uuid, p_code text) returns boolean language plpgsql security definer
  set search_path = public, extensions as
$$ declare o orders; ok boolean;
begin
  select * into o from orders where id = p_order and courier_id = auth_courier() for update;
  if not found then raise exception 'not your order'; end if;
  if o.code_attempts >= 5 then raise exception 'locked'; end if;
  if o.handover_expires_at < now() then raise exception 'expired'; end if;
  ok := o.handover_code_hash = encode(digest(p_code || p_order::text,'sha256'),'hex');
  if ok then
    update orders set status='delivered' where id=p_order;
    insert into order_events(order_id,status,actor) values (p_order,'delivered','courier:'||o.courier_id);
  else
    update orders set code_attempts = code_attempts + 1 where id = p_order;
  end if;
  return ok;
end $$;

-- Shop override: requires a reason and is logged.
create function shop_override_delivery(p_order uuid, p_reason text) returns void language plpgsql security definer
  set search_path = public as
$$ begin
  if length(coalesce(p_reason,'')) < 5 then raise exception 'reason required'; end if;
  update orders set status='delivered', override_reason=p_reason where id=p_order and shop_id=auth_shop();
  if not found then raise exception 'not your order'; end if;
  insert into order_events(order_id,status,actor,reason) values (p_order,'delivered','shop:'||auth_shop(),p_reason);
  insert into audit_log(actor,actor_role,action,order_id) values (auth.uid(),'shop_owner','override_code',p_order);
end $$;

-- ───────────── public tracking (token only, minimum fields) ─────────────
create function get_public_order(p_token text) returns jsonb language plpgsql security definer
  set search_path = public as
$$ declare o orders; s shops; c couriers; cu customers; loc courier_locations; ahead int; res jsonb;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into o from orders where tracking_token = p_token;
  if not found then return null; end if;
  select * into s from shops where id = o.shop_id;
  select * into cu from customers where id = o.customer_id;
  if o.courier_id is not null then select * into c from couriers where id = o.courier_id; end if;
  if o.status in ('out_for_delivery','arriving') then
    select * into loc from courier_locations where order_id = o.id order by ts desc limit 1;
    select count(*) into ahead from orders x
      where x.courier_id = o.courier_id and x.delivery_date = o.delivery_date
        and x.stop_seq < o.stop_seq and x.status in ('picked_up','at_hub','out_for_delivery');
  end if;
  insert into audit_log(actor_role,action,order_id,customer_id) values ('public','view_customer',o.id,o.customer_id);
  res := jsonb_build_object(
    'status', o.status, 'shop', s.name, 'items', o.items, 'amount', o.amount, 'fee', o.fee,
    'payment', o.payment_method, 'eta_from', o.eta_from, 'eta_to', o.eta_to,
    'dest', jsonb_build_object('lat', o.dest_lat, 'lng', o.dest_lng, 'landmark', o.landmark),
    'courier_name', c.name,
    'courier', case when loc.id is not null then jsonb_build_object('lat',loc.lat,'lng',loc.lng) end,
    'stops_before', ahead,
    'code', case when o.status in ('out_for_delivery','arriving') then derive_code(o.id) end,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('status',e.status,'ts',e.ts,'photo',e.photo_url,'reason',e.reason) order by e.ts),'[]')
               from order_events e where e.order_id = o.id));
  return res;
end $$;
grant execute on function get_public_order(text) to anon, authenticated;

-- ───────────── retention ─────────────
create function purge_old_customer_data() returns int language plpgsql security definer
  set search_path = public as
$$ declare n int; d int;
begin
  select min(retention_days) into d from companies;
  update orders set address_text='[deleted]', landmark=null, dest_lat=null, dest_lng=null, voice_note_url=null
    where created_at < now() - make_interval(days => coalesce(d,90)) and address_text <> '[deleted]';
  get diagnostics n = row_count;
  update customers set saved_lat=null, saved_lng=null, landmark=null
    where last_activity < now() - make_interval(days => coalesce(d,90));
  delete from courier_locations where ts < now() - interval '2 days';
  return n;
end $$;
-- schedule daily with pg_cron:  select cron.schedule('retention','0 3 * * *','select purge_old_customer_data()');
