-- Demo seed for a REAL Supabase project (public tracking path). Safe to run once.
do $$
declare co uuid; z_k uuid; sh1 uuid; sh2 uuid; c1 uuid; cu uuid; o uuid; i int;
  names text[] := array['زينب الكعبي','علي الجبوري','مريم الربيعي','حيدر الزبيدي','سجاد التميمي','نور الشمري','أحمد العبيدي'];
  st order_status[] := array['delivered','delivered','out_for_delivery','at_hub','picked_up','confirmed','created']::order_status[];
begin
  insert into companies(name) values ('شركة بغداد للتوصيل') returning id into co;
  insert into zones(company_id,name,fee,avg_min_per_stop,center_lat,center_lng) values
    (co,'الكرادة',3000,8,33.3005,44.4290),(co,'المنصور',3000,8,33.3160,44.3520),(co,'الأعظمية',3500,9,33.3700,44.3600),
    (co,'اليرموك',3000,8,33.3010,44.3300),(co,'مدينة الصدر',4000,10,33.3900,44.4600),(co,'الجادرية',3500,9,33.2780,44.3800);
  select id into z_k from zones where name='الكرادة' and company_id=co;
  insert into shops(company_id,name,phone) values (co,'بوتيك ليلى','07701110001') returning id into sh1;
  insert into shops(company_id,name,phone) values (co,'تك هاوس بغداد','07701110002') returning id into sh2;
  insert into couriers(company_id,name,phone,zone_id) values (co,'حسن','07700000001',z_k) returning id into c1;
  insert into couriers(company_id,name,phone) values (co,'كرار','07700000002'),(co,'عمار','07700000003'),(co,'يوسف','07700000004'),(co,'مرتضى','07700000005'),(co,'أيمن','07700000006');
  for i in 1..7 loop
    insert into customers(phone,name) values ('0775000000'||i, names[i]) returning id into cu;
    insert into orders(shop_id,courier_id,customer_id,zone_id,status,items,amount,fee,address_text,landmark,dest_lat,dest_lng,stop_seq,handover_code_hash)
    values (case when i%2=1 then sh1 else sh2 end, c1, cu, z_k, st[i], '[{"name":"عباية سوداء","qty":1}]'::jsonb, 35000, 3000,
            'الكرادة - محلة '||(200+i*37)||' زقاق '||i||' دار '||(i*3), 'قرب ساحة كهرمانة',
            33.3005 + (i-4)*0.003, 44.4290 + (i-4)*0.004, i, null)
    returning id into o;
    insert into order_events(order_id,status,actor,ts) select o, s, 'seed', now() - make_interval(mins => (120 - 10*idx)::int)
      from unnest(array['created','confirmed','picked_up','at_hub','out_for_delivery','arriving','delivered']::order_status[]) with ordinality as t(s, idx)
      where idx <= array_position(array['created','confirmed','picked_up','at_hub','out_for_delivery','arriving','delivered']::order_status[], st[i]);
    if st[i] = 'out_for_delivery' then
      update orders set handover_code_hash = encode(extensions.digest(derive_code(o) || o::text,'sha256'),'hex'), handover_expires_at = now() + interval '12 hours' where id = o;
      insert into courier_locations(courier_id,order_id,lat,lng) values (c1,o,33.3105,44.4160);
    end if;
  end loop;
end $$;
select o.tracking_token, o.status, c.name from orders o join customers c on c.id = o.customer_id order by o.stop_seq;
