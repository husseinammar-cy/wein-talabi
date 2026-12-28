-- 0010 (Supabase only): nightly retention via pg_cron. The matching storage-file deletion runs from the app's /api/cron/jobs.
create extension if not exists pg_cron;
select cron.schedule('retention', '0 0 * * *', $$select public.job_purge_internal()$$);   -- 00:00 UTC = 03:00 Baghdad
