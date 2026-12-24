-- =====================================================================
-- CrewV Office · Team 001: صلاحيات الأقسام + إشعارات الإيميل
-- شغّله كاملًا مرة واحدة في Supabase > SQL Editor (آمن لو تكرر تشغيله).
-- يُشغَّل بعد schema.sql و upgrade-roles.sql و ci-001.
-- لا يحذف ولا يغيّر أي بيانات. المستخدمون الحاليون يحتفظون بصلاحياتهم نفسها
-- حتى تغيّرها أنت من صفحة «المستخدمون».
--
-- التراجع: شغّل supabase/team-001-rollback.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Extensions used by email (the access part works without them)
-- ---------------------------------------------------------------------
do $$ begin
  begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'pg_net: enable it from Database > Extensions (%)', sqlerrm; end;
  begin create extension if not exists pg_cron; exception when others then raise notice 'pg_cron: enable it from Database > Extensions (%)', sqlerrm; end;
end $$;

do $$ begin
  alter table public.records drop constraint if exists records_collection_check;
  alter table public.records add constraint records_collection_check
    check (collection in ('people','projects','tasks','txns','deals','goals','log','settings','comments','activity')) not valid;
end $$;

-- ---------------------------------------------------------------------
-- 1. Access per section
--    people.data.perms = {"projects":"edit","finance":"none",...}
--    none < view < own (tasks only: sees all, edits own) < edit < manage (edit + delete)
--    A section with no stored level follows the role: member = manage, viewer = view.
--    An unknown stored value counts as none.
-- ---------------------------------------------------------------------
create or replace function public.perm_rank(lv text) returns int
language sql immutable as $$
  select case lv when 'view' then 1 when 'own' then 2 when 'edit' then 3 when 'manage' then 4 else 0 end;
$$;

create or replace function public.my_email() returns text
language sql stable as $$ select nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '') $$;

create or replace function public.access_of(p_email text) returns text
language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce(nullif(r.data ->> 'access', ''), 'member') as a from public.records r
    where r.collection = 'people' and coalesce(p_email, '') <> '' and lower(trim(r.data ->> 'email')) = lower(p_email))
  select case
    when coalesce(p_email, '') = '' then null
    when exists (select 1 from public.members m where m.email = lower(p_email)) then 'admin'
    when exists (select 1 from p where a = 'admin')  then 'admin'
    when exists (select 1 from p where a = 'member') then 'member'
    when exists (select 1 from p where a = 'viewer') then 'viewer'
    else null end;
$$;

create or replace function public.person_of(p_email text) returns text
language sql stable security definer set search_path = public as $$
  select r.id from public.records r
  where r.collection = 'people' and coalesce(p_email, '') <> '' and lower(trim(r.data ->> 'email')) = lower(p_email)
  order by r.id limit 1;
$$;

create or replace function public.perms_of(p_email text) returns jsonb
language sql stable security definer set search_path = public as $$
  with a as (select public.access_of(p_email) as acc),
  st as (select case when jsonb_typeof(r.data -> 'perms') = 'object' then r.data -> 'perms' else '{}'::jsonb end as p
         from public.records r where r.collection = 'people' and r.id = public.person_of(p_email))
  select coalesce(jsonb_object_agg(s, case
      when acc is null then 'none'
      when acc = 'admin' then 'manage'
      when not (coalesce((select p from st), '{}'::jsonb) ? s) then case acc when 'viewer' then 'view' else 'manage' end
      when public.perm_rank((select p from st) ->> s) = 0 then 'none'
      when acc = 'viewer' then 'view'
      when (select p from st) ->> s = 'own' and s <> 'tasks' then 'view'
      else (select p from st) ->> s end), '{}'::jsonb)
  from a, unnest(array['projects','tasks','goals','log','sales','finance']) s;
$$;

create or replace function public.section_of(p_collection text) returns text
language sql immutable as $$
  select case p_collection when 'comments' then 'tasks' when 'activity' then 'tasks' when 'deals' then 'sales'
         when 'txns' then 'finance' when 'settings' then 'finance' else p_collection end;
$$;

-- collections the current user holds at least this level on
create or replace function public.my_collections(p_min text) returns text[]
language sql stable security definer set search_path = public as $$
  with p as (select public.perms_of(public.my_email()) as j)
  select coalesce(array_agg(c), '{}') from p, unnest(array['projects','tasks','txns','deals','goals','log','settings','comments','activity']) c
  where public.perm_rank(j ->> public.section_of(c)) >= public.perm_rank(p_min);
$$;

create or replace function public.my_person() returns text
language sql stable security definer set search_path = public as $$ select public.person_of(public.my_email()) $$;

-- what the app asks for after sign-in
create or replace function public.my_permissions() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('access', public.my_access(), 'person', public.my_person(), 'perms', public.perms_of(public.my_email()),
    'company',  case when public.my_access() is not null then (select data ->> 'company'  from public.records where collection = 'settings' and id = 'main') end,
    'currency', case when public.my_access() is not null then (select data ->> 'currency' from public.records where collection = 'settings' and id = 'main') end);
$$;

-- ---------------------------------------------------------------------
-- 2. Row level security: the sections above, enforced by the database
-- ---------------------------------------------------------------------
drop policy if exists "team read"   on public.records;
drop policy if exists "team insert" on public.records;
drop policy if exists "team update" on public.records;
drop policy if exists "team delete" on public.records;

