-- PRODUCTION BOOTSTRAP — run ONCE in the Supabase SQL editor of a fresh project, after migrations 0001…0011.
-- 1) EDIT the four values below.  2) Run.  3) Log in at /admin with the email + password you chose,
--    then add shops and couriers from the "الموظفون" section (no more SQL needed).
do $$
declare
  v_company  text := 'اسم شركة التوصيل';                 -- ← edit
  v_email    text := 'admin@your-domain.com';             -- ← edit (admin login)
  v_password text := 'CHANGE-ME-to-a-long-password';      -- ← edit (>= 10 chars)
  v_job      text := 'PASTE-THE-SAME-VALUE-AS-JOB_SECRET-IN-YOUR-ENV';   -- ← edit (>= 16 chars; use e.g. `openssl rand -hex 24`)
  co uuid; uid uuid := gen_random_uuid();
begin
  if length(v_password) < 10 or v_email like '%your-domain.com' or v_job like 'PASTE%' or length(v_job) < 16 then raise exception 'edit the values at the top first'; end if;
  insert into companies(name) values (v_company) returning id into co;
  insert into zones(company_id, name, fee, center_lat, center_lng) values
    (co,'الكرادة',3500,33.3128,44.4290),(co,'المنصور',4000,33.3180,44.3480),(co,'الكاظمية',4000,33.3800,44.3400),
    (co,'الأعظمية',4000,33.3650,44.3700),(co,'زيونة',3500,33.3300,44.4600),(co,'الدورة',5000,33.2400,44.4000);   -- edit zones/fees later from /admin
  insert into app_secrets(k, v) values ('job', v_job) on conflict (k) do update set v = excluded.v;
  insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
    values ('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',lower(v_email),extensions.crypt(v_password, extensions.gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');
  insert into auth.identities(provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', lower(v_email), 'email_verified', true), 'email', now(), now(), now());
  insert into profiles(user_id, role, company_id) values (uid, 'company_admin', co);
end $$;
