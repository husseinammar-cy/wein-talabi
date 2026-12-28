-- 0011: company admin manages staff from the app (no dashboard / service-role key needed).
-- Creates GoTrue-compatible rows in auth.users (bcrypt via pgcrypto, same format GoTrue verifies).
-- Courier login = phone + 6-digit PIN (email is derived: <phone>@courier.example.com); shop login = email + password (>= 10 chars).

create function admin_staff_list() returns jsonb language sql stable security definer set search_path = public, auth as
$$ select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'role', p.role, 'login', case when p.role = 'courier' then c.phone else u.email end,
      'name', coalesce(c.name, s.name), 'shop_id', p.shop_id, 'courier_id', p.courier_id, 'zone_id', c.zone_id,
      'active', coalesce(u.banned_until is null or u.banned_until < now(), true)) order by p.role, coalesce(c.name, s.name)), '[]'::jsonb)
   from profiles p join auth.users u on u.id = p.user_id
   left join couriers c on c.id = p.courier_id left join shops s on s.id = p.shop_id
   where auth_role() = 'company_admin' and p.company_id = auth_company() and p.role in ('shop_owner','courier') $$;

create function admin_create_staff(p_role text, p_login text, p_secret text, p_name text, p_zone uuid default null) returns jsonb
language plpgsql security definer set search_path = public, auth, extensions as
$$ declare co uuid := auth_company(); uid uuid := gen_random_uuid(); em text; v_shop uuid; v_cour uuid;
begin
  if auth_role() <> 'company_admin' or co is null then raise exception 'forbidden'; end if;
  p_name := left(trim(coalesce(p_name,'')), 80);
  if p_name = '' then return app_err('bad_input'); end if;
  if p_role = 'shop_owner' then
    em := lower(trim(p_login));
    if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(coalesce(p_secret,'')) < 10 then return app_err('bad_input'); end if;
  elsif p_role = 'courier' then
    em := trim(p_login) || '@courier.example.com';
    if trim(p_login) !~ '^07[0-9]{9}$' or coalesce(p_secret,'') !~ '^[0-9]{6}$' then return app_err('bad_input'); end if;
    if p_zone is not null and not exists (select 1 from zones where id = p_zone and company_id = co) then return app_err('bad_zone'); end if;
  else return app_err('bad_input'); end if;
  if exists (select 1 from auth.users where email = em) then return app_err('exists'); end if;
  if p_role = 'shop_owner' then
    insert into shops(company_id, name) values (co, p_name) returning id into v_shop;
  else
    insert into couriers(company_id, name, phone, zone_id) values (co, p_name, trim(p_login), p_zone) returning id into v_cour;
  end if;
  insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
    values ('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',em,crypt(p_secret, gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');
  insert into auth.identities(provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true), 'email', now(), now(), now());
  insert into profiles(user_id, role, company_id, shop_id, courier_id) values (uid, p_role::user_role, co, v_shop, v_cour);
  insert into audit_log(actor, actor_role, action) values (auth.uid(), 'company_admin', 'staff_create:' || p_role);
  return jsonb_build_object('ok', true, 'user_id', uid);
exception when unique_violation then return app_err('exists');
end $$;

create function admin_reset_secret(p_user uuid, p_secret text) returns jsonb language plpgsql security definer set search_path = public, auth, extensions as
$$ declare r user_role;
begin
  if auth_role() <> 'company_admin' then raise exception 'forbidden'; end if;
  select role into r from profiles where user_id = p_user and company_id = auth_company() and role in ('shop_owner','courier');
  if not found then return app_err('not_found'); end if;
  if (r = 'courier' and coalesce(p_secret,'') !~ '^[0-9]{6}$') or (r = 'shop_owner' and length(coalesce(p_secret,'')) < 10) then return app_err('bad_input'); end if;
  update auth.users set encrypted_password = crypt(p_secret, gen_salt('bf')), updated_at = now() where id = p_user;
  delete from auth.refresh_tokens where user_id = p_user::text;          -- sign the old sessions out
  insert into audit_log(actor, actor_role, action) values (auth.uid(), 'company_admin', 'staff_reset_secret');
  return jsonb_build_object('ok', true);
end $$;

create function admin_set_active(p_user uuid, p_active boolean) returns jsonb language plpgsql security definer set search_path = public, auth as
$$ declare p profiles;
begin
  if auth_role() <> 'company_admin' then raise exception 'forbidden'; end if;
  select * into p from profiles where user_id = p_user and company_id = auth_company() and role in ('shop_owner','courier');
  if not found then return app_err('not_found'); end if;
  update auth.users set banned_until = case when p_active then null else 'infinity'::timestamptz end where id = p_user;
  if p.courier_id is not null then update couriers set active = p_active where id = p.courier_id; end if;
  if not p_active then delete from auth.refresh_tokens where user_id = p_user::text; end if;
  insert into audit_log(actor, actor_role, action) values (auth.uid(), 'company_admin', case when p_active then 'staff_enable' else 'staff_disable' end);
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function admin_staff_list(), admin_create_staff(text,text,text,text,uuid), admin_reset_secret(uuid,text), admin_set_active(uuid,boolean) from public, anon;
grant execute on function admin_staff_list(), admin_create_staff(text,text,text,text,uuid), admin_reset_secret(uuid,text), admin_set_active(uuid,boolean) to authenticated;