create policy "team read" on public.records for select to authenticated using (
  (collection = 'people' and (select public.is_member()))
  or collection = any ((select public.my_collections('view'))::text[]));

create policy "team insert" on public.records for insert to authenticated with check (
  case collection
    when 'people'   then (select public.my_access()) = 'admin'
    when 'comments' then collection = any ((select public.my_collections('view'))::text[]) and (select public.my_access()) in ('admin','member')
    when 'activity' then collection = any ((select public.my_collections('own'))::text[])
    when 'tasks'    then collection = any ((select public.my_collections('edit'))::text[])
                      or (collection = any ((select public.my_collections('own'))::text[]) and data ->> 'assignee' = (select public.my_person()))
    else collection = any ((select public.my_collections('edit'))::text[]) end);

create policy "team update" on public.records for update to authenticated using (
  case collection
    when 'people'   then (select public.my_access()) = 'admin'
    when 'comments' then collection = any ((select public.my_collections('view'))::text[]) and data ->> 'by' = (select public.my_person())
                         and (select public.my_access()) in ('admin','member')
    when 'activity' then false
    when 'tasks'    then collection = any ((select public.my_collections('edit'))::text[])
                      or (collection = any ((select public.my_collections('own'))::text[]) and data ->> 'assignee' = (select public.my_person()))
    else collection = any ((select public.my_collections('edit'))::text[]) end)
with check (
  case collection
    when 'people'   then (select public.my_access()) = 'admin'
    when 'comments' then collection = any ((select public.my_collections('view'))::text[]) and data ->> 'by' = (select public.my_person())
                         and (select public.my_access()) in ('admin','member')
    when 'activity' then false
    when 'tasks'    then collection = any ((select public.my_collections('edit'))::text[])
                      or (collection = any ((select public.my_collections('own'))::text[]) and data ->> 'assignee' = (select public.my_person()))
    else collection = any ((select public.my_collections('edit'))::text[]) end);

create policy "team delete" on public.records for delete to authenticated using (
  case collection
    when 'people'   then (select public.my_access()) = 'admin'
    when 'comments' then (select public.my_access()) = 'admin'
                      or ((select public.my_access()) = 'member' and collection = any ((select public.my_collections('view'))::text[]) and data ->> 'by' = (select public.my_person()))
    when 'activity' then false
    else collection = any ((select public.my_collections('manage'))::text[]) end);

-- the sign-in allow list itself is only an admin's business
drop policy if exists "team read members" on public.members;
create policy "team read members" on public.members for select to authenticated using ((select public.my_access()) = 'admin');

-- Who wrote it and when comes from the sign-in, never from the browser.
-- Runs as the caller, so writes made by the server's own engines are left alone.
create or replace function public.records_guard() returns trigger
language plpgsql set search_path = public as $$
declare em text;
begin
  if new.collection = 'people' and coalesce(new.data ->> 'email', '') <> '' then
    em := lower(trim(new.data ->> 'email'));
    new.data := new.data || jsonb_build_object('email', em);
    if (tg_op = 'INSERT' or em is distinct from lower(trim(coalesce(old.data ->> 'email', ''))))
       and exists (select 1 from public.records r where r.collection = 'people' and r.id <> new.id and lower(trim(r.data ->> 'email')) = em) then
      raise exception 'duplicate email' using errcode = '23505';
    end if;
  end if;
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'UPDATE' and (new.collection, new.id) is distinct from (old.collection, old.id) then
    raise exception 'a record cannot be moved' using errcode = '42501';
  end if;
  new.updated_by := public.my_email();
  if new.collection in ('comments', 'activity') then
    if tg_op = 'INSERT' then
      new.data := new.data || jsonb_build_object('by', public.my_person(), 'email', public.my_email(),
                    'at', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    else
      new.data := new.data || jsonb_build_object('by', old.data -> 'by', 'email', old.data -> 'email', 'at', old.data -> 'at', 'task', old.data -> 'task');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists records_guard on public.records;
create trigger records_guard before insert or update on public.records for each row execute function public.records_guard();

-- Save only the fields that changed, so two people editing the same task do not
-- overwrite each other. Runs as the caller: the policies above still decide.
create or replace function public.patch_record(p_collection text, p_id text, p_patch jsonb, p_new boolean default false) returns jsonb
language plpgsql set search_path = public as $$
declare out jsonb;
begin
  if p_new then
    insert into public.records (collection, id, data) values (p_collection, p_id, p_patch) returning data into out;
    return out;
  end if;
  update public.records set data = data || p_patch where collection = p_collection and id = p_id returning data into out;
  if out is null then raise exception 'record was deleted, or you cannot edit it' using errcode = '42501'; end if;
  return out;
end $$;

-- every change to who can do what
create table if not exists public.access_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text, person_id text not null, person_name text, before jsonb, after jsonb);
alter table public.access_log enable row level security;
revoke all on public.access_log from anon, authenticated;
grant select on public.access_log to authenticated;
drop policy if exists "admin read access log" on public.access_log;
create policy "admin read access log" on public.access_log for select to authenticated using ((select public.my_access()) = 'admin');

create or replace function public.log_access_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare b jsonb; a jsonb; r public.records;
  pick constant text[] := array['email','access','ci','perms'];
