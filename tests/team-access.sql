-- Checks for team-001 (sections access + email). Run on a disposable database prepared as in tests/e2e/README.md.
-- psql -v ON_ERROR_STOP=1 -f tests/team-access.sql
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.as_user(em text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('email', em, 'role', 'authenticated')::text, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if; raise notice 'PASS: %', msg; end $$;
create or replace function pg_temp.fails(q text, msg text) returns void language plpgsql as $$
begin begin execute q; exception when others then raise notice 'PASS: % (%)', msg, sqlerrm; return; end; raise exception 'FAIL (was allowed): %', msg; end $$;
create or replace function pg_temp.rows(q text) returns int language plpgsql as $$ declare n int; begin execute q; get diagnostics n = row_count; return n; end $$;
grant execute on all functions in schema pg_temp to authenticated;
create or replace function pg_temp.perms(who text, acc text, p jsonb) returns void language sql as $$
  update public.records set data = (data - 'perms') || jsonb_build_object('email', who || '@test.local', 'access', acc) || case when p is null then '{}' else jsonb_build_object('perms', p) end where collection = 'people' and id = who $$;
delete from public.mail_events; delete from public.mail_messages; delete from public.mail_prefs; delete from net.http_request_queue; delete from net._http_response; delete from vault.secrets;
update public.mail_settings set enabled = false, from_email = null, app_url = 'https://crewvteam.vercel.app';
delete from public.records where id like 'ZZ%';
insert into public.records (collection, id, data) values
 ('tasks','ZZ1','{"title":"مهمة أولى <b>","assignee":"fawz","status":"مفتوحة","due":"2020-01-01"}'),
 ('tasks','ZZ2','{"title":"مهمة ثانية","assignee":"hussam","status":"مفتوحة","dep":"ZZ1"}');

-- existing people keep what they had
select pg_temp.perms('fawz','member',null), pg_temp.perms('hussam','viewer',null);
select pg_temp.ok(public.perms_of('fawz@test.local') = '{"log":"manage","goals":"manage","sales":"manage","tasks":"manage","finance":"manage","projects":"manage"}', 'member without stored sections keeps full access');
select pg_temp.ok(public.perms_of('hussam@test.local') ->> 'finance' = 'view', 'viewer without stored sections still views');
select pg_temp.ok(public.perms_of('nobody@test.local') ->> 'tasks' = 'none' and public.access_of('nobody@test.local') is null, 'stranger has nothing');

-- own tasks, no finance, no sales, view projects
select pg_temp.perms('fawz','member','{"projects":"view","tasks":"own","goals":"none","log":"edit","sales":"none","finance":"none"}');
select pg_temp.as_user('fawz@test.local');
select pg_temp.ok((select count(*) from public.records where collection in ('txns','deals','goals','settings')) = 0, 'hidden sections return no rows, settings included');
select pg_temp.ok((select count(*) from public.records where collection = 'projects') > 0, 'viewable section returns rows');
select pg_temp.ok((select count(*) from public.records where collection = 'tasks') > 2, 'own level sees all tasks');
select pg_temp.ok(pg_temp.rows($$update public.records set data = data || '{"notes":"x"}' where id = 'ZZ1'$$) = 1, 'edits own task');
select pg_temp.ok(pg_temp.rows($$update public.records set data = data || '{"notes":"x"}' where id = 'ZZ2'$$) = 0, 'cannot edit a teammate''s task');
select pg_temp.fails($$select public.patch_record('tasks','ZZ2','{"notes":"x"}')$$, 'patch on a teammate''s task refused');
select pg_temp.fails($$select public.patch_record('tasks','ZZ1','{"assignee":"hussam"}')$$, 'cannot hand own task to someone else');
select pg_temp.ok(pg_temp.rows($$delete from public.records where id = 'ZZ1'$$) = 0, 'own level cannot delete');
select pg_temp.fails($$insert into public.records(collection,id,data) values('tasks','ZZ3','{"title":"t","assignee":"hussam"}')$$, 'cannot create a task for someone else');
insert into public.records(collection,id,data) values('tasks','ZZ3','{"title":"t","assignee":"fawz"}');
select pg_temp.ok(pg_temp.rows($$update public.records set data = data || '{"name":"x"}' where collection = 'projects'$$) = 0, 'view level cannot edit projects');
select pg_temp.fails($$insert into public.records(collection,id,data) values('txns','ZZ4','{}')$$, 'cannot add to a hidden section');
select pg_temp.fails($$insert into public.records(collection,id,data) values('settings','ZZ4','{}')$$, 'cannot write finance settings');
insert into public.records(collection,id,data) values('log','ZZL','{"title":"l"}');
select pg_temp.ok(pg_temp.rows($$delete from public.records where id = 'ZZL'$$) = 0, 'edit level cannot delete');
select pg_temp.ok(pg_temp.rows($$update public.records set data = data || '{"access":"admin"}' where collection = 'people'$$) = 0, 'cannot make self admin');
select pg_temp.fails($$insert into public.records(collection,id,data) values('people','ZZP','{"email":"x@x.co","access":"admin"}')$$, 'cannot add people');
select pg_temp.fails($$update public.records set collection = 'log' where id = 'ZZ1'$$, 'cannot move a record to another section');
-- comments and history carry the real author
insert into public.records(collection,id,data,updated_by) values('comments','ZZC','{"task":"ZZ2","by":"abdullah","email":"ceo@test.local","text":"مرحبا <script>","at":"2001-01-01","mentions":["abdullah"]}','ceo@test.local');
select pg_temp.ok((select data ->> 'by' = 'fawz' and data ->> 'email' = 'fawz@test.local' and data ->> 'at' > '2020' and updated_by = 'fawz@test.local' from public.records where id = 'ZZC'), 'comment author cannot be forged');
insert into public.records(collection,id,data) values('activity','ZZA','{"task":"ZZ1","by":"abdullah","ch":[]}');
select pg_temp.ok((select data ->> 'by' = 'fawz' from public.records where id = 'ZZA'), 'history author cannot be forged');
select pg_temp.ok(pg_temp.rows($$update public.records set data = '{}' where id = 'ZZA'$$) + pg_temp.rows($$delete from public.records where id = 'ZZA'$$) = 0, 'history cannot be rewritten');
select pg_temp.fails('select * from public.mail_messages', 'emails not readable');
select pg_temp.fails('select public.mail_key()', 'sending key not callable');
select pg_temp.fails('select public.mail_status()', 'member cannot open email settings');
select pg_temp.fails($$select public.mail_save(true,'x','a@b.co','https://x.co','re_12345678')$$, 'member cannot change email settings');
select pg_temp.fails($$select public.perms_of('ceo@test.local')$$, 'helper functions closed');
select pg_temp.ok((select count(*) from public.access_log) = 0 and (select count(*) from public.members) = 0, 'member sees no access log, no allow list');
reset role;

-- viewer
select pg_temp.perms('hussam','viewer','{"tasks":"manage","finance":"none"}');
select pg_temp.as_user('hussam@test.local');
select pg_temp.ok(pg_temp.rows($$update public.records set data = data || '{"a":1}' where collection <> 'people'$$) = 0, 'viewer stays read only whatever is stored');
select pg_temp.fails($$insert into public.records(collection,id,data) values('comments','ZZC2','{"task":"ZZ2"}')$$, 'viewer cannot comment');
select pg_temp.ok((select count(*) from public.records where collection = 'txns') = 0, 'viewer: finance hidden');
reset role;
select pg_temp.perms('hussam','none',null);
select pg_temp.as_user('hussam@test.local');
select pg_temp.ok((select count(*) from public.records) = 0, 'no access: nothing at all');
reset role;

-- admin
select pg_temp.as_user('ceo@test.local');
select pg_temp.ok((select count(*) from public.access_log) > 0, 'admin reads the access log');
select pg_temp.fails($$select public.patch_record('people','hussam','{"email":"FAWZ@test.local "}')$$, 'duplicate email refused by the server');
select public.patch_record('people','abdullah','{"email":"ceo@test.local","access":"admin"}') is not null;
select public.patch_record('people','hussam','{"access":"member","perms":{"tasks":"edit","finance":"none"}}') is not null;
-- two people, two fields
select public.patch_record('tasks','ZZ2','{"priority":"P0"}') is not null; select public.patch_record('tasks','ZZ2','{"due":"2030-01-01"}') is not null;
select pg_temp.ok((select data ->> 'priority' = 'P0' and data ->> 'due' = '2030-01-01' and data ->> 'title' is not null from public.records where id = 'ZZ2'), 'patches do not overwrite each other');
-- email: nothing before setup
select pg_temp.fails('select public.mail_test()', 'test email refused before setup');
select pg_temp.fails($$select public.mail_save(true,'Crewv','team@crewv.ai','https://crewvteam.vercel.app',null)$$, 'cannot switch on without a key');
reset role; select pg_temp.ok((select count(*) from public.mail_events) = 0, 'no events collected while off');
select pg_temp.as_user('ceo@test.local');
select pg_temp.ok((public.mail_save(true,'Crewv "x"','Team@crewv.ai','https://crewvteam.vercel.app/','re_testkey12345') ->> 'has_key')::boolean, 'setup saved');
select pg_temp.ok(public.mail_status()::text not like '%re_testkey%', 'key never comes back');
select public.patch_record('tasks','ZZ5','{"title":"عقد\nجديد","assignee":"fawz","status":"مفتوحة","priority":"P0","due":"2030-02-02"}', true) is not null;
select public.patch_record('tasks','ZZ6','{"title":"لي","assignee":"abdullah","status":"مفتوحة"}', true) is not null;
insert into public.records(collection,id,data) values('comments','ZZC3','{"task":"ZZ5","text":"شوفها <img src=x>","mentions":["fawz","hussam"]}');
reset role;
select pg_temp.ok((select string_agg(kind || '>' || to_email, ',' order by kind, to_email) from public.mail_events) = 'assigned>fawz@test.local,mention>fawz@test.local,mention>hussam@test.local', 'assignment + mentions queued, none to self, no double for assignee');
select pg_temp.as_user('ceo@test.local'); select public.patch_record('tasks','ZZ1','{"status":"مكتملة"}') is not null; reset role;
select pg_temp.ok(exists (select 1 from public.mail_events where kind = 'unblocked' and task_id = 'ZZ2' and to_email = 'hussam@test.local'), 'finishing a task tells who was waiting');
select public.mail_flush() is not null; select pg_temp.ok((select count(*) from public.mail_messages) = 0, 'waits a minute to group');
update public.mail_events set created_at = now() - interval '2 minutes';
select public.mail_flush() is not null;
select pg_temp.ok((select count(*) from public.mail_messages) = 2 and (select count(*) from net.http_request_queue) = 2, 'one grouped email per person');
select pg_temp.ok((select bool_and(body ->> 'html' not like '%<img src=x>%' and headers ? 'Idempotency-Key' and body ->> 'from' = 'Crewv x <team@crewv.ai>') from net.http_request_queue), 'content escaped, sender correct');
insert into net._http_response(id,status_code,content) select id, case when row_number() over (order by id) = 1 then 200 else 500 end, '{}' from net.http_request_queue;
select public.mail_flush() is not null;
select pg_temp.ok((select count(*) filter (where status='sent') = 1 and count(*) filter (where status='queued' and error like 'HTTP 500%') = 1 from public.mail_messages), 'sent marked, server error retried');
-- losing access before the send
delete from public.mail_events; delete from public.mail_messages;
select public.mail_event('hussam@test.local','assigned','ZZ2',null,'ceo@test.local'); update public.mail_events set created_at = now() - interval '2 minutes';
update public.records set data = data || '{"perms":{"tasks":"none"}}' where id = 'hussam'; select public.mail_compose() is not null;
select pg_temp.ok((select count(*) from public.mail_messages) = 0, 'no email once tasks are hidden from the person');
-- preferences and digest
select pg_temp.as_user('fawz@test.local'); select public.my_mail_prefs('{"assigned":false,"bogus":true}') is not null; reset role;
select pg_temp.ok((select prefs = '{"assigned": false}' from public.mail_prefs where email = 'fawz@test.local'), 'own preferences saved, unknown keys dropped');
select public.mail_event('fawz@test.local','assigned','ZZ5',null,'ceo@test.local'); select pg_temp.ok((select count(*) from public.mail_events where done is null) = 0, 'switched-off kind not queued');
select public.mail_digest('2030-02-02') > 0; select pg_temp.ok((select count(*) from public.mail_messages where kind='digest' and to_email='fawz@test.local') = 1, 'morning summary');
select public.mail_digest('2030-02-02') is not null; select pg_temp.ok((select count(*) from public.mail_messages where kind='digest' and to_email='fawz@test.local') = 1, 'summary once a day');
-- invite
select pg_temp.as_user('ceo@test.local'); select public.mail_invite('fawz') is not null; select pg_temp.fails($$select public.mail_invite('fawz')$$, 'no double invite'); reset role;
select pg_temp.ok((select count(*) from public.mail_messages where kind='invite') = 1, 'invite queued');
-- compliance alert reaches the person, not a teammate without access
delete from public.mail_events;
insert into public.notifications(source,level,title_ar,person_id,idem_key) values('compliance','critical','حرج','fawz','zz'||random()),('compliance','plan','خطة','fawz','zz'||random());
select pg_temp.ok((select count(*) from public.mail_events where kind='compliance') = 1, 'compliance alert queued, planning noise not');
delete from public.notifications where idem_key like 'zz%';
\echo ALL TEAM CHECKS PASSED
