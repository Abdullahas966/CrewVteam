-- =====================================================================
-- CrewV Office: الصلاحيات (مدير النظام / عضو / مشاهد)
-- شغّله مرة واحدة في Supabase > SQL Editor بعد setup.sql (آمن لو تكرر تشغيله)
-- لا يحتاج أي تعديل منك.
-- =====================================================================

-- صلاحية المستخدم الحالي:
--   admin  = مدير النظام (بريده في جدول members، أو صلاحيته «مدير» في صفحة المستخدمين)
--   member = عضو (يضيف ويعدل كل شيء ما عدا المستخدمين) — الافتراضي لأي عضو له بريد
--   viewer = مشاهد (يقرأ فقط)
--   null   = لا يملك دخولًا
create or replace function public.my_access() returns text
language sql stable security definer set search_path = public as $$
  with me as (select lower(coalesce(auth.jwt() ->> 'email', '')) as em),
  p as (
    select coalesce(nullif(r.data ->> 'access', ''), 'member') as a
    from public.records r, me
    where me.em <> '' and r.collection = 'people'
      and lower(trim(r.data ->> 'email')) = me.em
  )
  select case
    when exists (select 1 from public.members m, me where me.em <> '' and m.email = me.em) then 'admin'
    when exists (select 1 from p where a = 'admin')  then 'admin'
    when exists (select 1 from p where a = 'member') then 'member'
    when exists (select 1 from p where a = 'viewer') then 'viewer'
    else null end;
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_access() is not null;
$$;

create or replace function public.can_write(target text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when target = 'people' then public.my_access() = 'admin'
              else public.my_access() in ('admin', 'member') end;
$$;

-- حالة حسابات الفريق (هل سجّل؟ آخر دخول) — للمدير فقط
create or replace function public.team_accounts()
returns table (email text, confirmed boolean, last_sign_in timestamptz)
language sql stable security definer set search_path = public, auth as $$
  select lower(u.email)::text, u.email_confirmed_at is not null, u.last_sign_in_at
  from auth.users u
  where public.my_access() = 'admin';
$$;

revoke all on function public.my_access(), public.is_member(), public.can_write(text), public.team_accounts() from public, anon;
grant execute on function public.my_access(), public.is_member(), public.can_write(text), public.team_accounts() to authenticated;

-- القراءة لكل أعضاء الفريق، والكتابة حسب الصلاحية
drop policy if exists "team read"   on public.records;
drop policy if exists "team insert" on public.records;
drop policy if exists "team update" on public.records;
drop policy if exists "team delete" on public.records;
create policy "team read"   on public.records for select to authenticated using (public.is_member());
create policy "team insert" on public.records for insert to authenticated with check (public.can_write(collection));
create policy "team update" on public.records for update to authenticated using (public.can_write(collection)) with check (public.can_write(collection));
create policy "team delete" on public.records for delete to authenticated using (public.can_write(collection));

-- اربط بريد صاحب النظام ببطاقته في الفريق (عبدالله) إذا لم تكن مربوطة بعد
update public.records r
set data = r.data || jsonb_build_object('email', (select m.email from public.members m where m.note = 'owner' order by m.created_at limit 1), 'access', 'admin')
where r.collection = 'people' and r.id = 'abdullah'
  and coalesce(r.data ->> 'email', '') = ''
  and exists (select 1 from public.members m where m.note = 'owner')
  and not exists (select 1 from public.records x where x.collection = 'people'
                  and lower(x.data ->> 'email') = (select m.email from public.members m where m.note = 'owner' order by m.created_at limit 1));