begin
  r := case when tg_op = 'DELETE' then old else new end;
  if r.collection <> 'people' then return null; end if;
  if tg_op <> 'INSERT' then select jsonb_object_agg(k, old.data -> k) into b from unnest(pick) k; end if;
  if tg_op <> 'DELETE' then select jsonb_object_agg(k, new.data -> k) into a from unnest(pick) k; end if;
  if a is distinct from b then
    insert into public.access_log (actor, person_id, person_name, before, after) values (coalesce(public.my_email(), 'system'), r.id, r.data ->> 'name', b, a);
  end if;
  return null;
end $$;
drop trigger if exists records_access_log on public.records;
create trigger records_access_log after insert or update or delete on public.records for each row execute function public.log_access_change();

-- ---------------------------------------------------------------------
-- 3. Email notifications (Resend)
--    events are collected, grouped per person, and sent about a minute later.
--    The sending key lives in Supabase Vault and is never returned to the browser.
-- ---------------------------------------------------------------------
create table if not exists public.mail_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  from_name text not null default 'Crewv Office',
  from_email text,
  app_url text not null default 'https://crewvteam.vercel.app',
  updated_at timestamptz not null default now(), updated_by text);
insert into public.mail_settings (id) values (1) on conflict do nothing;

create table if not exists public.mail_prefs (
  email text primary key check (email = lower(email)),
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now());

create table if not exists public.mail_messages (
  id uuid primary key default gen_random_uuid(),
  to_email text not null, kind text not null, subject text not null, html text not null, body_text text not null,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed')),
  attempts int not null default 0, request_id bigint, next_try timestamptz not null default now(),
  dedupe text unique, error text,
  created_at timestamptz not null default now(), sent_at timestamptz);
create index if not exists mail_messages_open on public.mail_messages (status, next_try);

create table if not exists public.mail_events (
  id bigint generated always as identity primary key,
  to_email text not null, kind text not null, task_id text, ref_id text, actor text,
  data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), done text);
create index if not exists mail_events_open on public.mail_events (to_email) where done is null;

alter table public.mail_settings enable row level security;
alter table public.mail_prefs    enable row level security;
alter table public.mail_messages enable row level security;
alter table public.mail_events   enable row level security;
revoke all on public.mail_settings, public.mail_prefs, public.mail_messages, public.mail_events from anon, authenticated;

create or replace function public.mail_key() returns text
language plpgsql stable security definer set search_path = public as $$
declare k text;
begin
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''crewv_resend_key'' limit 1' into k;
  return nullif(k, '');
exception when others then return null;
end $$;

create or replace function public.mail_ready() returns boolean
language sql stable security definer set search_path = public as $$
  select public.mail_key() is not null and (select from_email is not null from public.mail_settings where id = 1);
$$;

-- a preference is on unless the person switched it off
create or replace function public.mail_wants(p_email text, p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select prefs ->> p_kind from public.mail_prefs where email = lower(p_email)), 'true') <> 'false';
$$;

create or replace function public.mail_lang(p_email text) returns text
language plpgsql stable security definer set search_path = public as $$
declare l text;
begin
  select raw_user_meta_data ->> 'lang' into l from auth.users where lower(email) = lower(p_email) limit 1;
  return case when l = 'en' then 'en' else 'ar' end;
exception when others then return 'ar';
end $$;

