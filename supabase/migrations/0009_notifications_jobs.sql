-- 0009: customer notification queue + background-job RPCs.
-- Jobs run from the app server (Vercel Cron / after-response hooks) with NO service-role key: they call RPCs that
-- require a shared job secret stored in app_secrets ('job'). Rotate it with:  update app_secrets set v='…' where k='job';

create table notifications (
  id bigserial primary key,
  order_id uuid not null references orders(id) on delete cascade,
  trigger text not null,                         -- created | picked_up | out_for_delivery | three_away | arriving | delivered | failed | rescheduled
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','expired')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on notifications (status, created_at);
alter table notifications enable row level security;
revoke all on notifications from anon, authenticated;
grant select on notifications to authenticated;
create policy notif_shop on notifications for select to authenticated
  using (exists (select 1 from orders o where o.id = notifications.order_id and (o.shop_id = auth_shop()
         or (auth_role() = 'company_admin' and exists (select 1 from shops s where s.id = o.shop_id and s.company_id = auth_company())))));

create table file_purge_queue (bucket text not null, path text not null, queued_at timestamptz not null default now(), primary key (bucket, path));
alter table file_purge_queue enable row level security;
revoke all on file_purge_queue from anon, authenticated;

-- ── enqueue on status changes (internal: runs inside the orders UPDATE trigger) ──
create function notify_three_away(p_courier uuid, p_day date) returns void language plpgsql security definer set search_path = public as
$$ begin
  insert into notifications(order_id, trigger)
  select x.id, 'three_away' from (
    select o.id, (select count(*) from orders y where y.courier_id = o.courier_id and y.delivery_date = o.delivery_date
                   and y.stop_seq < o.stop_seq and y.status in ('confirmed','picked_up','at_hub','out_for_delivery','arriving')) as ahead
      from orders o where o.courier_id = p_courier and o.delivery_date = p_day
       and o.status in ('picked_up','at_hub','out_for_delivery')) x
  where x.ahead between 1 and 3 and not exists (select 1 from notifications n where n.order_id = x.id and n.trigger = 'three_away');
end $$;

create function orders_notify() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.status in ('picked_up','out_for_delivery','arriving','delivered','failed','rescheduled') then   -- 'confirmed' is the customer's own action
    insert into notifications(order_id, trigger) values (new.id, new.status::text);
  end if;
  if new.courier_id is not null and new.status in ('picked_up','out_for_delivery','delivered','failed') then
    perform notify_three_away(new.courier_id, new.delivery_date);
  end if;
  return new;
end $$;
create function orders_notify_created() returns trigger language plpgsql security definer set search_path = public as
$$ begin insert into notifications(order_id, trigger) values (new.id, 'created'); return new; end $$;
create trigger orders_notify_created_trg after insert on orders for each row execute function orders_notify_created();
create trigger orders_notify_trg after update of status on orders for each row when (old.status is distinct from new.status) execute function orders_notify();

-- ── job RPCs (secret-guarded) ──
create function job_ok(p_secret text) returns boolean language sql stable security definer set search_path = public as
$$ select p_secret is not null and length(p_secret) >= 16 and p_secret = (select v from app_secrets where k = 'job') $$;

-- Claim up to p_limit pending notifications (stale 'sending' rows are retried; >1 day old are expired).
create function job_notifications_claim(p_secret text, p_limit int default 20) returns jsonb language plpgsql security definer set search_path = public as
$$ declare r jsonb;
begin
  if not job_ok(p_secret) then raise exception 'forbidden'; end if;
  update notifications set status = 'expired' where status in ('pending','sending') and created_at < now() - interval '1 day';
  with c as (
    select id from notifications where (status = 'pending' or (status = 'sending' and created_at < now() - interval '5 minutes')) and attempts < 4
    order by id limit least(greatest(p_limit,1),100) for update skip locked),
  u as (update notifications n set status = 'sending', attempts = n.attempts + 1 from c where n.id = c.id returning n.*)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.id, 'trigger', u.trigger, 'phone', cu.phone, 'token', o.tracking_token, 'name', o.customer_name, 'shop', s.name,
      'fail_reason', (select e.reason from order_events e where e.order_id = o.id and e.status = 'failed' order by e.ts desc limit 1)
    ) order by u.id), '[]'::jsonb) into r
  from u join orders o on o.id = u.order_id join customers cu on cu.id = o.customer_id join shops s on s.id = o.shop_id;
  return r;
end $$;

create function job_notification_done(p_secret text, p_id bigint, p_ok boolean, p_error text default null) returns void language plpgsql security definer set search_path = public as
$$ begin
  if not job_ok(p_secret) then raise exception 'forbidden'; end if;
  update notifications set status = case when p_ok then 'sent' when attempts >= 4 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end, last_error = left(p_error, 300) where id = p_id;
end $$;

-- Retention: queue the storage objects of expired orders, then scrub the rows.
create function job_purge_internal() returns int language plpgsql security definer set search_path = public as
$$ declare d int; n int;
begin
  select coalesce(min(retention_days), 90) into d from companies;
  insert into file_purge_queue(bucket, path)
    select 'voice', o.voice_note_url from orders o where o.created_at < now() - make_interval(days => d) and o.voice_note_url is not null
    union
    select 'proofs', regexp_replace(e.photo_url, '^/storage/v1/object/public/proofs/', '') from order_events e join orders o on o.id = e.order_id
      where o.created_at < now() - make_interval(days => d) and e.photo_url like '/storage/v1/object/public/proofs/%'
    on conflict do nothing;
  n := purge_old_customer_data();
  delete from voice_slots where expires_at < now() - interval '1 day';
  delete from notifications where created_at < now() - interval '30 days';
  return n;
end $$;
create function job_purge(p_secret text) returns int language plpgsql security definer set search_path = public as
$$ begin if not job_ok(p_secret) then raise exception 'forbidden'; end if; return job_purge_internal(); end $$;

create function job_files_claim(p_secret text, p_limit int default 100) returns jsonb language plpgsql security definer set search_path = public as
$$ begin
  if not job_ok(p_secret) then raise exception 'forbidden'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]'::jsonb) from (select * from file_purge_queue order by queued_at limit least(greatest(p_limit,1),500)) q);
end $$;
create function job_files_done(p_secret text, p_bucket text, p_paths text[]) returns void language plpgsql security definer set search_path = public as
$$ begin
  if not job_ok(p_secret) then raise exception 'forbidden'; end if;
  delete from file_purge_queue where bucket = p_bucket and path = any(p_paths);
end $$;

revoke execute on function notify_three_away(uuid,date), orders_notify(), orders_notify_created(), job_ok(text), job_purge_internal(),
  job_notifications_claim(text,int), job_notification_done(text,bigint,boolean,text), job_purge(text), job_files_claim(text,int), job_files_done(text,text,text[]) from public, anon, authenticated;
grant execute on function job_notifications_claim(text,int), job_notification_done(text,bigint,boolean,text), job_purge(text), job_files_claim(text,int), job_files_done(text,text,text[]) to anon;
