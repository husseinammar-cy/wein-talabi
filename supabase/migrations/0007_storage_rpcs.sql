-- 0007: proof photos + customer voice notes (the DB side; buckets and storage policies are in 0008).
-- Photos are no longer a boolean flag: the courier uploads a JPEG to Storage first, then the action RPC
-- verifies that exact object exists and belongs to THIS order before it records it.

-- ── helpers used by the RPCs and by the storage policies ──────────────────────
create function proof_ok(p_order uuid, p_path text) returns boolean language sql stable security definer set search_path = public as
$$ select p_path is not null and p_path ~ '^[0-9a-f-]{36}/(pickup|delivery)-[0-9a-f]{16}\.jpg$' and split_part(p_path,'/',1) = p_order::text
          and exists (select 1 from storage.objects where bucket_id = 'proofs' and name = p_path) $$;

create function proof_upload_ok(p_name text) returns boolean language sql stable security definer set search_path = public as
$$ select p_name ~ '^[0-9a-f-]{36}/(pickup|delivery)-[0-9a-f]{16}\.jpg$'
      and exists (select 1 from orders o where o.id::text = split_part(p_name,'/',1) and o.courier_id = auth_courier()
                  and o.status in ('confirmed','picked_up','at_hub','out_for_delivery','arriving')) $$;

create table voice_slots (
  path text primary key,
  order_id uuid not null references orders(id) on delete cascade,
  expires_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now());
alter table voice_slots enable row level security;
revoke all on voice_slots from anon, authenticated;       -- reachable only through the functions below

create function voice_upload_ok(p_name text) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from voice_slots s where s.path = p_name and not s.used and s.expires_at > now()) $$;

create function voice_read_ok(p_name text) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from orders o where o.id::text = split_part(p_name,'/',1)
                  and (o.courier_id = auth_courier() or o.shop_id = auth_shop())) $$;

-- ── customer voice note: reserve a one-time upload slot, upload, then confirm ──
create function customer_voice_slot(p_token text, p_ext text) returns text language plpgsql security definer set search_path = public, extensions as
$$ declare o orders; v text;
begin
  if p_token !~ '^[0-9a-f]{48}$' or p_ext not in ('webm','ogg','m4a','mp3') then return null; end if;
  select * into o from orders where tracking_token = p_token;
  if not found or o.status in ('out_for_delivery','arriving','delivered','returned') then return null; end if;
  if (select count(*) from voice_slots where order_id = o.id and created_at > now() - interval '10 minutes') >= 5 then raise exception 'too_many'; end if;
  v := o.id || '/' || encode(gen_random_bytes(12), 'hex') || '.' || p_ext;
  insert into voice_slots(path, order_id, expires_at) values (v, o.id, now() + interval '10 minutes');
  return v;
end $$;

create function customer_voice_done(p_token text, p_path text) returns jsonb language plpgsql security definer set search_path = public as
$$ declare o orders; s voice_slots;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into o from orders where tracking_token = p_token for update;
  if not found then return null; end if;
  select * into s from voice_slots where path = p_path and order_id = o.id and not used and expires_at > now() - interval '5 minutes' for update;
  if not found or not exists (select 1 from storage.objects where bucket_id = 'voice' and name = p_path) then raise exception 'cannot_update'; end if;
  update voice_slots set used = true where path = p_path;
  update orders set voice_note_url = p_path where id = o.id;
  insert into audit_log(actor_role, action, order_id, customer_id) values ('customer', 'voice_note', o.id, o.customer_id);
  return get_public_order(p_token);
end $$;