create or replace function public.mail_esc(t text) returns text
language sql immutable as $$
  select replace(replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$;

create or replace function public.mail_line(t text, n int default 140) returns text
language sql immutable as $$
  select case when length(x) > n then left(x, n - 1) || '…' else x end from (select trim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')) as x) s;
$$;

create or replace function public.person_name(p_id text) returns text
language sql stable security definer set search_path = public as $$
  select nullif(data ->> 'name', '') from public.records where collection = 'people' and id = p_id;
$$;

create or replace function public.person_email(p_id text) returns text
language sql stable security definer set search_path = public as $$
  select nullif(lower(trim(data ->> 'email')), '') from public.records where collection = 'people' and id = p_id;
$$;

create or replace function public.task_deps(p jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(trim(x)) filter (where trim(x) <> ''), '{}') from regexp_split_to_table(coalesce(p ->> 'dep', ''), '[,،]') x;
$$;

-- can this person open tasks at all? (never mail a title to someone who cannot see it)
create or replace function public.mail_can(p_email text, p_kind text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare acc text := public.access_of(p_email); ci text;
begin
  if acc is null then return false; end if;
  if p_kind <> 'compliance' then return public.perm_rank(public.perms_of(p_email) ->> 'tasks') >= 1; end if;
  if acc = 'admin' then return true; end if;
  select nullif(data ->> 'ci', '') into ci from public.records where collection = 'people' and id = public.person_of(p_email);
  if acc = 'viewer' then return coalesce(ci, '') in ('read','edit','manage'); end if;
  return coalesce(ci, 'edit') in ('read','edit','manage');
end $$;

create or replace function public.mail_event(p_email text, p_kind text, p_task text, p_ref text, p_actor text, p_data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_email is null or p_email = coalesce(p_actor, '') then return; end if;
  if not public.mail_wants(p_email, p_kind) or not public.mail_can(p_email, p_kind) then return; end if;
  insert into public.mail_events (to_email, kind, task_id, ref_id, actor, data) values (p_email, p_kind, p_task, p_ref, p_actor, coalesce(p_data, '{}'::jsonb));
end $$;

-- what happened in the app -> events. Never blocks a save.
create or replace function public.records_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare actor text := coalesce(public.my_email(), new.updated_by); who text; t jsonb; x record; m text; told text[] := '{}'; o jsonb;
begin
  if new.collection not in ('tasks','comments') then return null; end if;
  if not coalesce((select enabled from public.mail_settings where id = 1), false) then return null; end if;
  o := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;

  if new.collection = 'tasks' then
    who := public.person_email(new.data ->> 'assignee');
    if coalesce(new.data ->> 'status', '') <> 'مكتملة' then
      if new.data ->> 'assignee' is distinct from o ->> 'assignee' then
        perform public.mail_event(who, 'assigned', new.id, null, actor);
      elsif new.data ->> 'due' is distinct from o ->> 'due' then
        perform public.mail_event(who, 'assigned', new.id, 'due', actor, jsonb_build_object('from', o ->> 'due'));
      end if;
    elsif coalesce(o ->> 'status', '') <> 'مكتملة' then
      -- finishing this task may free others
      for x in select r.id, r.data from public.records r
               where r.collection = 'tasks' and coalesce(r.data ->> 'status', '') <> 'مكتملة' and new.id = any (public.task_deps(r.data)) loop
        if not exists (select 1 from public.records d where d.collection = 'tasks' and d.id = any (public.task_deps(x.data))
                       and d.id <> new.id and coalesce(d.data ->> 'status', '') <> 'مكتملة') then
          perform public.mail_event(public.person_email(x.data ->> 'assignee'), 'unblocked', x.id, new.id, actor);
        end if;
      end loop;
    end if;
  elsif tg_op = 'INSERT' then
    select data into t from public.records where collection = 'tasks' and id = new.data ->> 'task';
    if t is null then return null; end if;
    if jsonb_typeof(new.data -> 'mentions') = 'array' then
      for m in select distinct jsonb_array_elements_text(new.data -> 'mentions') loop
        who := public.person_email(m); told := told || who;
        perform public.mail_event(who, 'mention', new.data ->> 'task', new.id, actor);
      end loop;
    end if;
    for x in select distinct public.person_email(p) as em from (
        select t ->> 'assignee' as p
        union select c.data ->> 'by' from public.records c where c.collection = 'comments' and c.data ->> 'task' = new.data ->> 'task' and c.id <> new.id) s
        where p is not null loop
      continue when x.em is null or x.em = any (array_remove(told, null));
      perform public.mail_event(x.em, 'comment', new.data ->> 'task', new.id, actor);
    end loop;
  end if;
  return null;
exception when others then
  raise warning 'crewv mail event skipped: %', sqlerrm;
  return null;
end $$;
drop trigger if exists records_mail on public.records;
create trigger records_mail after insert or update on public.records for each row execute function public.records_mail();

-- compliance and opportunity alerts (only when ci-001 is installed)
create or replace function public.notifications_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.level not in ('task','owner','ceo','critical','overdue','closing') then return null; end if;
  if not coalesce((select enabled from public.mail_settings where id = 1), false) then return null; end if;
  who := public.person_email(new.person_id);
  -- the task created for the same alert is already in this person's next email
  if new.task_id is not null and exists (select 1 from public.mail_events where to_email = who and task_id = new.task_id and done is null) then return null; end if;
  perform public.mail_event(who, 'compliance', null, new.id::text, null,
    jsonb_build_object('ar', new.title_ar, 'en', new.title_en, 'due', new.due_date, 'src', new.source));
  return null;
exception when others then
  raise warning 'crewv mail alert skipped: %', sqlerrm;
  return null;
end $$;
do $$ begin
  if to_regclass('public.notifications') is not null then
    drop trigger if exists notifications_mail on public.notifications;
    create trigger notifications_mail after insert on public.notifications for each row execute function public.notifications_mail();
  end if;
end $$;

-- one layout for every email. p_rows: [{"tag","title","meta","url","late"}]
create or replace function public.mail_html(p_lang text, p_title text, p_intro text, p_rows jsonb, p_btn text, p_btn_url text, p_prefs boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare rtl boolean := p_lang <> 'en'; url text; r jsonb; rows text := ''; al text; f constant text := 'font-family:''IBM Plex Sans Arabic'',''Segoe UI'',Tahoma,Arial,sans-serif;';
begin
  select app_url into url from public.mail_settings where id = 1;
  al := case when rtl then 'right' else 'left' end;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    rows := rows || '<tr><td align="' || al || '" style="padding:14px 0;border-top:1px solid #e8e8e4;' || f || '">'
      || case when r ->> 'tag' is not null then '<div style="font-size:12.5px;line-height:1.6;color:' || case when (r ->> 'late')::boolean then '#d4441f' else '#5f646d' end || '">' || public.mail_esc(r ->> 'tag') || '</div>' else '' end
      || '<a href="' || public.mail_esc(coalesce(r ->> 'url', url)) || '" style="font-size:16px;line-height:1.6;font-weight:600;color:#0D0E11;text-decoration:none">' || public.mail_esc(r ->> 'title') || '</a>'
      || case when coalesce(r ->> 'meta', '') <> '' then '<div style="font-size:14px;line-height:1.7;color:#5f646d">' || public.mail_esc(r ->> 'meta') || '</div>' else '' end || '</td></tr>';
  end loop;
  return '<!doctype html><html lang="' || p_lang || '" dir="' || case when rtl then 'rtl' else 'ltr' end || '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head>'
    || '<body style="margin:0;background:#F6F6F3"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F6F3"><tr><td align="center" style="padding:28px 14px">'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="' || case when rtl then 'rtl' else 'ltr' end || '" style="max-width:560px;background:#ffffff;border-radius:16px"><tr><td align="' || al || '" style="padding:28px 26px;' || f || '">'
    || '<img src="' || public.mail_esc(url) || '/logo.png" width="118" height="26" alt="Crewv" style="display:block;margin-bottom:22px">'
    || '<h1 style="margin:0;font-size:21px;line-height:1.5;font-weight:600;color:#0D0E11">' || public.mail_esc(p_title) || '</h1>'
    || case when coalesce(p_intro, '') <> '' then '<p style="margin:8px 0 0;font-size:15px;line-height:1.8;color:#23262d">' || replace(public.mail_esc(p_intro), E'\n', '<br>') || '</p>' else '' end
    || case when rows <> '' then '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px">' || rows || '</table>' else '' end
    || '<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px"><tr><td style="background:#0D0E11;border-radius:10px"><a href="' || public.mail_esc(p_btn_url) || '" style="display:inline-block;padding:11px 22px;font-size:15px;color:#ffffff;text-decoration:none;' || f || '">' || public.mail_esc(p_btn) || '</a></td></tr></table>'
    || '</td></tr></table>'
    || case when p_prefs then '<p style="margin:16px 0 0;font-size:12.5px;line-height:1.7;color:#5f646d;' || f || '">' || case when rtl then 'وصلتك لأنك في فريق Crewv Office. ' else 'You get this because you are on the Crewv Office team. ' end
         || '<a href="' || public.mail_esc(url) || '/#mail" style="color:#5f646d">' || case when rtl then 'تعديل إشعاراتي' else 'Change my notifications' end || '</a></p>' else '' end
    || '</td></tr></table></body></html>';
end $$;

create or replace function public.mail_text(p_title text, p_intro text, p_rows jsonb, p_btn text, p_btn_url text) returns text
language sql immutable as $$
  select p_title || E'\n\n' || case when coalesce(p_intro, '') <> '' then p_intro || E'\n\n' else '' end
    || coalesce((select string_agg('- ' || coalesce((r ->> 'tag') || ': ', '') || (r ->> 'title') || coalesce(E'\n  ' || nullif(r ->> 'meta', ''), '') || coalesce(E'\n  ' || (r ->> 'url'), ''), E'\n' order by i)
                 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality q(r, i)) || E'\n\n', '')
    || p_btn || ': ' || p_btn_url;
$$;

-- turn waiting events into one email per person
create or replace function public.mail_compose() returns int
language plpgsql security definer set search_path = public as $$
declare g record; e record; t jsonb; c jsonb; en boolean; rows jsonb; seen text[]; tag text; meta text; who text; title text; subj text; url text; n int := 0; cnt int; k text; l text; lnk text;
begin
  select app_url into url from public.mail_settings where id = 1;
  for g in select to_email from public.mail_events where done is null group by to_email
           having min(created_at) < now() - interval '60 seconds' order by min(created_at) limit 20 loop
    l := public.mail_lang(g.to_email); en := l = 'en'; rows := '[]'; seen := '{}'; subj := null; cnt := 0;
    for e in select * from public.mail_events where to_email = g.to_email and done is null
             order by array_position(array['mention','assigned','compliance','unblocked','comment'], kind), id loop
      tag := null; meta := null; title := null;
      k := e.kind || ':' || coalesce(case when e.kind in ('mention','comment','compliance') then e.ref_id end, e.task_id, '');
      if k = any (seen) or not public.mail_wants(g.to_email, e.kind) or not public.mail_can(g.to_email, e.kind) then
        update public.mail_events set done = 'skipped' where id = e.id; continue; end if;
      who := coalesce(public.person_name(public.person_of(e.actor)), case when en then 'Crewv Office' else 'النظام' end);
      if e.kind = 'compliance' then
        title := case when en then coalesce(e.data ->> 'en', e.data ->> 'ar') else e.data ->> 'ar' end;
        tag := case when en then 'Compliance & opportunities' else 'الالتزام والفرص' end;
        meta := case when e.data ->> 'due' is not null then case when en then 'Date: ' else 'التاريخ: ' end || chr(8206) || (e.data ->> 'due') end;
        lnk := url || case when e.data ->> 'src' in ('opportunity','radar') then '/#opps' else '/#compliance' end;
      else
        select data into t from public.records where collection = 'tasks' and id = e.task_id;
        if t is null
           or (e.kind in ('assigned','unblocked') and (coalesce(t ->> 'status', '') = 'مكتملة' or public.person_email(t ->> 'assignee') is distinct from g.to_email)) then
          update public.mail_events set done = 'skipped' where id = e.id; continue; end if;
        title := t ->> 'title'; lnk := url || '/#task-' || replace(replace(e.task_id, '%', '%25'), ' ', '%20');
        meta := case when t ->> 'due' is not null then case when en then 'Due ' else 'الموعد ' end || chr(8206) || (t ->> 'due') end;
        if e.kind = 'assigned' then
          tag := case when e.ref_id = 'due' then case when en then who || ' changed the due date' else who || ' غيّر الموعد' end
                      else case when en then who || ' assigned you a task' else who || ' أسند لك مهمة' end end;
          meta := concat_ws(' · ', nullif(t ->> 'priority', ''), meta);
        elsif e.kind = 'unblocked' then
          tag := case when en then 'You can start now' else 'صارت جاهزة للبدء' end;
        else
          select data into c from public.records where collection = 'comments' and id = e.ref_id;
          if c is null then update public.mail_events set done = 'skipped' where id = e.id; continue; end if;
          tag := case when e.kind = 'mention' then case when en then who || ' mentioned you' else who || ' أشار إليك' end
                      else case when en then who || ' commented' else who || ' علّق' end end;
          meta := public.mail_line(c ->> 'text', 280);
        end if;
      end if;
      seen := seen || k; cnt := cnt + 1;
      if subj is null then subj := public.mail_line(tag || ': ' || title, 120); end if;
      if cnt <= 30 then rows := rows || jsonb_build_object('tag', tag, 'title', public.mail_line(title, 200), 'meta', meta, 'url', lnk); end if;
      update public.mail_events set done = 'sent' where id = e.id;
    end loop;
    continue when cnt = 0;
    title := case when cnt = 1 then subj when en then cnt || ' updates for you' when cnt = 2 then 'تحديثان لك' when cnt <= 10 then cnt || ' تحديثات لك' else cnt || ' تحديثًا لك' end;
    if cnt = 1 then title := rows -> 0 ->> 'tag'; else subj := title || ' · Crewv Office'; end if;
    insert into public.mail_messages (to_email, kind, subject, html, body_text)
    values (g.to_email, 'updates', subj,
      public.mail_html(l, title, null, rows, case when en then 'Open Crewv Office' else 'فتح Crewv Office' end, case when cnt = 1 then rows -> 0 ->> 'url' else url || '/#today' end, true),
      public.mail_text(title, null, rows, case when en then 'Open Crewv Office' else 'فتح Crewv Office' end, url));
    n := n + 1;
  end loop;
  return n;
end $$;

-- hand queued emails to Resend and read back the results
create or replace function public.mail_flush() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.mail_settings; key text; m record; r record; rid bigint; n_sent int := 0; n_out int := 0; detail text;
begin
  if not pg_try_advisory_xact_lock(hashtext('crewv-mail')) then return jsonb_build_object('busy', true); end if;
  select * into s from public.mail_settings where id = 1;
  key := public.mail_key();
  if key is null or s.from_email is null then return jsonb_build_object('ready', false); end if;

  for m in select * from public.mail_messages where status = 'sending' limit 100 loop
    r := null;
    execute 'select status_code, content, coalesce(timed_out, false) as timed_out, error_msg from net._http_response where id = $1' into r using m.request_id;
    if r.status_code between 200 and 299 then
      update public.mail_messages set status = 'sent', sent_at = now(), error = null, html = '', body_text = '' where id = m.id; n_sent := n_sent + 1;
    elsif r.status_code is not null or r.error_msg is not null or r.timed_out or m.next_try < now() - interval '10 minutes' then
      detail := left(coalesce('HTTP ' || r.status_code || ' ' || coalesce(r.content, ''), r.error_msg, 'no answer from the mail service'), 400);
      if (r.status_code is null or r.status_code = 429 or r.status_code >= 500) and m.attempts < 5 then
        update public.mail_messages set status = 'queued', next_try = now() + make_interval(mins => m.attempts * 2), error = detail where id = m.id;
      else
        update public.mail_messages set status = 'failed', error = detail where id = m.id;
      end if;
    end if;
  end loop;

  if s.enabled then perform public.mail_compose(); end if;

  for m in select * from public.mail_messages where status = 'queued' and next_try <= now() and (s.enabled or kind in ('invite','test'))
           order by created_at limit 8 for update skip locked loop
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)' into rid
      using 'https://api.resend.com/emails',
            jsonb_build_object('from', s.from_name || ' <' || s.from_email || '>', 'to', jsonb_build_array(m.to_email), 'subject', m.subject, 'html', m.html, 'text', m.body_text),
            jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || key, 'Idempotency-Key', m.id::text);
    update public.mail_messages set status = 'sending', request_id = rid, attempts = attempts + 1, next_try = now() where id = m.id;
    n_out := n_out + 1;
  end loop;

  delete from public.mail_messages where created_at < now() - interval '60 days';
  delete from public.mail_events   where created_at < now() - interval '30 days';
  return jsonb_build_object('ready', true, 'sent', n_sent, 'handed_over', n_out);
end $$;

-- the morning summary: overdue, today, this week. Nothing to say = no email.
create or replace function public.mail_digest(p_today date default null) returns int
language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_today, (now() at time zone 'Asia/Riyadh')::date); ds text; p record; t record; en boolean; l text; rows jsonb;
  a int; b int; w int; n int := 0; title text; intro text; url text; tl int; tt int;
begin
  if not coalesce((select enabled from public.mail_settings where id = 1), false) or not public.mail_ready() then return 0; end if;
  select app_url into url from public.mail_settings where id = 1;
  ds := to_char(d, 'YYYY-MM-DD');
  for p in select r.id, public.person_email(r.id) as em, public.access_of(public.person_email(r.id)) as acc from public.records r where r.collection = 'people' loop
    continue when p.em is null or p.acc is null or not public.mail_wants(p.em, 'digest') or not public.mail_can(p.em, 'digest');
    l := public.mail_lang(p.em); en := l = 'en'; rows := '[]'; a := 0; b := 0; w := 0;
    for t in select id, data from public.records where collection = 'tasks' and data ->> 'assignee' = p.id and coalesce(data ->> 'status', '') <> 'مكتملة'
             and coalesce(data ->> 'due', '') ~ '^\d{4}-\d\d-\d\d$' and data ->> 'due' <= to_char(d + 7, 'YYYY-MM-DD') order by data ->> 'due', data ->> 'priority', id loop
      if t.data ->> 'due' < ds then a := a + 1; elsif t.data ->> 'due' = ds then b := b + 1; else w := w + 1; end if;
      if jsonb_array_length(rows) < 15 then
        rows := rows || jsonb_build_object('late', t.data ->> 'due' < ds,
          'tag', case when t.data ->> 'due' < ds then case when en then 'Overdue' else 'متأخرة' end when t.data ->> 'due' = ds then case when en then 'Today' else 'اليوم' end else case when en then 'This week' else 'هذا الأسبوع' end end,
          'title', public.mail_line(t.data ->> 'title', 200), 'meta', concat_ws(' · ', nullif(t.data ->> 'priority', ''), chr(8206) || (t.data ->> 'due')),
          'url', url || '/#task-' || replace(replace(t.id, '%', '%25'), ' ', '%20'));
      end if;
    end loop;
    continue when a + b + w = 0;
    title := case when en then 'Your day: ' || concat_ws(', ', case when a > 0 then a || ' overdue' end, case when b > 0 then b || ' due today' end, case when a + b = 0 then 'nothing due today' end)
                  else 'يومك: ' || concat_ws('، ', case when a > 0 then a || ' متأخرة' end, case when b > 0 then b || ' لليوم' end, case when a + b = 0 then 'لا شيء مستحق اليوم' end) end;
    intro := case when en then w || ' more due in the next 7 days.' else 'و' || w || ' خلال الأيام السبعة القادمة.' end;
    if p.acc = 'admin' then
      select count(*) filter (where data ->> 'due' < ds), count(*) filter (where data ->> 'due' = ds) into tl, tt
        from public.records where collection = 'tasks' and coalesce(data ->> 'status', '') <> 'مكتملة' and coalesce(data ->> 'due', '') ~ '^\d{4}-\d\d-\d\d$';
      intro := intro || E'\n' || case when en then 'Whole team: ' || tl || ' overdue, ' || tt || ' due today.' else 'الفريق كامل: ' || tl || ' متأخرة، ' || tt || ' مستحقة اليوم.' end;
    end if;
    insert into public.mail_messages (to_email, kind, subject, html, body_text, dedupe)
    values (p.em, 'digest', title,
      public.mail_html(l, title, intro, rows, case when en then 'Open my day' else 'فتح يومي' end, url || '/#today', true),
      public.mail_text(title, intro, rows, case when en then 'Open my day' else 'فتح يومي' end, url || '/#today'), 'digest:' || p.em || ':' || ds)
    on conflict (dedupe) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- every minute: send. Sunday to Thursday 8:00 Riyadh (05:00 UTC): morning summary.
create or replace function public.mail_schedule() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then return false; end if;
  execute $q$select cron.schedule('crewv-mail', '* * * * *', 'select public.mail_flush()')$q$;
  execute $q$select cron.schedule('crewv-mail-digest', '0 5 * * 0-4', 'select public.mail_digest()')$q$;
  return true;
exception when others then raise warning 'crewv mail schedule: %', sqlerrm; return false;
end $$;

-- ---- what the app calls ------------------------------------------------
create or replace function public.need_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin if public.my_access() is distinct from 'admin' then raise exception 'admins only' using errcode = '42501'; end if; end $$;

create or replace function public.mail_status() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.mail_settings; job boolean := false;
begin
  perform public.need_admin();
  select * into s from public.mail_settings where id = 1;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin execute 'select exists (select 1 from cron.job where jobname = ''crewv-mail'')' into job; exception when others then job := false; end;
  end if;
  return jsonb_build_object('enabled', s.enabled, 'from_name', s.from_name, 'from_email', s.from_email, 'app_url', s.app_url,
    'has_key', public.mail_key() is not null, 'net', to_regnamespace('net') is not null, 'cron', job,
    'recent', coalesce((select jsonb_agg(jsonb_build_object('to', to_email, 'kind', kind, 'subject', subject, 'status', status, 'error', error, 'at', coalesce(sent_at, created_at)) order by created_at desc)
                        from (select * from public.mail_messages order by created_at desc limit 15) x), '[]'::jsonb));
end $$;

create or replace function public.mail_save(p_enabled boolean, p_from_name text, p_from_email text, p_app_url text, p_key text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sid uuid; k text := nullif(trim(coalesce(p_key, '')), ''); fe text := nullif(lower(trim(coalesce(p_from_email, ''))), ''); u text := regexp_replace(trim(coalesce(p_app_url, '')), '/+$', '');
begin
  perform public.need_admin();
  if fe is not null and fe !~ '^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$' then raise exception 'bad from address' using errcode = '22023'; end if;
  if u !~ '^https?://[^\s"<>]+$' then raise exception 'bad app address' using errcode = '22023'; end if;
  if k is not null then
    if k !~ '^re_[A-Za-z0-9_-]{8,}$' then raise exception 'bad key' using errcode = '22023'; end if;
    execute 'select id from vault.secrets where name = ''crewv_resend_key''' into sid;
    if sid is null then execute 'select vault.create_secret($1, ''crewv_resend_key'', ''Crewv Office: Resend sending key'')' using k;
    else execute 'select vault.update_secret($1, $2)' using sid, k; end if;
  end if;
  if p_enabled and (fe is null or public.mail_key() is null) then raise exception 'not ready' using errcode = '22023'; end if;
  update public.mail_settings set enabled = p_enabled, from_email = fe, app_url = u, updated_at = now(), updated_by = public.my_email(),
    from_name = coalesce(nullif(trim(regexp_replace(coalesce(p_from_name, ''), '[<>"\r\n]', '', 'g')), ''), 'Crewv Office') where id = 1;
  if not p_enabled then update public.mail_events set done = 'skipped' where done is null; end if;
  perform public.mail_schedule();
  return public.mail_status();
end $$;

create or replace function public.mail_test() returns void
language plpgsql security definer set search_path = public as $$
declare em text := public.my_email(); l text; en boolean; url text; t text; i text; b text;
begin
  perform public.need_admin();
  if not public.mail_ready() then raise exception 'not ready' using errcode = '22023'; end if;
  if (select count(*) from public.mail_messages where kind = 'test' and created_at > now() - interval '10 minutes') >= 5 then raise exception 'too many' using errcode = '22023'; end if;
  select app_url into url from public.mail_settings where id = 1;
  l := public.mail_lang(em); en := l = 'en';
  t := case when en then 'Email is working' else 'الإيميل يعمل' end;
  i := case when en then 'This is a test from Crewv Office. Your team can now get their notifications by email.' else 'هذه رسالة تجربة من Crewv Office. إشعارات الفريق جاهزة توصل بالإيميل.' end;
  b := case when en then 'Open Crewv Office' else 'فتح Crewv Office' end;
  insert into public.mail_messages (to_email, kind, subject, html, body_text) values (em, 'test', t || ' · Crewv Office', public.mail_html(l, t, i, '[]', b, url, false), public.mail_text(t, i, '[]', b, url));
end $$;

create or replace function public.mail_invite(p_person text, p_lang text default 'ar') returns void
language plpgsql security definer set search_path = public as $$
declare em text := public.person_email(p_person); en boolean := p_lang = 'en'; url text; who text; t text; i text; b text;
begin
  perform public.need_admin();
  if not public.mail_ready() then raise exception 'not ready' using errcode = '22023'; end if;
  if em is null or public.access_of(em) is null then raise exception 'no access' using errcode = '22023'; end if;
  if exists (select 1 from public.mail_messages where kind = 'invite' and to_email = em and status <> 'failed' and created_at > now() - interval '10 minutes') then raise exception 'already sent' using errcode = '22023'; end if;
  select app_url into url from public.mail_settings where id = 1;
  who := coalesce(public.person_name(public.my_person()), 'Crewv');
  t := case when en then who || ' added you to Crewv Office' else who || ' أضافك إلى Crewv Office' end;
  i := case when en then 'Crewv Office is where the team tracks projects and tasks.' || E'\n1. Open the link and enter this email address: ' || em || E'\n2. Choose a new password and press "Create account".\n3. Confirm from the email you receive, then sign in.'
       else 'نظام متابعة المشاريع والمهام لفريق Crewv.' || E'\n1. افتح الرابط واكتب هذا البريد نفسه: ' || em || E'\n2. اختر كلمة مرور جديدة واضغط «إنشاء حساب».\n3. أكّد من الرسالة اللي توصلك، ثم ادخل.' end;
  b := case when en then 'Create my account' else 'إنشاء حسابي' end;
  insert into public.mail_messages (to_email, kind, subject, html, body_text) values (em, 'invite', t, public.mail_html(case when en then 'en' else 'ar' end, t, i, '[]', b, url, false), public.mail_text(t, i, '[]', b, url));
end $$;

create or replace function public.my_mail_prefs(p_set jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare em text := public.my_email(); clean jsonb;
begin
  if public.my_access() is null then raise exception 'members only' using errcode = '42501'; end if;
  if p_set is not null then
    select coalesce(jsonb_object_agg(k, (p_set ->> k) = 'true'), '{}'::jsonb) into clean
      from unnest(array['assigned','mention','comment','unblocked','compliance','digest']) k where p_set ? k;
    insert into public.mail_prefs (email, prefs) values (em, clean)
    on conflict (email) do update set prefs = public.mail_prefs.prefs || excluded.prefs, updated_at = now();
  end if;
  return jsonb_build_object('email', em, 'active', (select enabled from public.mail_settings where id = 1),
    'prefs', (select jsonb_object_agg(k, public.mail_wants(em, k)) from unnest(array['assigned','mention','comment','unblocked','compliance','digest']) k));
end $$;

-- ---------------------------------------------------------------------
-- 4. Who may call what. Everything is closed first, then the app's own calls are opened.
-- ---------------------------------------------------------------------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('perm_rank','my_email','access_of','person_of','perms_of','section_of','my_collections','my_person','my_permissions','records_guard','patch_record',
             'log_access_change','mail_key','mail_ready','mail_wants','mail_lang','mail_esc','mail_line','person_name','person_email','task_deps','mail_can','mail_event','records_mail','notifications_mail',
             'mail_html','mail_text','mail_compose','mail_flush','mail_digest','mail_schedule','need_admin','mail_status','mail_save','mail_test','mail_invite','my_mail_prefs') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('my_email','my_collections','my_person','my_permissions','patch_record','mail_status','mail_save','mail_test','mail_invite','my_mail_prefs') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

select public.mail_schedule() as email_schedule_ready;
notify pgrst, 'reload schema';
