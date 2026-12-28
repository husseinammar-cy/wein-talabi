-- RLS proof: one shop can never read another shop's orders.
-- Run with: supabase test db   (pgTAP)
begin;
select plan(8);

insert into companies(id,name) values ('00000000-0000-0000-0000-0000000000c1','Co');
insert into shops(id,company_id,name) values
  ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-0000000000c1','Shop A'),
  ('00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-0000000000c1','Shop B');
insert into auth.users(id,email) values
  ('00000000-0000-0000-0000-0000000000aa','a@x.com'),
  ('00000000-0000-0000-0000-0000000000bb','b@x.com');
insert into profiles(user_id,role,company_id,shop_id) values
  ('00000000-0000-0000-0000-0000000000aa','shop_owner','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-00000000a001'),
  ('00000000-0000-0000-0000-0000000000bb','shop_owner','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-00000000b002');
insert into customers(id,phone,name) values ('00000000-0000-0000-0000-00000000cc01','07700000000','زبون');
insert into orders(id,shop_id,customer_id,amount,address_text) values
  ('00000000-0000-0000-0000-0000000a0a01','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000cc01',1000,'x'),
  ('00000000-0000-0000-0000-0000000b0b01','00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000cc01',2000,'y');

-- act as shop A
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',true);

select is((select count(*)::int from orders), 1, 'shop A sees exactly one order');
select is((select count(*)::int from orders where shop_id='00000000-0000-0000-0000-00000000b002'), 0, 'shop A cannot read shop B orders');
select is_empty($$ update orders set amount=1 where shop_id='00000000-0000-0000-0000-00000000b002' returning 1 $$, 'shop A cannot update shop B orders');
select throws_ok($$ insert into orders(shop_id,customer_id,amount,address_text) values ('00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000cc01',1,'z') $$, '42501', null, 'shop A cannot insert into shop B');
select throws_ok($$ select * from app_secrets $$, '42501', null, 'secrets unreadable');
select throws_ok($$ update order_events set reason='x' $$, null, null, 'timeline is append-only');

-- anonymous: no table access, only the token RPC
set local role anon;
select throws_ok($$ select * from orders $$, '42501', null, 'anon cannot read orders table');
select is(get_public_order('not-a-valid-token'), null, 'bad token returns nothing');

select * from finish();
rollback;