-- ── courier: photo is now a verified storage path ─────────────────────────────
drop function courier_action(uuid,text,text,text,int,boolean,double precision,double precision);
create function courier_action(p_order uuid, p_action text, p_code text default null, p_reason text default null, p_cash int default null,
  p_photo_path text default null, p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as
$$ declare c uuid := auth_courier(); o orders; a text; left_ int; has_photo boolean; purl text;
begin
  if c is null then raise exception 'forbidden'; end if;
  select * into o from orders where id = p_order and courier_id = c for update;
  if not found then return app_err('not_found'); end if;
  a := 'courier:' || c;
  has_photo := p_photo_path is not null and proof_ok(o.id, p_photo_path);
  if p_photo_path is not null and not has_photo then return app_err('bad_photo'); end if;
  purl := case when has_photo then '/storage/v1/object/public/proofs/' || p_photo_path end;
  if p_action = 'pickup' then
    if o.status <> 'confirmed' then return app_err('bad_state'); end if;
    if not has_photo then return app_err('photo_required'); end if;
    update orders set status = 'picked_up' where id = o.id;
    insert into order_events(order_id,status,actor,photo_url,lat,lng) values (o.id,'picked_up',a,purl,p_lat,p_lng);
  elsif p_action = 'hub' then
    if o.status <> 'picked_up' then return app_err('bad_state'); end if;
    update orders set status = 'at_hub' where id = o.id;
    insert into order_events(order_id,status,actor,lat,lng) values (o.id,'at_hub',a,p_lat,p_lng);
  elsif p_action = 'start' then
    if o.status not in ('picked_up','at_hub') then return app_err('bad_state'); end if;
    update orders set status = 'out_for_delivery' where id = o.id;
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
    elsif o.allow_override and has_photo and p_lat is not null and p_lng is not null then
      insert into audit_log(actor, actor_role, action, order_id) values (auth.uid(), 'courier', 'deliver_override', o.id);
    else
      return app_err('code_required');
    end if;
    update orders set status = 'delivered', cash_collected = coalesce(p_cash, o.amount + o.fee) where id = o.id;
    insert into order_events(order_id,status,actor,photo_url,lat,lng) values (o.id,'delivered',a,purl,p_lat,p_lng);
  elsif p_action = 'fail' then
    if o.status not in ('out_for_delivery','arriving') then return app_err('bad_state'); end if;
    if p_reason not in ('no_answer','wrong_address','refused','postponed') then return app_err('bad_reason'); end if;
    update orders set status = 'failed' where id = o.id;
    insert into order_events(order_id,status,actor,reason,photo_url,lat,lng) values (o.id,'failed',a,p_reason,purl,p_lat,p_lng);
  else
    return app_err('unknown_action');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- courier list: tell the app a voice note exists (the audio itself is fetched through a signed URL)
create or replace function courier_orders() returns jsonb language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', o.id, 'ref', 'WT-' || upper(left(o.id::text, 6)), 'customer_name', o.customer_name, 'address', o.address_text, 'landmark', o.landmark,
     'lat', o.dest_lat, 'lng', o.dest_lng, 'status', o.status, 'items', o.items, 'amount', o.amount, 'fee', o.fee, 'stop_seq', o.stop_seq,
     'allow_override', o.allow_override, 'shop', s.name, 'cash_collected', o.cash_collected, 'attempts_left', greatest(0, 5 - o.code_attempts),
     'voice', o.voice_note_url is not null,
     'fail_reason', (select e.reason from order_events e where e.order_id = o.id and e.status = 'failed' order by e.ts desc limit 1),
     'window_from', o.window_from, 'window_to', o.window_to) order by o.stop_seq), '[]'::jsonb)
   from orders o join shops s on s.id = o.shop_id
   where o.courier_id = auth_courier() and o.delivery_date = bg_today() $$;

revoke execute on function proof_ok(uuid,text), proof_upload_ok(text), voice_upload_ok(text), voice_read_ok(text),
  customer_voice_slot(text,text), customer_voice_done(text,text),
  courier_action(uuid,text,text,text,int,text,double precision,double precision) from public;
grant execute on function proof_upload_ok(text), voice_upload_ok(text), voice_read_ok(text) to anon, authenticated;   -- storage policies
grant execute on function customer_voice_slot(text,text), customer_voice_done(text,text) to anon, authenticated;
grant execute on function courier_action(uuid,text,text,text,int,text,double precision,double precision) to authenticated;

-- Supabase grants new functions to anon explicitly, so `from public` alone is not enough:
revoke execute on function proof_ok(uuid,text) from anon, authenticated;
revoke execute on function courier_action(uuid,text,text,text,int,text,double precision,double precision) from anon;
alter function bg_today() set search_path = pg_catalog;
alter function app_err(text) set search_path = pg_catalog;
