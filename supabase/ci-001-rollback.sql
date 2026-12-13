-- =====================================================================
-- CrewV Office · Corporate Intelligence — ROLLBACK of migration 001
-- Removes everything ci-001 added. The original tables (records, members)
-- and all their rows are untouched. Tasks that the engine created stay in
-- the task list as normal tasks.
--
-- WARNING: this deletes the corporate data entered after the upgrade
-- (obligations, documents metadata, opportunities, runs). Export first
-- if you need it. Files in the "corporate-docs" storage bucket are not
-- deleted by SQL; remove them from Supabase > Storage if wanted.
-- =====================================================================
begin;
set local client_min_messages = warning;

-- stop schedules if ci-003 was installed
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname like 'crewv-%';
  end if;
end $$;

do $$ begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "ci docs read" on storage.objects;
    drop policy if exists "ci docs insert" on storage.objects;
    drop policy if exists "ci docs delete" on storage.objects;
  end if;
end $$;

drop table if exists public.audit_logs, public.notifications, public.review_queue, public.source_snapshots,
  public.agent_findings, public.agent_runs, public.agent_configs, public.opportunity_benefits,
  public.opportunity_applications, public.opportunity_eligibility_checks, public.opportunity_requirements,
  public.opportunities, public.opportunity_sources, public.corporate_resolutions, public.corporate_profile_history,
  public.corporate_profiles, public.compliance_payments, public.compliance_verifications, public.compliance_occurrences,
  public.compliance_obligations, public.compliance_rules, public.document_links, public.document_versions,
  public.corporate_documents, public.government_entities cascade;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'ci\_%' loop
    execute 'drop function if exists ' || f.sig || ' cascade';
  end loop;
end $$;

drop index if exists public.records_task_ci_key;
drop index if exists public.records_task_ci_ref;
-- The collections check on records is left as is: it also allows comments and activity,
-- which the app already uses.

commit;
