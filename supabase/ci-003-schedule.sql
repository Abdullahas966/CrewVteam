-- =====================================================================
-- CrewV Office · Corporate Intelligence — 003: schedules (optional)
-- Runs Guardian daily at 08:00 and Radar at 09:00, Riyadh time.
--
-- Before running: Supabase > Database > Extensions, enable
--   * pg_cron  (scheduler)
--   * pg_net   (lets the monitor fetch official pages; optional)
-- Without pg_net the agents still run the internal engines, and every run
-- is marked "partial" with the reason, so nothing pretends to be checked.
--
-- pg_cron uses UTC: 05:00 UTC = 08:00 Asia/Riyadh (no daylight saving).
-- Undo: select cron.unschedule('crewv-guardian'); select cron.unschedule('crewv-radar');
-- =====================================================================
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'Enable the pg_cron extension first (Database > Extensions > pg_cron)';
  end if;
end $$;

select cron.schedule('crewv-guardian', '0 5 * * *', $$select public.ci_run_guardian('scheduled')$$);
select cron.schedule('crewv-radar',    '0 6 * * *', $$select public.ci_run_radar('scheduled')$$);
-- collects the official-page fetches queued by the previous run (only does work when pg_net is enabled)
select cron.schedule('crewv-collect',  '30 5,6 * * *', $$select public.ci_collect_sources(null, 'guardian')$$);

select jobname, schedule, command from cron.job where jobname like 'crewv-%';
