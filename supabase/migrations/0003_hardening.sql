-- Internal functions must not be callable from the API (they bypass RLS or reset counters).
revoke execute on function derive_code(uuid)            from public, anon, authenticated;
revoke execute on function issue_handover_code(uuid)    from public, anon, authenticated;
revoke execute on function purge_old_customer_data()    from public, anon, authenticated;
revoke execute on function forbid_mutation()            from public, anon, authenticated;
revoke execute on function verify_handover(uuid,text)   from public, anon;
revoke execute on function shop_override_delivery(uuid,text) from public, anon;
grant  execute on function verify_handover(uuid,text), shop_override_delivery(uuid,text) to authenticated;
-- RLS policies call these as the signed-in user:
revoke execute on function auth_role(), auth_company(), auth_shop(), auth_courier() from public, anon;
grant  execute on function auth_role(), auth_company(), auth_shop(), auth_courier() to authenticated;

-- The 4-digit handover code is issued automatically when an order goes out for delivery.
create function orders_issue_code() returns trigger language plpgsql security definer
  set search_path = public, extensions as
$$ begin
  if new.status = 'out_for_delivery' and old.status is distinct from 'out_for_delivery' then
    new.handover_code_hash := encode(digest(derive_code(new.id) || new.id::text, 'sha256'), 'hex');
    new.handover_expires_at := now() + interval '12 hours';
    new.code_attempts := 0;
  end if;
  return new;
end $$;
revoke execute on function orders_issue_code() from public, anon, authenticated;
create trigger orders_issue_code before update of status on orders
  for each row execute function orders_issue_code();

-- Courier GPS: keep only what's needed (also pruned by purge_old_customer_data()).
create index if not exists courier_locations_ts on courier_locations (ts);
