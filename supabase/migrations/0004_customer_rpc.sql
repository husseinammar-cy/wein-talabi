-- Customer actions by unguessable token only (no login, no table access for anon).
alter function forbid_mutation() set search_path = public;

create or replace function get_public_order(p_token text) returns jsonb language plpgsql security definer
  set search_path = public as
$$ declare o orders; s shops; c couriers; loc courier_locations; ahead int := 0; live boolean; fail_reason text; res jsonb;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into o from orders where tracking_token = p_token;
  if not found then return null; end if;
  select * into s from shops where id = o.shop_id;
  live := o.status in ('out_for_delivery','arriving');
  if live then
    select * into c from couriers where id = o.courier_id;                         -- name only while live
    select * into loc from courier_locations where order_id = o.id order by ts desc limit 1;
  end if;
  if o.status in ('confirmed','picked_up','at_hub','out_for_delivery','arriving') and o.courier_id is not null then
    select count(*) into ahead from orders x
      where x.courier_id = o.courier_id and x.delivery_date = o.delivery_date
        and x.stop_seq < o.stop_seq and x.status in ('confirmed','picked_up','at_hub','out_for_delivery','arriving');
  end if;
  select reason into fail_reason from order_events where order_id = o.id and status = 'failed' order by ts desc limit 1;
  -- audit: one row per order per 10 minutes (not per poll)
  if not exists (select 1 from audit_log where order_id = o.id and action = 'view_customer' and ts > now() - interval '10 minutes') then
    insert into audit_log(actor_role,action,order_id,customer_id) values ('public','view_customer',o.id,o.customer_id);
  end if;
  res := jsonb_build_object(
    'ref', upper(left(o.id::text, 8)), 'status', o.status, 'shop', s.name, 'items', o.items, 'amount', o.amount, 'fee', o.fee,
    'payment', o.payment_method, 'eta_from', o.eta_from, 'eta_to', o.eta_to,
    'window_from', o.window_from, 'window_to', o.window_to, 'fail_reason', fail_reason,
    'dest', jsonb_build_object('lat', o.dest_lat, 'lng', o.dest_lng, 'landmark', o.landmark),
    'courier_name', case when live then c.name end,
    'courier', case when live and loc.id is not null then jsonb_build_object('lat',loc.lat,'lng',loc.lng) end,
    'stops_before', ahead, 'voice', o.voice_note_url is not null,
    'code', case when live then derive_code(o.id) end,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('status',e.status,'ts',e.ts,'photo',e.photo_url,'reason',e.reason) order by e.ts),'[]'::jsonb)
               from order_events e where e.order_id = o.id));
  return res;
end $$;

create function customer_confirm(p_token text) returns jsonb language plpgsql security definer set search_path = public as
$$ declare o orders;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into o from orders where tracking_token = p_token for update;
  if not found then return null; end if;
  if o.status <> 'created' then raise exception 'cannot_confirm'; end if;
  update orders set status = 'confirmed' where id = o.id;
  insert into order_events(order_id,status,actor) values (o.id,'confirmed','customer');
  return get_public_order(p_token);
end $$;

create function customer_reschedule(p_token text, p_from timestamptz, p_to timestamptz) returns jsonb
  language plpgsql security definer set search_path = public as
$$ declare o orders;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into o from orders where tracking_token = p_token for update;
  if not found then return null; end if;
  if o.status in ('out_for_delivery','arriving','delivered','returned') then raise exception 'cannot_reschedule'; end if;
  if p_to <= p_from or p_to - p_from > interval '8 hours' or p_from < now() - interval '1 minute' or p_from > now() + interval '7 days' then
    raise exception 'bad_window'; end if;
  update orders set status='rescheduled', window_from=p_from, window_to=p_to,
         delivery_date = (p_from at time zone 'Asia/Baghdad')::date where id = o.id;
  insert into order_events(order_id,status,actor,reason) values (o.id,'rescheduled','customer','customer_window');
  return get_public_order(p_token);
end $$;

create function customer_update_pin(p_token text, p_lat double precision, p_lng double precision, p_landmark text) returns jsonb
  language plpgsql security definer set search_path = public as
$$ declare o orders;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  if p_lat not between 29 and 38 or p_lng not between 38 and 49 then raise exception 'outside_iraq'; end if;
  select * into o from orders where tracking_token = p_token for update;
  if not found then return null; end if;
  if o.status in ('out_for_delivery','arriving','delivered','returned') then raise exception 'cannot_update'; end if;
  update orders set dest_lat = p_lat, dest_lng = p_lng, landmark = coalesce(nullif(left(trim(p_landmark),160),''), landmark) where id = o.id;
  insert into audit_log(actor_role,action,order_id,customer_id) values ('customer','update_pin',o.id,o.customer_id);
  return get_public_order(p_token);
end $$;

revoke execute on function get_public_order(text), customer_confirm(text), customer_reschedule(text,timestamptz,timestamptz),
  customer_update_pin(text,double precision,double precision,text) from public;
grant execute on function get_public_order(text), customer_confirm(text), customer_reschedule(text,timestamptz,timestamptz),
  customer_update_pin(text,double precision,double precision,text) to anon, authenticated;
