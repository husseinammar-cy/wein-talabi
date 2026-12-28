-- 0008: Storage buckets + policies (Supabase only: needs the `storage` schema).
--  proofs  PUBLIC bucket, JPEG ≤ 5 MB. Object names are <order-uuid>/<kind>-<64-bit random>.jpg → the URL itself is the capability
--          (shown only on the order's token link / the shop & courier screens). There is NO select policy, so nobody can list the bucket.
--  voice   PRIVATE bucket, audio ≤ 2 MB. Customer uploads only into a one-time slot reserved by customer_voice_slot(token);
--          only that order's courier / shop can read (signed URLs minted server-side with their own JWT).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('proofs', 'proofs', true,  5242880, array['image/jpeg']),
  ('voice',  'voice',  false, 2097152, array['audio/webm','audio/ogg','audio/mp4','audio/mpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy proofs_courier_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and public.proof_upload_ok(name));
create policy voice_customer_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'voice' and public.voice_upload_ok(name));
create policy voice_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'voice' and public.voice_read_ok(name));
