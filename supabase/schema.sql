-- =====================================================================
-- CrewV: جداول قاعدة البيانات والصلاحيات
-- يُشغَّل مرة واحدة في Supabase > SQL Editor (آمن لو تكرر تشغيله)
-- =====================================================================

-- كل بيانات النظام في جدول واحد: (المجموعة، المعرّف) => بيانات JSON
create table if not exists public.records (
  collection text not null check (collection in ('people','projects','tasks','txns','deals','goals','log','settings')),
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (collection, id)
);

-- قائمة البريد المسموح لها بالدخول (إضافة لبريد أعضاء الفريق في صفحة «الفريق»)
create table if not exists public.members (
  email      text primary key check (email = lower(email)),
  note       text,
  created_at timestamptz not null default now()
);

-- تحديث وقت التعديل تلقائيًا
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before update on public.records
  for each row execute function public.touch_updated_at();

-- هل المستخدم الحالي عضو في الفريق؟
-- عضو = بريده في جدول members، أو بريده مسجل لأحد أعضاء الفريق في صفحة «الفريق»
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'email', '') <> ''
     and (
       exists (select 1 from public.members m
               where m.email = lower(auth.jwt() ->> 'email'))
       or exists (select 1 from public.records r
                  where r.collection = 'people'
                    and lower(trim(r.data ->> 'email')) = lower(auth.jwt() ->> 'email'))
     );
$$;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- الصلاحيات: لا يقرأ ولا يكتب إلا أعضاء الفريق المسجلون
alter table public.records enable row level security;
alter table public.members enable row level security;

drop policy if exists "team read"   on public.records;
drop policy if exists "team insert" on public.records;
drop policy if exists "team update" on public.records;
drop policy if exists "team delete" on public.records;
create policy "team read"   on public.records for select to authenticated using (public.is_member());
create policy "team insert" on public.records for insert to authenticated with check (public.is_member());
create policy "team update" on public.records for update to authenticated using (public.is_member()) with check (public.is_member());
create policy "team delete" on public.records for delete to authenticated using (public.is_member());

drop policy if exists "team read members" on public.members;
create policy "team read members" on public.members for select to authenticated using (public.is_member());

revoke all on public.records, public.members from anon;
grant select, insert, update, delete on public.records to authenticated;
grant select on public.members to authenticated;

-- التحديث اللحظي: أي تعديل يظهر عند بقية الفريق فورًا
do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'records') then
    alter publication supabase_realtime add table public.records;
  end if;
end $$;
