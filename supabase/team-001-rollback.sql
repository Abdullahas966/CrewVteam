-- التراجع عن team-001: يعيد صلاحيات upgrade-roles (مدير / عضو / مشاهد) ويوقف الإيميل.
-- لا يحذف أي بيانات عمل. بعد تشغيله شغّل supabase/upgrade-roles.sql لإعادة السياسات القديمة.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname in ('crewv-mail','crewv-mail-digest');
  end if;
end $$;
drop trigger if exists records_mail on public.records;
drop trigger if exists records_access_log on public.records;
drop trigger if exists records_guard on public.records;
do $$ begin if to_regclass('public.notifications') is not null then drop trigger if exists notifications_mail on public.notifications; end if; end $$;
drop policy if exists "team read"   on public.records;
drop policy if exists "team insert" on public.records;
drop policy if exists "team update" on public.records;
drop policy if exists "team delete" on public.records;
drop policy if exists "team read members" on public.members;
create policy "team read members" on public.members for select to authenticated using (public.is_member());
drop function if exists public.my_permissions(), public.my_collections(text), public.patch_record(text, text, jsonb, boolean),
  public.mail_status(), public.mail_save(boolean, text, text, text, text), public.mail_test(), public.mail_invite(text, text), public.my_mail_prefs(jsonb);
drop table if exists public.mail_events, public.mail_messages, public.mail_prefs, public.mail_settings;
notify pgrst, 'reload schema';
