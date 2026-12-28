-- Phone of the courier for the in-page call button: only while the order is out for delivery, only via token.
create function customer_call_target(p_token text) returns text language plpgsql security definer set search_path = public as
$$ declare p text;
begin
  if p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select c.phone into p from orders o join couriers c on c.id = o.courier_id
   where o.tracking_token = p_token and o.status in ('out_for_delivery','arriving');
  return p;
end $$;
revoke execute on function customer_call_target(text) from public;
grant execute on function customer_call_target(text) to anon, authenticated;
