-- Scheduled database jobs (pg_cron). Runs inside Supabase, so retention (P7)
-- still happens even if the web app is offline.
create extension if not exists pg_cron;

select cron.schedule('purge-personal-data', '15 3 * * *', $$select public.purge_personal_data()$$);
select cron.schedule('cleanup-rate-limits', '30 3 * * *', $$select public.cleanup_rate_limits()$$);
