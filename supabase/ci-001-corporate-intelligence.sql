-- =====================================================================
-- CrewV Office · Corporate Intelligence V1.0 — migration 001
-- Compliance Center, Document Vault, Governance, Opportunity Center,
-- Guardian / Radar agent infrastructure.
--
-- Additive and reversible:
--   * creates new tables, functions and policies only;
--   * never drops or rewrites existing data (records, members);
--   * safe to run more than once;
--   * undo with ci-001-rollback.sql.
--
-- Run in Supabase > SQL Editor after schema.sql and upgrade-roles.sql.
-- This file holds NO company data. Company data is seeded by a private
-- SQL file that is kept outside this public repository.
-- All operational dates use Asia/Riyadh.
-- =====================================================================

begin;
set local client_min_messages = warning;

-- ---------------------------------------------------------------------
-- 0. Existing table: allow the collections the app already writes
--    (comments, activity) without validating old rows. Nothing is deleted.
-- ---------------------------------------------------------------------
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.records'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%collection%'
  loop
    execute format('alter table public.records drop constraint %I', c);
  end loop;
  alter table public.records add constraint records_collection_check
    check (collection in ('people','projects','tasks','txns','deals','goals','log','settings','comments','activity')) not valid;
end $$;

-- link tasks created from compliance / opportunities (idempotency lookups)
create index if not exists records_task_ci_key on public.records ((data ->> 'ci_key')) where collection = 'tasks';
create index if not exists records_task_ci_ref on public.records ((data ->> 'ci_ref')) where collection = 'tasks';

-- ---------------------------------------------------------------------
-- 1. Permissions for corporate data
--    manage : CEO / admins (profile, rules, approvals, deletes)
--    edit   : add and edit obligations, documents, opportunities
--    read   : view and download
--    null   : no access (viewers by default — corporate data is sensitive)
--    Admins can delegate per person with the "ci" field on the people card.
-- ---------------------------------------------------------------------
create or replace function public.ci_level() returns text
language sql stable security definer set search_path = public as $$
  with a as (select public.my_access() as acc),
  p as (
    select nullif(r.data ->> 'ci', '') as ci
    from public.records r
    where r.collection = 'people'
      and lower(trim(r.data ->> 'email')) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and coalesce(auth.jwt() ->> 'email', '') <> ''
    limit 1
  )
  select case
    when (select acc from a) is null then null
    when (select acc from a) = 'admin' then 'manage'
    when (select ci from p) = 'none' then null
    when (select acc from a) = 'viewer' then case when (select ci from p) in ('read','edit','manage') then 'read' else null end
    when (select ci from p) in ('manage','edit','read') then (select ci from p)
    else 'edit' end;
$$;

create or replace function public.ci_can(need text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(array_position(array['read','edit','manage'], public.ci_level())
                  >= array_position(array['read','edit','manage'], need), false);
$$;

create or replace function public.ci_actor() returns text
language sql stable as $$ select coalesce(nullif(auth.jwt() ->> 'email', ''), 'crewv-system') $$;

create or replace function public.ci_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date $$;

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table if not exists public.government_entities (
  id          text primary key,
  name_ar     text not null,
  name_en     text,
  website     text check (website is null or website ~ '^https://'),
  kind        text not null default 'government' check (kind in ('government','semi_government','private','bank','platform')),
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.corporate_documents (
  id              text primary key check (id ~ '^[A-Z]{2,5}-[0-9A-Z-]{2,20}$'),
  title_ar        text not null,
  title_en        text,
  category        text not null default 'other' check (category in ('commercial_registration','articles_of_association','gosi_certificate','zatca_certificate','vat_certificate','zakat_certificate','national_address','chamber','bank','license','resolution','contract','financial','trademark','other')),
  entity_id       text references public.government_entities(id) on delete set null,
  issue_date      date,
  issue_date_hijri text,
  expiry_date     date,
  expiry_date_hijri text,
  reference_no    text,
  pages           int check (pages is null or pages > 0),
  status          text not null default 'record_only' check (status in ('record_only','uploaded','verified','archived')),
  current_version int not null default 0,
  tags            text[] not null default '{}',
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      text
);

create table if not exists public.document_versions (
  id                uuid primary key default gen_random_uuid(),
  document_id       text not null references public.corporate_documents(id) on delete cascade,
  version           int not null check (version > 0),
  storage_path      text not null unique,
  file_name         text not null,
  mime_type         text not null check (mime_type in ('application/pdf','image/png','image/jpeg','image/webp')),
  size_bytes        bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  sha256            text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by       text,
  uploaded_at       timestamptz not null default now(),
  archived          boolean not null default false,
  extraction_status text not null default 'none' check (extraction_status in ('none','pending_review','approved','rejected')),
  extracted         jsonb,
  unique (document_id, version)
);

create table if not exists public.compliance_rules (
  id              text primary key,
  name_ar         text not null,
  name_en         text,
  offsets         jsonb not null,        -- [{"days":90,"level":"plan"}, ...]
  task_at_days    int not null default 30 check (task_at_days >= 0),
  escalate_overdue boolean not null default true,
  active          boolean not null default true,
  updated_at      timestamptz not null default now(),
  check (jsonb_typeof(offsets) = 'array')
);

create table if not exists public.compliance_obligations (
  id                   text primary key check (id ~ '^[A-Z]{2,5}-[0-9A-Z-]{2,20}$'),
  name_ar              text not null,
  name_en              text,
  entity_id            text references public.government_entities(id) on delete set null,
  obligation_type      text not null default 'ongoing' check (obligation_type in ('license','subscription','certificate','annual_confirmation','periodic_filing','fee_payment','document_filing','legal_procedure','ongoing','event_driven','conditional')),
  description          text,
  reference_no         text,
  owner_person         text,   -- people record id
  platform_url         text check (platform_url is null or platform_url ~ '^https://'),
  scope                text,
  -- dates
  issue_date           date,
  issue_date_hijri     text,
  doc_expiry_date      date,
  doc_expiry_hijri     text,
  statutory_due_date   date,
  internal_target_date date,
  grace_end_date       date,
  last_done_date       date,
  last_verified_date   date,
  frequency            text not null default 'once' check (frequency in ('once','monthly','quarterly','annual','fiscal_year_end','event','continuous')),
  calendar             text not null default 'gregorian' check (calendar in ('gregorian','hijri')),
  dates_verified       boolean not null default false,   -- false = Pending Verification
  trigger_events       text[] not null default '{}',
  rule_id              text references public.compliance_rules(id) on delete set null,
  -- money (SAR)
  fee_expected         numeric check (fee_expected is null or fee_expected >= 0),
  fee_actual           numeric check (fee_actual is null or fee_actual >= 0),
  fee_vat              numeric check (fee_vat is null or fee_vat >= 0),
  exemption            text,
  invoice_no           text,
  budget_ref           text,
  refundable           boolean,
  -- risk and evidence
  severity             text check (severity in ('critical','high','medium','low')),
  impact               text,
  penalty_documented   text,
  legal_source         text,
  source_url           text check (source_url is null or source_url ~ '^https://'),
  -- independent states
  applicability        text not null default 'unknown' check (applicability in ('applicable','conditional','not_applicable','unknown')),
  execution_status     text not null default 'unknown' check (execution_status in ('not_started','in_progress','done','current','unknown')),
  document_status      text not null default 'unknown' check (document_status in ('valid','expired','missing','not_required','unknown')),
  verification_status  text not null default 'pending_verification' check (verification_status in ('verified','pending_verification','unverified','disputed')),
  payment_status       text not null default 'unknown' check (payment_status in ('not_required','unpaid','paid','exempt','unknown')),
  status_note          text,
  next_action          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  updated_by           text,
  check (trigger_events <@ array['hiring','revenue','activity','ownership','address','paid_operations','regulation']::text[])
);

create table if not exists public.compliance_occurrences (
  id                uuid primary key default gen_random_uuid(),
  obligation_id     text not null references public.compliance_obligations(id) on delete cascade,
  stream            text not null check (stream in ('due','expiry')),
  cycle_key         text not null,
  due_date          date not null,
  status            text not null default 'open' check (status in ('open','done','waived')),
  task_id           text,
  proof_document_id text references public.corporate_documents(id) on delete set null,
  completed_by      text,
  completed_at      timestamptz,
  completion_note   text,
  created_at        timestamptz not null default now(),
  unique (obligation_id, cycle_key),
  check (status <> 'done' or proof_document_id is not null or coalesce(completion_note, '') <> '')
);

create table if not exists public.compliance_verifications (
  id            uuid primary key default gen_random_uuid(),
  obligation_id text not null references public.compliance_obligations(id) on delete cascade,
  verified_by   text not null default public.ci_actor(),
  verified_at   timestamptz not null default now(),
  method        text not null check (method in ('official_platform','document','official_source','advisor','management_statement')),
  result        text not null check (result in ('confirmed','changed','not_confirmed')),
  document_id   text references public.corporate_documents(id) on delete set null,
  note          text
);

create table if not exists public.compliance_payments (
  id               uuid primary key default gen_random_uuid(),
  obligation_id    text not null references public.compliance_obligations(id) on delete cascade,
  kind             text not null check (kind in ('budgeted','actual','exemption')),
  amount           numeric check (amount is null or amount >= 0),
  vat              numeric check (vat is null or vat >= 0),
  pay_date         date,
  invoice_no       text,
  txn_id           text,   -- finance ledger record id (records.collection = 'txns'); prevents double counting
  refundable       boolean,
  verified         boolean not null default false,
  note             text,
  created_at       timestamptz not null default now(),
  created_by       text default public.ci_actor()
);
create unique index if not exists compliance_payments_txn_once on public.compliance_payments (txn_id) where txn_id is not null;

create table if not exists public.corporate_profiles (
  id                    text primary key,
  brand_en              text, brand_ar text, tagline text,
  legal_name_ar         text, legal_name_en text,
  unified_number        text,
  cr_issue_date         date,
  cr_status             text check (cr_status in ('active','suspended','expired','cancelled')),
  legal_form            text,
  legal_form_code       text check (legal_form_code in ('llc_single','llc','jsc','simplified_jsc','sole_proprietorship','branch','other')),
  owner_legal           text,
  owner_legal_share     numeric check (owner_legal_share is null or owner_legal_share between 0 and 100),
  owner_is_saudi        boolean,
  ultimate_owners       text,
  hq_city               text,
  hq_country            text default 'SA',
  national_address      text,
  sector                text,
  activity_class        text,
  activity_codes        text[],
  capital_sar           numeric, shares_count int, share_value_sar numeric,
  manager_name          text,
  ceo_person            text,  -- people record id that receives CEO escalations
  first_fy_end          date,
  employees_saudi       int check (employees_saudi is null or employees_saudi >= 0),
  employees_non_saudi   int check (employees_non_saudi is null or employees_non_saudi >= 0),
  revenue_annual_sar    numeric,
  establishment_size    text check (establishment_size in ('micro','small','medium','large')),
  size_certificate      boolean,
  bank_account_status   text check (bank_account_status in ('not_opened','in_progress','open')),
  gosi_registered       boolean,
  qiwa_subscription     boolean,
  vat_registered        boolean,
  product_stage         text check (product_stage in ('idea','prototype','mvp','beta','launched','growth')),
  unverified_fields     text[] not null default '{}',
  -- the document and note that support the next change (captured into history)
  change_document_id    text references public.corporate_documents(id) on delete set null,
  change_note           text,
  updated_at            timestamptz not null default now(),
  updated_by            text
);

create table if not exists public.corporate_profile_history (
  id          bigint generated always as identity primary key,
  profile_id  text not null references public.corporate_profiles(id) on delete cascade,
  field       text not null,
  old_value   jsonb,
  new_value   jsonb,
  changed_by  text not null,
  changed_at  timestamptz not null default now(),
  document_id text,
  note        text
);

create table if not exists public.corporate_resolutions (
  id                 text primary key check (id ~ '^[A-Z]{2,5}-[0-9A-Z-]{2,20}$'),
  kind               text not null check (kind in ('owner','executive','founders_minutes','operational')),
  subject            text not null,
  body               text,
  issued_date        date,
  authority          text,          -- who holds the power to issue it (e.g. the capital owner)
  approval_status    text not null default 'draft' check (approval_status in ('draft','pending_signature','approved','revoked','superseded')),
  effective_date     date,
  signed_document_id text references public.corporate_documents(id) on delete set null,
  financial_impact   numeric,
  related_ids        text[] not null default '{}',
  task_ids           text[] not null default '{}',
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         text,
  -- a resolution is approved only with its signed document
  check (approval_status not in ('approved') or signed_document_id is not null)
);

create table if not exists public.opportunity_sources (
  id                 text primary key,
  name_ar            text not null,
  name_en            text,
  domain             text,
  website            text check (website is null or website ~ '^https://'),
  programs_url       text check (programs_url is null or programs_url ~ '^https://'),
  news_url           text check (news_url is null or news_url ~ '^https://'),
  social             jsonb not null default '{}'::jsonb,
  url_verified       boolean not null default false,
  access_method      text not null default 'manual' check (access_method in ('manual','http_monitor','rss','api','agent_import')),
  check_every_hours  int not null default 24 check (check_every_hours >= 1),
  watch_for          text not null default 'opportunities' check (watch_for in ('opportunities','compliance','both')),
  status             text not null default 'not_configured' check (status in ('active','degraded','failing','not_configured','paused')),
  last_success_at    timestamptz,
  last_failure_at    timestamptz,
  last_error         text,
  consecutive_failures int not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists public.opportunities (
  id                 text primary key check (id ~ '^[A-Z]{2,5}-[0-9A-Z-]{2,20}$'),
  source_id          text references public.opportunity_sources(id) on delete set null,
  program            text not null,
  entity             text,
  category           text not null check (category in ('grant','hiring_support','fee_refund','gov_exemption','accelerator','rnd','repayable_finance','equity','guarantee','cloud_credits','tech_discount','gov_procurement','partnership')),
  description        text,
  potential_value    numeric check (potential_value is null or potential_value >= 0),
  max_support        numeric check (max_support is null or max_support >= 0),
  benefit_type       text check (benefit_type in ('cash','loan','equity','guarantee','credits','discount','exemption','refund','non_financial')),
  announce_date      date,
  open_date          date,
  close_date         date,
  close_date_verified boolean not null default false,
  apply_url          text check (apply_url is null or apply_url ~ '^https://'),
  official_source    text check (official_source is null or official_source ~ '^https://'),
  required_docs      text[] not null default '{}',
  owner_person       text,
  stage              text not null default 'discovered' check (stage in ('discovered','under_review','eligibility_assessment','eligible','preparing_application','submitted','under_evaluation','approved','benefit_received','closed','not_eligible','missing_requirements','upcoming','expired','rejected','withdrawn')),
  eligibility_status text not null default 'unknown' check (eligibility_status in ('eligible','not_eligible','missing_requirements','needs_verification','unknown')),
  eligibility_reasons jsonb not null default '[]'::jsonb,
  required_actions   text,
  effort             text check (effort in ('low','medium','high')),
  strategic          int check (strategic between 1 and 5),
  priority           text check (priority in ('P0','P1','P2')),
  score              int,
  score_parts        jsonb,
  approved_value     numeric check (approved_value is null or approved_value >= 0),
  received_value     numeric check (received_value is null or received_value >= 0),
  last_verified_at   timestamptz,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         text
);

create table if not exists public.opportunity_requirements (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id text not null references public.opportunities(id) on delete cascade,
  label_ar       text not null,
  label_en       text,
  fact           text not null,      -- key from ci_profile_facts()
  op             text not null check (op in ('eq','neq','in','gte','lte','gt','lt','is_true','is_false','has_document')),
  value          jsonb,
  mandatory      boolean not null default true,
  achievable     boolean not null default true,   -- company can act to meet it
  verified       boolean not null default false,  -- the condition itself is confirmed from the official source
  source_url     text check (source_url is null or source_url ~ '^https://'),
  sort           int not null default 0
);

create table if not exists public.opportunity_eligibility_checks (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id text not null references public.opportunities(id) on delete cascade,
  checked_at     timestamptz not null default now(),
  result         text not null,
  details        jsonb not null,
  facts          jsonb not null,
  reason         text
);

create table if not exists public.opportunity_applications (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id text not null references public.opportunities(id) on delete cascade,
  status         text not null default 'preparing' check (status in ('preparing','submitted','under_evaluation','approved','rejected','withdrawn')),
  reference_no   text,
  submitted_at   date,
  decided_at     date,
  requested_value numeric,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     text
);

create table if not exists public.opportunity_benefits (
  id              uuid primary key default gen_random_uuid(),
  opportunity_id  text references public.opportunities(id) on delete set null,
  obligation_id   text references public.compliance_obligations(id) on delete set null,
  kind            text not null check (kind in ('approved_support','received_support','fee_refund','realized_saving','credits_granted','credits_used','loan','equity_investment','exemption')),
  amount          numeric not null check (amount >= 0),
  benefit_date    date,
  txn_id          text,          -- ledger record created for cash actually received
  original_txn_id text,          -- for refunds: the ledger expense being refunded
  note            text,
  created_at      timestamptz not null default now(),
  created_by      text default public.ci_actor()
);

create table if not exists public.agent_configs (
  id            text primary key check (id in ('guardian','radar')),
  name          text not null,
  mission       text,
  schedule_local text not null,
  timezone      text not null default 'Asia/Riyadh',
  enabled       boolean not null default true,
  weights       jsonb,
  max_sources_per_run int not null default 15,
  updated_at    timestamptz not null default now()
);

create table if not exists public.agent_runs (
  id              uuid primary key default gen_random_uuid(),
  agent_id        text not null references public.agent_configs(id),
  trigger         text not null check (trigger in ('scheduled','manual','import','profile_change')),
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  status          text not null default 'running' check (status in ('running','success','partial','failed')),
  sources_checked int not null default 0,
  sources_failed  int not null default 0,
  findings_new    int not null default 0,
  summary         text,
  report          jsonb,
  report_hash     text,
  model           text,
  tokens_in       int,
  tokens_out      int,
  cost_usd        numeric,
  error           text,
  started_by      text default public.ci_actor()
);
create unique index if not exists agent_runs_report_once on public.agent_runs (agent_id, report_hash) where report_hash is not null;

create table if not exists public.agent_findings (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid references public.agent_runs(id) on delete set null,
  agent_id         text not null references public.agent_configs(id),
  kind             text not null check (kind in ('deadline','missing_document','status_change','regulation_change','source_change','source_failure','new_opportunity','opportunity_change','closing_soon','eligibility_change','other')),
  title            text not null,
  detail           text,
  severity         text check (severity in ('critical','high','medium','low','info')),
  obligation_id    text references public.compliance_obligations(id) on delete set null,
  opportunity_id   text references public.opportunities(id) on delete set null,
  suggested_action text,
  owner_hint       text,
  due_date         date,
  source_url       text,
  confidence       numeric check (confidence is null or confidence between 0 and 1),
  dedupe_key       text not null unique,
  status           text not null default 'new' check (status in ('new','in_review','accepted','dismissed')),
  created_at       timestamptz not null default now()
);

create table if not exists public.source_snapshots (
  id            uuid primary key default gen_random_uuid(),
  source_id     text not null references public.opportunity_sources(id) on delete cascade,
  url           text not null,
  request_id    bigint,
  requested_at  timestamptz not null default now(),
  fetched_at    timestamptz,
  status_code   int,
  ok            boolean,
  content_hash  text,
  content_length int,
  page_title    text,
  changed       boolean,
  error         text
);
create index if not exists source_snapshots_by_source on public.source_snapshots (source_id, requested_at desc);

create table if not exists public.review_queue (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('finding','overdue_assessment','reassess_applicability','status_change','rule_change','extraction','opportunity','eligibility_change')),
  title        text not null,
  detail       text,
  obligation_id  text references public.compliance_obligations(id) on delete cascade,
  opportunity_id text references public.opportunities(id) on delete cascade,
  finding_id   uuid references public.agent_findings(id) on delete cascade,
  proposed     jsonb,
  idem_key     text not null unique,
  status       text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by   text,
  decided_at   timestamptz,
  decision_note text,
  created_at   timestamptz not null default now()
);

create table if not exists public.notifications (
  id             uuid primary key default gen_random_uuid(),
  source         text not null check (source in ('compliance','opportunity','guardian','radar','profile')),
  level          text not null check (level in ('plan','review','task','owner','ceo','critical','overdue','info','closing')),
  obligation_id  text references public.compliance_obligations(id) on delete cascade,
  opportunity_id text references public.opportunities(id) on delete cascade,
  occurrence_id  uuid references public.compliance_occurrences(id) on delete cascade,
  title_ar       text not null,
  title_en       text,
  due_date       date,
  person_id      text,     -- people record id
  task_id        text,
  idem_key       text not null unique,
  created_at     timestamptz not null default now(),
  read_at        timestamptz,
  resolved_at    timestamptz
);

create table if not exists public.document_links (
  document_id  text not null references public.corporate_documents(id) on delete cascade,
  target_type  text not null check (target_type in ('obligation','opportunity','task','resolution','profile')),
  target_id    text not null,
  created_at   timestamptz not null default now(),
  created_by   text default public.ci_actor(),
  primary key (document_id, target_type, target_id)
);

create table if not exists public.audit_logs (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      text not null,
  table_name text not null,
  row_id     text,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb
);
create index if not exists audit_logs_row on public.audit_logs (table_name, row_id, at desc);

-- ---------------------------------------------------------------------
-- 3. Audit trail + updated_at on every corporate table
-- ---------------------------------------------------------------------
create or replace function public.ci_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare rid text;
begin
  if tg_op = 'DELETE' then rid := coalesce(to_jsonb(old) ->> 'id', to_jsonb(old) ->> 'document_id');
  else rid := coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'document_id'); end if;
  insert into public.audit_logs (actor, table_name, row_id, action, old_data, new_data)
  values (public.ci_actor(), tg_table_name, rid, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

create or replace function public.ci_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if to_jsonb(new) ? 'updated_by' then new := jsonb_populate_record(new, jsonb_build_object('updated_by', public.ci_actor())); end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['government_entities','corporate_documents','document_versions','compliance_rules','compliance_obligations',
    'compliance_occurrences','compliance_verifications','compliance_payments','corporate_profiles','corporate_resolutions',
    'opportunity_sources','opportunities','opportunity_requirements','opportunity_applications','opportunity_benefits',
    'agent_configs','review_queue','document_links']
  loop
    execute format('drop trigger if exists ci_audit on public.%I', t);
    execute format('create trigger ci_audit after insert or update or delete on public.%I for each row execute function public.ci_audit()', t);
  end loop;
  foreach t in array array['government_entities','corporate_documents','compliance_rules','compliance_obligations','corporate_profiles',
    'corporate_resolutions','opportunity_sources','opportunities','opportunity_applications','agent_configs']
  loop
    execute format('drop trigger if exists ci_touch on public.%I', t);
    execute format('create trigger ci_touch before update on public.%I for each row execute function public.ci_touch()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. Row level security
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['government_entities','corporate_documents','document_versions','compliance_rules','compliance_obligations',
    'compliance_occurrences','compliance_verifications','compliance_payments','corporate_profiles','corporate_profile_history',
    'corporate_resolutions','opportunity_sources','opportunities','opportunity_requirements','opportunity_eligibility_checks',
    'opportunity_applications','opportunity_benefits','agent_configs','agent_runs','agent_findings','source_snapshots',
    'review_queue','notifications','document_links','audit_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists ci_read on public.%I', t);
    execute format('drop policy if exists ci_insert on public.%I', t);
    execute format('drop policy if exists ci_update on public.%I', t);
    execute format('drop policy if exists ci_delete on public.%I', t);
  end loop;

  -- readable by anyone with corporate access
  foreach t in array array['government_entities','corporate_documents','document_versions','compliance_rules','compliance_obligations',
    'compliance_occurrences','compliance_verifications','compliance_payments','corporate_profiles','corporate_profile_history',
    'corporate_resolutions','opportunity_sources','opportunities','opportunity_requirements','opportunity_eligibility_checks',
    'opportunity_applications','opportunity_benefits','agent_configs','agent_runs','agent_findings','source_snapshots',
    'review_queue','notifications','document_links']
  loop
    execute format('create policy ci_read on public.%I for select to authenticated using (public.ci_can(''read''))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  create policy ci_read on public.audit_logs for select to authenticated using (public.ci_can('manage'));
  grant select on public.audit_logs to authenticated;

  -- editable with "edit"; deletes need "manage"
  foreach t in array array['government_entities','corporate_documents','compliance_obligations','compliance_verifications','compliance_payments',
    'corporate_resolutions','opportunity_sources','opportunities','opportunity_requirements','opportunity_applications',
    'opportunity_benefits','document_links']
  loop
    execute format('create policy ci_insert on public.%I for insert to authenticated with check (public.ci_can(''edit''))', t);
    execute format('create policy ci_update on public.%I for update to authenticated using (public.ci_can(''edit'')) with check (public.ci_can(''edit''))', t);
    execute format('create policy ci_delete on public.%I for delete to authenticated using (public.ci_can(''manage''))', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;
  -- document_links can be removed by editors
  drop policy ci_delete on public.document_links;
  create policy ci_delete on public.document_links for delete to authenticated using (public.ci_can('edit'));

  -- manage only: profile, rules, agent settings, review decisions
  foreach t in array array['corporate_profiles','compliance_rules','agent_configs']
  loop
    execute format('create policy ci_insert on public.%I for insert to authenticated with check (public.ci_can(''manage''))', t);
    execute format('create policy ci_update on public.%I for update to authenticated using (public.ci_can(''manage'')) with check (public.ci_can(''manage''))', t);
    execute format('grant insert, update on public.%I to authenticated', t);
  end loop;
  create policy ci_update on public.notifications for update to authenticated using (public.ci_can('read')) with check (public.ci_can('read'));
  grant update (read_at, resolved_at) on public.notifications to authenticated;
  -- document_versions, occurrences, runs, snapshots, history, checks, audit: written only by server functions below
end $$;

-- live updates in the app (rows are still filtered by the policies above)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['compliance_obligations','opportunities','notifications','review_queue','corporate_documents','agent_runs','corporate_resolutions']
    loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Resolutions: approval needs "manage" and, for capital-owner resolutions, a signed document (checked above).
create or replace function public.ci_guard_resolution() returns trigger
language plpgsql as $$
begin
  if new.approval_status in ('approved','revoked','superseded')
     and (tg_op = 'INSERT' or new.approval_status is distinct from old.approval_status)
     and not public.ci_can('manage') then
    raise exception 'Only managers can change a resolution to %', new.approval_status using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists ci_guard on public.corporate_resolutions;
create trigger ci_guard before insert or update on public.corporate_resolutions for each row execute function public.ci_guard_resolution();

-- Opportunities: eligibility and score are computed by the engine only; values come from benefits.
create or replace function public.ci_guard_opportunity() returns trigger
language plpgsql as $$
begin
  if current_setting('ci.internal', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.eligibility_status := 'unknown'; new.eligibility_reasons := '[]'::jsonb; new.score := null; new.score_parts := null;
    new.approved_value := null; new.received_value := null;
  else
    new.eligibility_status := old.eligibility_status; new.eligibility_reasons := old.eligibility_reasons;
    new.score := old.score; new.score_parts := old.score_parts;
    new.approved_value := old.approved_value; new.received_value := old.received_value;
  end if;
  return new;
end $$;
drop trigger if exists ci_guard on public.opportunities;
create trigger ci_guard before insert or update on public.opportunities for each row execute function public.ci_guard_opportunity();

-- Documents: "verified" and "archived" need "manage"; "uploaded" only through ci_add_document_version.
create or replace function public.ci_guard_document() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'record_only' and current_setting('ci.internal', true) is distinct from 'on' then
      raise exception 'A document record starts as record_only; upload a file to change it' using errcode = '42501';
    end if;
    new.current_version := 0;
  elsif new.status is distinct from old.status or new.current_version is distinct from old.current_version then
    if current_setting('ci.internal', true) is distinct from 'on' then
      if new.current_version is distinct from old.current_version then
        raise exception 'Versions change only by uploading' using errcode = '42501';
      end if;
      if new.status in ('verified','archived') and not public.ci_can('manage') then
        raise exception 'Only managers can verify or archive documents' using errcode = '42501';
      end if;
      if new.status = 'uploaded' and old.current_version = 0 then
        raise exception 'Upload a file before marking the document uploaded' using errcode = '42501';
      end if;
      if new.status = 'record_only' and old.current_version > 0 then
        raise exception 'A document with files cannot go back to record_only' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ci_guard on public.corporate_documents;
create trigger ci_guard before insert or update on public.corporate_documents for each row execute function public.ci_guard_document();

-- Obligations: changing applicability / verification to "verified" is a manager decision.
create or replace function public.ci_guard_obligation() returns trigger
language plpgsql as $$
begin
  if current_setting('ci.internal', true) = 'on' then return new; end if;
  if new.verification_status = 'verified' and (tg_op = 'INSERT' or old.verification_status <> 'verified') and not public.ci_can('manage') then
    raise exception 'Only managers can mark an obligation verified' using errcode = '42501';
  end if;
  if new.verification_status = 'verified' and (tg_op = 'INSERT' or old.verification_status <> 'verified') then
    new.last_verified_date := public.ci_today();
  end if;
  return new;
end $$;
drop trigger if exists ci_guard on public.compliance_obligations;
create trigger ci_guard before insert or update on public.compliance_obligations for each row execute function public.ci_guard_obligation();

-- ---------------------------------------------------------------------
-- 5. Private document storage (Supabase Storage)
--    Bucket is private; files are read through short-lived signed URLs.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('corporate-docs', 'corporate-docs', false, 26214400, array['application/pdf','image/png','image/jpeg','image/webp'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

    drop policy if exists "ci docs read" on storage.objects;
    drop policy if exists "ci docs insert" on storage.objects;
    drop policy if exists "ci docs delete" on storage.objects;
    create policy "ci docs read" on storage.objects for select to authenticated
      using (bucket_id = 'corporate-docs' and public.ci_can('read'));
    create policy "ci docs insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'corporate-docs' and public.ci_can('edit')
                  and name ~ '^[A-Z]{2,5}-[0-9A-Z-]{2,20}/v[0-9]+-[0-9a-f-]{36}\.(pdf|png|jpg|webp)$');
    create policy "ci docs delete" on storage.objects for delete to authenticated
      using (bucket_id = 'corporate-docs' and public.ci_can('manage'));
  end if;
end $$;

-- Registers an uploaded file as a new version. The file must exist in the private bucket.
create or replace function public.ci_add_document_version(p_document text, p_path text, p_file_name text, p_mime text, p_size bigint, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v int; vid uuid;
begin
  if not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.corporate_documents where id = p_document) then raise exception 'Unknown document'; end if;
  if p_path !~ ('^' || p_document || '/v[0-9]+-[0-9a-f-]{36}\.(pdf|png|jpg|webp)$') then raise exception 'Invalid storage path'; end if;
  if to_regclass('storage.objects') is not null then
    perform 1 from storage.objects where bucket_id = 'corporate-docs' and name = p_path;
    if not found then raise exception 'File not found in private storage'; end if;
  end if;
  perform set_config('ci.internal', 'on', true);
  select coalesce(max(version), 0) + 1 into v from public.document_versions where document_id = p_document;
  update public.document_versions set archived = true where document_id = p_document and not archived;
  insert into public.document_versions (document_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values (p_document, v, p_path, left(p_file_name, 200), p_mime, p_size, nullif(p_sha256, ''), public.ci_actor()) returning id into vid;
  update public.corporate_documents
     set current_version = v, status = 'uploaded'   -- a new file needs verifying again
   where id = p_document;
  perform set_config('ci.internal', 'off', true);
  return jsonb_build_object('version', v, 'id', vid);
end $$;

-- Every view / download is recorded before a signed URL is issued.
create or replace function public.ci_log_document_access(p_document text, p_action text, p_version int default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ci_can('read') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_action not in ('view','download') then raise exception 'Invalid action'; end if;
  insert into public.audit_logs (actor, table_name, row_id, action, new_data)
  values (public.ci_actor(), 'corporate_documents', p_document, p_action, jsonb_build_object('version', p_version));
end $$;

-- Document history for anyone who can read documents (who uploaded, viewed, downloaded)
create or replace function public.ci_document_activity(p_document text)
returns table (at timestamptz, actor text, action text, version int)
language sql stable security definer set search_path = public as $$
  select a.at, a.actor, case when a.table_name = 'document_versions' then 'upload' else a.action end,
         coalesce((a.new_data ->> 'version')::int, null)
  from public.audit_logs a
  where public.ci_can('read')
    and ((a.table_name = 'corporate_documents' and a.row_id = p_document)
      or (a.table_name = 'document_versions' and a.action = 'insert' and a.new_data ->> 'document_id' = p_document))
  order by a.at desc limit 100;
$$;

-- Change history of an obligation, opportunity or resolution
create or replace function public.ci_row_history(p_table text, p_id text)
returns table (at timestamptz, actor text, action text, changes jsonb)
language sql stable security definer set search_path = public as $$
  select a.at, a.actor, a.action,
    case when a.action = 'update' then
      (select coalesce(jsonb_object_agg(k, jsonb_build_array(a.old_data -> k, a.new_data -> k)), '{}'::jsonb)
       from jsonb_object_keys(a.new_data) k
       where k not in ('updated_at','updated_by') and a.old_data -> k is distinct from a.new_data -> k)
    else null end
  from public.audit_logs a
  where public.ci_can('read') and p_table in ('compliance_obligations','opportunities','corporate_resolutions','corporate_documents')
    and a.table_name = p_table and a.row_id = p_id and a.action in ('insert','update','delete')
  order by a.at desc limit 100;
$$;

-- ---------------------------------------------------------------------
-- 6. Company profile: history + re-evaluation on change
-- ---------------------------------------------------------------------
create or replace function public.ci_profile_facts(p public.corporate_profiles) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company_age_days', case when p.cr_issue_date is null then null else public.ci_today() - p.cr_issue_date end,
    'cr_status', p.cr_status,
    'legal_form', p.legal_form_code,
    'owner_is_saudi', p.owner_is_saudi,
    'owner_legal_share', p.owner_legal_share,
    'activity_class', p.activity_class,
    'activity_codes', to_jsonb(p.activity_codes),
    'activity_codes_known', case when p.activity_codes is null then null else cardinality(p.activity_codes) > 0 end,
    'employees_total', case when p.employees_saudi is null or p.employees_non_saudi is null then null else p.employees_saudi + p.employees_non_saudi end,
    'employees_saudi', p.employees_saudi,
    'revenue_annual', p.revenue_annual_sar,
    'establishment_size', p.establishment_size,
    'size_certificate', p.size_certificate,
    'bank_account_open', case when p.bank_account_status is null then null else p.bank_account_status = 'open' end,
    'gosi_registered', p.gosi_registered,
    'qiwa_subscription', p.qiwa_subscription,
    'vat_registered', p.vat_registered,
    'hq_city', p.hq_city,
    'hq_country', p.hq_country,
    'national_address_known', case when p.national_address is null then null else true end,
    'product_stage', p.product_stage,
    'documents', coalesce((select jsonb_agg(distinct d.category) from public.corporate_documents d where d.status in ('uploaded','verified')), '[]'::jsonb),
    'unverified', to_jsonb(p.unverified_fields)
  );
$$;

create or replace function public.ci_profile_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); events text[] := '{}'; ob record; batch text := gen_random_uuid()::text;
begin
  for k in select jsonb_object_keys(n) loop
    continue when k in ('updated_at','updated_by','change_document_id','change_note');
    if o -> k is distinct from n -> k then
      insert into public.corporate_profile_history (profile_id, field, old_value, new_value, changed_by, document_id, note)
      values (new.id, k, o -> k, n -> k, public.ci_actor(), new.change_document_id, new.change_note);
      events := events || case
        when k in ('employees_saudi','employees_non_saudi') then array['hiring']
        when k in ('revenue_annual_sar') then array['revenue']
        when k in ('activity_class','activity_codes','sector') then array['activity']
        when k in ('owner_legal','owner_legal_share','owner_is_saudi','ultimate_owners','legal_form_code') then array['ownership']
        when k in ('hq_city','national_address') then array['address']
        else array[]::text[] end;
    end if;
  end loop;
  if cardinality(events) > 0 then
    for ob in select * from public.compliance_obligations where trigger_events && events loop
      insert into public.review_queue (kind, title, detail, obligation_id, proposed, idem_key)
      values ('reassess_applicability',
              'إعادة تقييم انطباق: ' || ob.name_ar,
              'تغيّرت بيانات الملف المؤسسي (' || array_to_string(public.ci_arr_and(events, ob.trigger_events), ', ') || '). راجع انطباق الالتزام وحالته.',
              ob.id, jsonb_build_object('events', to_jsonb(events)), 'reassess:' || ob.id || ':' || batch)
      on conflict (idem_key) do nothing;
    end loop;
  end if;
  return null;
end $$;

-- simple array intersection helper
create or replace function public.ci_arr_and(a text[], b text[]) returns text[] language sql immutable as $$
  select coalesce(array(select unnest(a) intersect select unnest(b)), '{}') $$;

drop trigger if exists ci_profile_history on public.corporate_profiles;
create trigger ci_profile_history after update on public.corporate_profiles for each row execute function public.ci_profile_changed();

-- after any profile change, re-evaluate every opportunity (statement level, once per update)
create or replace function public.ci_profile_reeval() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.ci_evaluate_all(); return null; end $$;

-- ---------------------------------------------------------------------
-- 7. Eligibility engine (deterministic)
-- ---------------------------------------------------------------------
create or replace function public.ci_check_requirement(facts jsonb, r public.opportunity_requirements) returns text
language plpgsql immutable as $$
declare f jsonb := facts -> r.fact; ok boolean;
begin
  if r.op = 'has_document' then
    ok := coalesce(facts -> 'documents', '[]'::jsonb) ? (r.value #>> '{}');
  else
    if f is null or jsonb_typeof(f) = 'null' then return 'unknown'; end if;
    ok := case r.op
      when 'eq'       then f = r.value
      when 'neq'      then f <> r.value
      when 'in'       then r.value @> jsonb_build_array(f)
      when 'is_true'  then f = 'true'::jsonb
      when 'is_false' then f = 'false'::jsonb
      when 'gte'      then (f #>> '{}')::numeric >= (r.value #>> '{}')::numeric
      when 'lte'      then (f #>> '{}')::numeric <= (r.value #>> '{}')::numeric
      when 'gt'       then (f #>> '{}')::numeric >  (r.value #>> '{}')::numeric
      when 'lt'       then (f #>> '{}')::numeric <  (r.value #>> '{}')::numeric
    end;
  end if;
  -- an unconfirmed condition, or a fact the company has not verified, cannot be "met"
  if not r.verified or coalesce(facts -> 'unverified', '[]'::jsonb) ? r.fact then
    return case when ok then 'needs_verification' else 'not_met' end;
  end if;
  return case when ok then 'met' else 'not_met' end;
end $$;

create or replace function public.ci_evaluate_opportunity(p_id text) returns text
language plpgsql security definer set search_path = public as $$
declare prof public.corporate_profiles; facts jsonb; r public.opportunity_requirements; res text; det jsonb := '[]'::jsonb;
        n_mand int := 0; n_not int := 0; n_not_fixable int := 0; n_unknown int := 0; overall text; prev text; reasons jsonb := '[]'::jsonb;
begin
  select * into prof from public.corporate_profiles order by id limit 1;
  facts := case when prof.id is null then '{}'::jsonb else public.ci_profile_facts(prof) end;
  select eligibility_status into prev from public.opportunities where id = p_id;
  for r in select * from public.opportunity_requirements where opportunity_id = p_id order by sort, label_ar loop
    res := public.ci_check_requirement(facts, r);
    det := det || jsonb_build_object('id', r.id, 'label_ar', r.label_ar, 'label_en', r.label_en, 'result', res, 'mandatory', r.mandatory, 'fact', r.fact, 'value', facts -> r.fact);
    if r.mandatory then
      n_mand := n_mand + 1;
      if res = 'not_met' then n_not := n_not + 1; if not r.achievable then n_not_fixable := n_not_fixable + 1; end if; end if;
      if res in ('unknown','needs_verification') then n_unknown := n_unknown + 1; end if;
      if res <> 'met' then reasons := reasons || jsonb_build_object('ar', r.label_ar, 'en', r.label_en, 'result', res); end if;
    end if;
  end loop;
  overall := case
    when n_mand = 0 then 'unknown'
    when n_not_fixable > 0 then 'not_eligible'
    when n_not > 0 then 'missing_requirements'
    when n_unknown > 0 then 'needs_verification'
    else 'eligible' end;
  perform set_config('ci.internal', 'on', true);
  update public.opportunities set eligibility_status = overall, eligibility_reasons = reasons where id = p_id;
  perform set_config('ci.internal', 'off', true);
  if prev is distinct from overall then
    insert into public.opportunity_eligibility_checks (opportunity_id, result, details, facts, reason)
    values (p_id, overall, det, facts - 'unverified', 'evaluation');
  end if;
  perform public.ci_score_opportunity(p_id);
  return overall;
end $$;

create or replace function public.ci_score_opportunity(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare o public.opportunities; w jsonb; fit numeric; val numeric; strat numeric; tm numeric; ease numeric; s int; d int;
begin
  select * into o from public.opportunities where id = p_id;
  select coalesce(weights, '{}'::jsonb) into w from public.agent_configs where id = 'radar';
  w := jsonb_build_object('fit', 30, 'value', 25, 'strategic', 20, 'time', 15, 'ease', 10) || coalesce(w, '{}'::jsonb);
  fit := case o.eligibility_status when 'eligible' then 1 when 'missing_requirements' then 0.6 when 'needs_verification' then 0.4 when 'unknown' then 0.3 else 0 end;
  val := case when coalesce(o.max_support, o.potential_value) is null then 0.3
              else least(1, ln(1 + coalesce(o.max_support, o.potential_value)) / ln(1 + 1000000)) end;
  strat := coalesce(o.strategic, 3) / 5.0;
  d := case when o.close_date is null then null else o.close_date - public.ci_today() end;
  tm := case when d is null then 0.4 when d < 0 then 0 when d <= 30 then 1 when d <= 90 then 0.7 else 0.5 end;
  ease := case o.effort when 'low' then 1 when 'medium' then 0.6 when 'high' then 0.3 else 0.5 end;
  s := round(fit * (w ->> 'fit')::numeric + val * (w ->> 'value')::numeric + strat * (w ->> 'strategic')::numeric
             + tm * (w ->> 'time')::numeric + ease * (w ->> 'ease')::numeric);
  perform set_config('ci.internal', 'on', true);
  update public.opportunities
     set score = s,
         score_parts = jsonb_build_object('fit', round(fit * (w ->> 'fit')::numeric), 'value', round(val * (w ->> 'value')::numeric),
                       'strategic', round(strat * (w ->> 'strategic')::numeric), 'time', round(tm * (w ->> 'time')::numeric), 'ease', round(ease * (w ->> 'ease')::numeric))
   where id = p_id and (score is distinct from s or score_parts is null);
  perform set_config('ci.internal', 'off', true);
  return s;
end $$;

create or replace function public.ci_evaluate_all() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; out jsonb := '{}'::jsonb;
begin
  for r in select id from public.opportunities loop
    out := out || jsonb_build_object(r.id, public.ci_evaluate_opportunity(r.id));
  end loop;
  return out;
end $$;

drop trigger if exists ci_profile_reeval on public.corporate_profiles;
create trigger ci_profile_reeval after update on public.corporate_profiles for each statement execute function public.ci_profile_reeval();

-- requirements changed -> evaluate that opportunity
create or replace function public.ci_req_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.ci_evaluate_opportunity(coalesce(new.opportunity_id, old.opportunity_id));
  return null;
end $$;
drop trigger if exists ci_req_changed on public.opportunity_requirements;
create trigger ci_req_changed after insert or update or delete on public.opportunity_requirements for each row execute function public.ci_req_changed();

-- new or edited opportunity -> evaluate it (close date and effort change the score)
create or replace function public.ci_opp_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('ci.internal', true) = 'on' then return null; end if;
  perform public.ci_evaluate_opportunity(new.id);
  return null;
end $$;
drop trigger if exists ci_opp_changed on public.opportunities;
create trigger ci_opp_changed after insert or update on public.opportunities for each row execute function public.ci_opp_changed();

-- approved / received values on an opportunity are the sum of its recorded benefits (never typed by hand)
create or replace function public.ci_benefit_rollup() returns trigger
language plpgsql security definer set search_path = public as $$
declare oid text := coalesce(new.opportunity_id, old.opportunity_id);
begin
  if oid is null then return null; end if;
  perform set_config('ci.internal', 'on', true);
  update public.opportunities set
    approved_value = (select sum(amount) from public.opportunity_benefits where opportunity_id = oid and kind = 'approved_support'),
    received_value = (select sum(amount) from public.opportunity_benefits where opportunity_id = oid and kind in ('received_support','fee_refund','realized_saving','exemption','credits_granted'))
  where id = oid;
  perform set_config('ci.internal', 'off', true);
  return null;
end $$;
drop trigger if exists ci_benefit_rollup on public.opportunity_benefits;
create trigger ci_benefit_rollup after insert or update or delete on public.opportunity_benefits for each row execute function public.ci_benefit_rollup();

-- ---------------------------------------------------------------------
-- 8. Compliance rules engine (deterministic, idempotent)
-- ---------------------------------------------------------------------
create or replace function public.ci_level_for(rule public.compliance_rules, days_left int) returns text
language sql immutable as $$
  select case when days_left < 0 then 'overdue' else
    (select e ->> 'level' from jsonb_array_elements(rule.offsets) e
     where (e ->> 'days')::int >= days_left order by (e ->> 'days')::int asc limit 1) end;
$$;

create or replace function public.ci_ensure_task(p_key text, p_ref text, p_src text, p_title text, p_assignee text, p_priority text, p_due date, p_out text)
returns text language plpgsql security definer set search_path = public as $$
declare tid text; proj text;
begin
  -- 1) a task already created for this exact obligation cycle / alert
  select id into tid from public.records where collection = 'tasks' and data ->> 'ci_key' = p_key limit 1;
  if tid is not null then return tid; end if;
  -- 2) an open task already linked to the same record: link it instead of duplicating
  select id into tid from public.records
   where collection = 'tasks' and data ->> 'ci_ref' = p_ref and coalesce(data ->> 'ci_key', '') = '' and coalesce(data ->> 'status', '') <> 'مكتملة'
   order by updated_at desc limit 1;
  if tid is not null then
    update public.records set data = data || jsonb_build_object('ci_key', p_key), updated_by = 'crewv-engine' where collection = 'tasks' and id = tid;
    return tid;
  end if;
  -- 3) create it, with an id derived from the key (a second run cannot create another)
  tid := 'CI-' || upper(substr(md5(p_key), 1, 8));
  select id into proj from public.records where collection = 'projects' and (id = 'COR' or data ->> 'code' = 'COR') limit 1;
  insert into public.records (collection, id, data, updated_by)
  values ('tasks', tid, jsonb_strip_nulls(jsonb_build_object(
      'title', p_title, 'assignee', p_assignee, 'priority', coalesce(p_priority, 'P1'), 'status', 'مفتوحة',
      'due', to_char(p_due, 'YYYY-MM-DD'), 'created', to_char(public.ci_today(), 'YYYY-MM-DD'), 'updated', to_char(public.ci_today(), 'YYYY-MM-DD'),
      'project', proj, 'out', p_out, 'ci_src', p_src, 'ci_ref', p_ref, 'ci_key', p_key)), 'crewv-engine')
  on conflict (collection, id) do nothing;
  return tid;
end $$;

create or replace function public.ci_run_engine(p_today date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := coalesce(p_today, public.ci_today());
  o record; rl public.compliance_rules; s record; occ public.compliance_occurrences; lvl text; days int; tid text; ceo text;
  n_alerts int := 0; n_tasks int := 0; n_reviews int := 0; n_occ int := 0; n_expired int := 0; c int; items jsonb := '[]'::jsonb;
begin
  perform set_config('ci.internal', 'on', true);
  select ceo_person into ceo from public.corporate_profiles order by id limit 1;

  -- certificates whose date has passed: mark the document expired, nothing else
  -- (an expired certificate does not mean the subscription ended or that there is a violation)
  update public.compliance_obligations set document_status = 'expired'
   where doc_expiry_date < today and document_status in ('valid','unknown');
  get diagnostics n_expired = row_count;

  for o in select * from public.compliance_obligations where applicability = 'applicable' order by id loop
    for s in
      select 'due'::text as stream, o.statutory_due_date as due where o.statutory_due_date is not null
      union all
      select 'expiry', o.doc_expiry_date where o.doc_expiry_date is not null and o.document_status <> 'not_required'
    loop
      select * into rl from public.compliance_rules where id = coalesce(o.rule_id,
        case when s.stream = 'expiry' then 'certificate' when o.frequency = 'monthly' then 'monthly' when o.frequency = 'quarterly' then 'quarterly' else 'default' end) and active;
      if rl.id is null then select * into rl from public.compliance_rules where id = 'default'; end if;

      insert into public.compliance_occurrences (obligation_id, stream, cycle_key, due_date)
      values (o.id, s.stream, s.stream || ':' || s.due, s.due)
      on conflict (obligation_id, cycle_key) do nothing;
      get diagnostics c = row_count; n_occ := n_occ + c;
      select * into occ from public.compliance_occurrences where obligation_id = o.id and cycle_key = s.stream || ':' || s.due;
      continue when occ.status <> 'open';

      days := s.due - today;
      lvl := public.ci_level_for(rl, days);
      continue when lvl is null;   -- not inside any alert window yet

      tid := occ.task_id;
      if days <= rl.task_at_days and tid is null then
        tid := public.ci_ensure_task('cmp:' || o.id || ':' || occ.cycle_key, o.id, 'compliance',
                 case when s.stream = 'expiry' then 'تجديد: ' else 'تنفيذ: ' end || o.name_ar,
                 o.owner_person, case when o.severity = 'critical' or days <= 7 then 'P0' else 'P1' end, s.due,
                 'رفع إثبات التنفيذ واعتماده في مركز الالتزام (' || o.id || ')');
        update public.compliance_occurrences set task_id = tid where id = occ.id;
        n_tasks := n_tasks + 1;
      end if;

      insert into public.notifications (source, level, obligation_id, occurrence_id, title_ar, title_en, due_date, person_id, task_id, idem_key)
      values ('compliance', lvl, o.id, occ.id,
        case lvl when 'overdue' then 'متأخر: ' when 'critical' then 'حرج، غدًا: ' when 'ceo' then 'تصعيد للرئيس التنفيذي: ' else '' end
          || case when s.stream = 'expiry' then 'انتهاء ' else 'استحقاق ' end || o.name_ar,
        case lvl when 'overdue' then 'Overdue: ' when 'critical' then 'Critical, tomorrow: ' when 'ceo' then 'Escalated to CEO: ' else '' end
          || case when s.stream = 'expiry' then 'Expiry of ' else 'Due: ' end || coalesce(o.name_en, o.name_ar),
        s.due, case when lvl in ('ceo','critical','overdue') then coalesce(ceo, o.owner_person) else o.owner_person end, tid,
        'ntf:' || o.id || ':' || occ.cycle_key || ':' || lvl)
      on conflict (idem_key) do nothing;
      get diagnostics c = row_count; n_alerts := n_alerts + c;
      if c > 0 then items := items || jsonb_build_object('obligation', o.id, 'level', lvl, 'due', s.due, 'stream', s.stream); end if;

      if lvl = 'overdue' and rl.escalate_overdue then
        insert into public.review_queue (kind, title, detail, obligation_id, idem_key)
        values ('overdue_assessment', 'تحديد حالة التأخير: ' || o.name_ar,
                'مرّ تاريخ ' || case when s.stream = 'expiry' then 'الانتهاء' else 'الاستحقاق' end || ' ' || s.due
                || ' دون إثبات تنفيذ. حدّد هل التأخير مخالفة فعلية، وأرفق الإثبات أو خطة المعالجة. لا يُصنَّف تلقائيًا مخالفةً.',
                o.id, 'overdue:' || o.id || ':' || occ.cycle_key)
        on conflict (idem_key) do nothing;
        get diagnostics c = row_count; n_reviews := n_reviews + c;
      end if;
    end loop;
  end loop;
  perform set_config('ci.internal', 'off', true);
  return jsonb_build_object('today', today, 'occurrences_new', n_occ, 'alerts_new', n_alerts, 'tasks_linked', n_tasks,
                            'reviews_new', n_reviews, 'documents_marked_expired', n_expired, 'items', items);
end $$;

-- Completing a cycle needs proof (a document) or a documented manual approval by a manager.
-- Recurring obligations roll forward to their next cycle.
create or replace function public.ci_complete_occurrence(p_occurrence uuid, p_document text default null, p_note text default null, p_new_expiry date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare occ public.compliance_occurrences; o public.compliance_obligations; nxt date;
begin
  if not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into occ from public.compliance_occurrences where id = p_occurrence for update;
  if occ.id is null then raise exception 'Unknown occurrence'; end if;
  if occ.status <> 'open' then raise exception 'Already closed'; end if;
  if p_document is null then
    if not public.ci_can('manage') or coalesce(trim(p_note), '') = '' then
      raise exception 'Attach proof, or a manager must record a documented manual approval' using errcode = '42501';
    end if;
  elsif not exists (select 1 from public.corporate_documents where id = p_document and current_version > 0) then
    raise exception 'The proof document has no uploaded file';
  end if;
  perform set_config('ci.internal', 'on', true);
  update public.compliance_occurrences
     set status = 'done', proof_document_id = p_document, completed_by = public.ci_actor(), completed_at = now(),
         completion_note = coalesce(p_note, '') || case when p_document is null then ' [manual approval]' else '' end
   where id = occ.id;
  select * into o from public.compliance_obligations where id = occ.obligation_id;
  if occ.stream = 'due' then
    nxt := case o.frequency when 'annual' then occ.due_date + interval '1 year' when 'fiscal_year_end' then occ.due_date + interval '1 year'
                            when 'monthly' then occ.due_date + interval '1 month' when 'quarterly' then occ.due_date + interval '3 months' else null end;
    update public.compliance_obligations
       set last_done_date = public.ci_today(),
           execution_status = case when nxt is null then 'done' else 'current' end,
           statutory_due_date = coalesce(nxt, statutory_due_date)
     where id = o.id;
  else
    update public.compliance_obligations
       set last_done_date = public.ci_today(),
           doc_expiry_date = coalesce(p_new_expiry, doc_expiry_date), doc_expiry_hijri = case when p_new_expiry is null then doc_expiry_hijri else null end,
           document_status = case when p_new_expiry is not null and p_new_expiry > public.ci_today() then 'valid' else document_status end
     where id = o.id;
  end if;
  update public.notifications set resolved_at = now() where occurrence_id = occ.id and resolved_at is null;
  perform set_config('ci.internal', 'off', true);
  perform public.ci_run_engine(public.ci_today());  -- open the next cycle and its alerts right away
  return jsonb_build_object('done', occ.id, 'next_due', nxt);
end $$;

-- ---------------------------------------------------------------------
-- 9. Source fetcher + change detection (needs the pg_net extension;
--    without it sources stay "not_configured" and runs report it)
-- ---------------------------------------------------------------------
create or replace function public.ci_net_available() returns boolean
language sql stable as $$ select to_regclass('net._http_response') is not null and to_regnamespace('net') is not null $$;

create or replace function public.ci_fetch_sources(p_watch text, p_limit int default 15) returns int
language plpgsql security definer set search_path = public as $$
declare s record; rid bigint; n int := 0; u text;
begin
  if not public.ci_net_available() then return 0; end if;
  for s in
    select * from public.opportunity_sources
     where access_method = 'http_monitor' and status <> 'paused'
       and (watch_for = p_watch or watch_for = 'both')
       and coalesce(programs_url, news_url, website) is not null
       and (last_success_at is null or last_success_at < now() - make_interval(hours => check_every_hours))
       and not exists (select 1 from public.source_snapshots x where x.source_id = opportunity_sources.id and x.fetched_at is null and x.requested_at > now() - interval '1 hour')
     order by coalesce(last_success_at, 'epoch') limit p_limit      -- rate limit per run
  loop
    u := coalesce(s.programs_url, s.news_url, s.website);
    execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)'
      into rid using u, jsonb_build_object('User-Agent', 'CrewvOfficeMonitor/1.0', 'Accept', 'text/html');
    insert into public.source_snapshots (source_id, url, request_id) values (s.id, u, rid);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Collects finished fetches, records health, and flags changed pages for human review.
-- Page content is treated as untrusted data: only a hash, a length and a short title are stored.
create or replace function public.ci_collect_sources(p_run uuid default null, p_agent text default 'guardian') returns jsonb
language plpgsql security definer set search_path = public as $$
declare sn record; resp record; prevhash text; v_ok boolean; chg boolean; nok int := 0; nfail int := 0; nchg int := 0; ttl text; src public.opportunity_sources;
begin
  if not public.ci_net_available() then return jsonb_build_object('checked', 0, 'failed', 0, 'changed', 0, 'connector', 'not_installed'); end if;
  for sn in select * from public.source_snapshots where fetched_at is null and request_id is not null order by requested_at loop
    execute 'select status_code, content, error_msg, timed_out from net._http_response where id = $1' into resp using sn.request_id;
    if resp is null then
      if sn.requested_at < now() - interval '30 minutes' then
        update public.source_snapshots set fetched_at = now(), ok = false, error = 'no response' where id = sn.id;
        resp := null; v_ok := false;
      else continue; end if;
    else
      v_ok := coalesce(resp.status_code between 200 and 299, false) and not coalesce(resp.timed_out, false);
    end if;
    select * into src from public.opportunity_sources where id = sn.source_id;
    if v_ok then
      select content_hash into prevhash from public.source_snapshots
       where source_id = sn.source_id and ok and content_hash is not null and id <> sn.id order by fetched_at desc limit 1;
      ttl := left(regexp_replace(coalesce(substring(resp.content from '(?i)<title[^>]*>([^<]{0,250})</title>'), ''), '\s+', ' ', 'g'), 200);
      chg := prevhash is not null and prevhash <> md5(coalesce(resp.content, ''));
      update public.source_snapshots set fetched_at = now(), status_code = resp.status_code, ok = true,
             content_hash = md5(coalesce(resp.content, '')), content_length = length(coalesce(resp.content, '')), page_title = ttl, changed = chg
       where id = sn.id;
      update public.opportunity_sources set status = 'active', last_success_at = now(), consecutive_failures = 0, last_error = null where id = sn.source_id;
      nok := nok + 1;
      if chg then
        nchg := nchg + 1;
        insert into public.agent_findings (run_id, agent_id, kind, title, detail, severity, source_url, confidence, dedupe_key, suggested_action)
        values (p_run, p_agent, 'source_change', 'تغيّر محتوى صفحة: ' || src.name_ar,
                'تغيّر محتوى الصفحة الرسمية منذ آخر فحص. لم يُستخرج أي شرط أو موعد آليًا؛ راجع الصفحة يدويًا.', 'info', sn.url, 1,
                'chg:' || sn.source_id || ':' || md5(coalesce(resp.content, '')), 'مراجعة الصفحة الرسمية وتحديث السجلات إن لزم')
        on conflict (dedupe_key) do nothing;
      end if;
    else
      update public.source_snapshots set fetched_at = coalesce(fetched_at, now()), status_code = resp.status_code, ok = false,
             error = left(coalesce(resp.error_msg, case when resp.timed_out then 'timeout' else 'HTTP ' || resp.status_code end, 'no response'), 300)
       where id = sn.id;
      update public.opportunity_sources
         set last_failure_at = now(), consecutive_failures = consecutive_failures + 1,
             last_error = left(coalesce(resp.error_msg, 'HTTP ' || resp.status_code, 'no response'), 300),
             status = case when consecutive_failures + 1 >= 3 then 'failing' else 'degraded' end
       where id = sn.source_id;
      nfail := nfail + 1;
    end if;
  end loop;
  return jsonb_build_object('checked', nok + nfail, 'failed', nfail, 'changed', nchg, 'connector', 'pg_net');
end $$;

-- ---------------------------------------------------------------------
-- 10. Agents: Guardian (compliance) and Radar (opportunities)
-- ---------------------------------------------------------------------
create or replace function public.ci_run_guardian(p_trigger text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid uuid; eng jsonb; col jsonb; queued int; nsrc int; st text; summ text; nfind int;
begin
  if p_trigger = 'manual' and not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_trigger not in ('manual','scheduled') then raise exception 'Invalid trigger'; end if;
  insert into public.agent_runs (agent_id, trigger) values ('guardian', p_trigger) returning id into rid;
  begin
    col := public.ci_collect_sources(rid, 'guardian');
    eng := public.ci_run_engine();
    queued := public.ci_fetch_sources('compliance', (select max_sources_per_run from public.agent_configs where id = 'guardian'));
    select count(*) into nsrc from public.opportunity_sources where watch_for in ('compliance','both');
    -- missing documents for applicable obligations
    insert into public.agent_findings (run_id, agent_id, kind, title, detail, severity, obligation_id, suggested_action, dedupe_key)
    select rid, 'guardian', 'missing_document', 'مستند ناقص: ' || o.name_ar, 'الالتزام منطبق ولا يوجد مستند مرفوع مرتبط به.', coalesce(o.severity, 'medium'), o.id,
           'رفع المستند الداعم وربطه بالالتزام', 'missing:' || o.id
      from public.compliance_obligations o
     where o.applicability = 'applicable' and o.document_status in ('missing','unknown')
       and not exists (select 1 from public.document_links l join public.corporate_documents d on d.id = l.document_id
                       where l.target_type = 'obligation' and l.target_id = o.id and d.current_version > 0)
    on conflict (dedupe_key) do nothing;
    get diagnostics nfind = row_count;
    update public.agent_findings set run_id = rid where run_id is null and agent_id = 'guardian';
    st := case when coalesce((col ->> 'connector'), '') <> 'pg_net' or (col ->> 'failed')::int > 0 or (col ->> 'checked')::int = 0 then 'partial' else 'success' end;
    summ := format('Engine: %s new alerts, %s tasks, %s review items. Sources: %s checked, %s failed, %s queued (%s).',
                   eng ->> 'alerts_new', eng ->> 'tasks_linked', eng ->> 'reviews_new', col ->> 'checked', col ->> 'failed', queued,
                   case when col ->> 'connector' = 'pg_net' then 'pg_net' else 'external monitoring not installed: run is partial' end);
    update public.agent_runs set finished_at = now(), status = st, sources_checked = (col ->> 'checked')::int, sources_failed = (col ->> 'failed')::int,
           findings_new = nfind + (eng ->> 'alerts_new')::int, summary = summ,
           report = jsonb_build_object('engine', eng, 'sources', col, 'queued', queued, 'sources_registered', nsrc)
     where id = rid;
  exception when others then
    update public.agent_runs set finished_at = now(), status = 'failed', error = left(sqlerrm, 500) where id = rid;
  end;
  return (select to_jsonb(r) from public.agent_runs r where id = rid);
end $$;

create or replace function public.ci_run_radar(p_trigger text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid uuid; col jsonb; ev jsonb; queued int; o record; d int; lvl text; c int; n_alert int := 0; st text;
begin
  if p_trigger = 'manual' and not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_trigger not in ('manual','scheduled') then raise exception 'Invalid trigger'; end if;
  insert into public.agent_runs (agent_id, trigger) values ('radar', p_trigger) returning id into rid;
  begin
    col := public.ci_collect_sources(rid, 'radar');
    ev := public.ci_evaluate_all();
    -- closing-soon alerts, one per opportunity, close date and window (no repeats when nothing changed)
    for o in select * from public.opportunities where close_date is not null
              and stage not in ('closed','not_eligible','expired','rejected','withdrawn','benefit_received','submitted','under_evaluation','approved') loop
      d := o.close_date - public.ci_today();
      lvl := case when d < 0 then null when d <= 1 then '1' when d <= 7 then '7' when d <= 14 then '14' when d <= 30 then '30' else null end;
      if d < 0 and o.stage <> 'expired' then
        insert into public.review_queue (kind, title, detail, opportunity_id, idem_key)
        values ('opportunity', 'مرّ موعد الإغلاق: ' || o.program, 'تحقق من المصدر الرسمي: هل أُغلق التسجيل أم مُدّد؟', o.id, 'closed:' || o.id || ':' || o.close_date)
        on conflict (idem_key) do nothing;
      end if;
      continue when lvl is null;
      insert into public.notifications (source, level, opportunity_id, title_ar, title_en, due_date, person_id, idem_key)
      values ('opportunity', 'closing', o.id,
              'يغلق خلال ' || lvl || ' يوم: ' || o.program || case when not o.close_date_verified then ' (الموعد غير مؤكد)' else '' end,
              'Closes within ' || lvl || ' days: ' || o.program || case when not o.close_date_verified then ' (date unverified)' else '' end,
              o.close_date, o.owner_person, 'opp:' || o.id || ':' || o.close_date || ':' || lvl)
      on conflict (idem_key) do nothing;
      get diagnostics c = row_count; n_alert := n_alert + c;
    end loop;
    queued := public.ci_fetch_sources('opportunities', (select max_sources_per_run from public.agent_configs where id = 'radar'));
    st := case when coalesce(col ->> 'connector', '') <> 'pg_net' or (col ->> 'failed')::int > 0 or (col ->> 'checked')::int = 0 then 'partial' else 'success' end;
    update public.agent_runs set finished_at = now(), status = st, sources_checked = (col ->> 'checked')::int, sources_failed = (col ->> 'failed')::int,
           findings_new = n_alert,
           summary = format('Eligibility re-evaluated for %s opportunities, %s new closing alerts. Sources: %s checked, %s failed, %s queued (%s).',
                            (select count(*) from jsonb_object_keys(ev)), n_alert, col ->> 'checked', col ->> 'failed', queued,
                            case when col ->> 'connector' = 'pg_net' then 'pg_net' else 'external monitoring not installed: run is partial' end),
           report = jsonb_build_object('eligibility', ev, 'sources', col, 'queued', queued)
     where id = rid;
  exception when others then
    update public.agent_runs set finished_at = now(), status = 'failed', error = left(sqlerrm, 500) where id = rid;
  end;
  return (select to_jsonb(r) from public.agent_runs r where id = rid);
end $$;

-- ---------------------------------------------------------------------
-- 11. Import of reports produced by the external Guardian / Radar agents
--     (strict structure, deduplicated; findings go to the review queue,
--      nothing in a report can change a compliance status by itself)
-- ---------------------------------------------------------------------
create or replace function public.ci_import_report(p_report jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ag text; h text; rid uuid; f jsonb; k text; n_new int := 0; n_dup int := 0; i int := 0; c int; fid uuid; errs text[] := '{}';
        kinds text[] := array['deadline','missing_document','status_change','regulation_change','source_change','source_failure','new_opportunity','opportunity_change','closing_soon','eligibility_change','other'];
        sev text; url text; conf numeric; ob text; op text; srcs jsonb;
begin
  if not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_report) <> 'object' then raise exception 'Report must be a JSON object'; end if;
  if octet_length(p_report::text) > 500000 then raise exception 'Report too large (max 500 KB)'; end if;
  ag := lower(p_report ->> 'agent');
  if ag not in ('guardian','radar') then raise exception 'agent must be "guardian" or "radar"'; end if;
  if (p_report ->> 'run_at') is null or (p_report ->> 'run_at') !~ '^\d{4}-\d{2}-\d{2}' then raise exception 'run_at (ISO date-time) is required'; end if;
  if jsonb_typeof(p_report -> 'findings') <> 'array' then raise exception 'findings must be an array'; end if;
  if jsonb_array_length(p_report -> 'findings') > 200 then raise exception 'Too many findings (max 200)'; end if;
  srcs := coalesce(p_report -> 'sources', '[]'::jsonb);
  if jsonb_typeof(srcs) <> 'array' then raise exception 'sources must be an array'; end if;

  h := encode(sha256(convert_to(p_report::text, 'UTF8')), 'hex');
  if exists (select 1 from public.agent_runs where agent_id = ag and report_hash = h) then
    return jsonb_build_object('status', 'duplicate', 'message', 'This report was already imported');
  end if;

  insert into public.agent_runs (agent_id, trigger, started_at, finished_at, status, report, report_hash, model, tokens_in, tokens_out, cost_usd,
                                 sources_checked, sources_failed, summary)
  values (ag, 'import', (p_report ->> 'run_at')::timestamptz, now(),
          case when exists (select 1 from jsonb_array_elements(srcs) s where coalesce((s ->> 'ok')::boolean, false) = false) then 'partial' else 'success' end,
          p_report, h, left(p_report ->> 'model', 80),
          nullif(p_report #>> '{usage,tokens_in}', '')::int, nullif(p_report #>> '{usage,tokens_out}', '')::int, nullif(p_report #>> '{usage,cost_usd}', '')::numeric,
          (select count(*) from jsonb_array_elements(srcs)),
          (select count(*) from jsonb_array_elements(srcs) s where coalesce((s ->> 'ok')::boolean, false) = false),
          left(p_report ->> 'summary', 2000))
  returning id into rid;

  for f in select * from jsonb_array_elements(p_report -> 'findings') loop
    i := i + 1;
    if jsonb_typeof(f) <> 'object' or coalesce(trim(f ->> 'title'), '') = '' then errs := errs || ('finding ' || i || ': title is required'); continue; end if;
    k := coalesce(f ->> 'kind', 'other'); if not k = any(kinds) then k := 'other'; end if;
    sev := lower(f ->> 'severity'); if sev is null or sev not in ('critical','high','medium','low','info') then sev := 'medium'; end if;
    url := f ->> 'source_url'; if url is not null and url !~ '^https?://[^\s<>"]+$' then url := null; end if;
    conf := case when (f ->> 'confidence') ~ '^[0-9.]+$' then least(1, greatest(0, (f ->> 'confidence')::numeric)) end;
    ob := f ->> 'obligation_id'; if ob is not null and not exists (select 1 from public.compliance_obligations where id = ob) then ob := null; end if;
    op := f ->> 'opportunity_id'; if op is not null and not exists (select 1 from public.opportunities where id = op) then op := null; end if;
    insert into public.agent_findings (run_id, agent_id, kind, title, detail, severity, obligation_id, opportunity_id, suggested_action, owner_hint,
                                       due_date, source_url, confidence, dedupe_key, status)
    values (rid, ag, k, left(f ->> 'title', 300), left(f ->> 'detail', 4000), sev, ob, op, left(f ->> 'suggested_action', 1000), left(f ->> 'owner', 120),
            case when (f ->> 'due_date') ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'due_date')::date end, url, conf,
            'imp:' || ag || ':' || md5(lower(k || '|' || coalesce(f ->> 'title', '') || '|' || coalesce(ob, '') || '|' || coalesce(op, '') || '|' || coalesce(f ->> 'due_date', '') || '|' || coalesce(url, ''))),
            'in_review')
    on conflict (dedupe_key) do nothing
    returning id into fid;
    get diagnostics c = row_count;
    if c = 0 then n_dup := n_dup + 1; continue; end if;
    n_new := n_new + 1;
    insert into public.review_queue (kind, title, detail, obligation_id, opportunity_id, finding_id, proposed, idem_key)
    values ('finding', left(f ->> 'title', 300), left(f ->> 'detail', 4000), ob, op, fid,
            jsonb_strip_nulls(jsonb_build_object('suggested_action', left(f ->> 'suggested_action', 1000), 'source_url', url, 'confidence', conf, 'severity', sev)),
            'finding:' || fid)
    on conflict (idem_key) do nothing;
  end loop;

  update public.agent_runs set findings_new = n_new where id = rid;
  return jsonb_build_object('status', 'imported', 'run_id', rid, 'findings_new', n_new, 'findings_duplicate', n_dup, 'errors', to_jsonb(errs));
end $$;

-- Review decisions (manager only). Approving records the decision; changes to rules or statuses
-- are then applied by a person in the relevant screen, so the audit trail shows who did what.
create or replace function public.ci_decide_review(p_id uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare q public.review_queue;
begin
  if not public.ci_can('manage') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_decision not in ('approved','rejected') then raise exception 'Invalid decision'; end if;
  update public.review_queue set status = p_decision, decided_by = public.ci_actor(), decided_at = now(), decision_note = left(p_note, 2000)
   where id = p_id and status = 'pending' returning * into q;
  if q.id is null then raise exception 'Not pending'; end if;
  if q.finding_id is not null then
    update public.agent_findings set status = case when p_decision = 'approved' then 'accepted' else 'dismissed' end where id = q.finding_id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 12. Executive dashboard (one call, computed on the server)
-- ---------------------------------------------------------------------
create or replace function public.ci_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := public.ci_today(); res jsonb; ob jsonb; op jsonb; fin jsonb; ag jsonb;
begin
  if not public.ci_can('read') then raise exception 'Not allowed' using errcode = '42501'; end if;
  with o as (
    select x.*,
      (select min(c.due_date) from public.compliance_occurrences c where c.obligation_id = x.id and c.status = 'open') as open_due,
      least(x.statutory_due_date, x.doc_expiry_date) as next_date
    from public.compliance_obligations x
  ), scored as (
    select o.*,
      (o.applicability = 'applicable' and o.execution_status in ('done','current') and o.verification_status = 'verified'
        and o.document_status not in ('expired','missing') and coalesce(o.open_due, t + 1) >= t) as compliant,
      (o.applicability <> 'unknown' and o.execution_status <> 'unknown' and o.document_status <> 'unknown'
        and o.payment_status <> 'unknown' and o.owner_person is not null and o.verification_status <> 'unverified') as complete
    from o
  )
  select jsonb_build_object(
    'total', count(*),
    'applicable', count(*) filter (where applicability = 'applicable'),
    'unknown_applicability', count(*) filter (where applicability = 'unknown'),
    'conditional', count(*) filter (where applicability = 'conditional'),
    'compliant_verified', count(*) filter (where compliant),
    'needs_review', count(*) filter (where verification_status in ('pending_verification','unverified','disputed') or applicability = 'unknown'),
    'documents_expired', count(*) filter (where document_status = 'expired'),
    'overdue', count(*) filter (where applicability = 'applicable' and open_due < t),
    'due_7', count(*) filter (where applicability = 'applicable' and next_date between t and t + 7),
    'due_30', count(*) filter (where applicability = 'applicable' and next_date between t and t + 30),
    'due_90', count(*) filter (where applicability = 'applicable' and next_date between t and t + 90),
    'critical_risks', count(*) filter (where severity = 'critical' and not compliant and applicability in ('applicable','unknown')),
    'pending_dates', count(*) filter (where not dates_verified and (statutory_due_date is not null or doc_expiry_date is not null)),
    -- health: verified-compliant / (applicable + unknown applicability); unknown never counts as compliant
    'health', case when count(*) filter (where applicability in ('applicable','unknown')) = 0 then null
                   else round(100.0 * count(*) filter (where compliant) / count(*) filter (where applicability in ('applicable','unknown'))) end,
    'data_completeness', case when count(*) = 0 then null else round(100.0 * count(*) filter (where complete) / count(*)) end
  ) into ob from scored;

  select jsonb_build_object(
    'expected_fees', (select sum(amount) from public.compliance_payments where kind = 'budgeted'),
    'expected_fees_30', (select sum(p.amount) from public.compliance_payments p join public.compliance_obligations o on o.id = p.obligation_id
                         where p.kind = 'budgeted' and least(o.statutory_due_date, o.doc_expiry_date, o.internal_target_date) between t and t + 30),
    'paid_fees', (select sum(amount) from public.compliance_payments where kind = 'actual'),
    'approved_support', (select sum(amount) from public.opportunity_benefits where kind = 'approved_support'),
    'received_support', (select sum(amount) from public.opportunity_benefits where kind = 'received_support'),
    'refunds_received', (select sum(amount) from public.opportunity_benefits where kind = 'fee_refund'),
    'realized_savings', (select sum(amount) from public.opportunity_benefits where kind in ('realized_saving','exemption')),
    'credits_granted', (select sum(amount) from public.opportunity_benefits where kind = 'credits_granted'),
    'credits_used', (select sum(amount) from public.opportunity_benefits where kind = 'credits_used'),
    'loans', (select sum(amount) from public.opportunity_benefits where kind = 'loan'),
    'equity', (select sum(amount) from public.opportunity_benefits where kind = 'equity_investment'),
    'potential_benefit', (select sum(coalesce(max_support, potential_value)) from public.opportunities
                          where stage not in ('closed','not_eligible','expired','rejected','withdrawn','benefit_received'))
  ) into fin;

  select jsonb_build_object(
    'total', count(*),
    'open', count(*) filter (where (open_date is null or open_date <= t) and (close_date is null or close_date >= t) and stage not in ('closed','expired','withdrawn','rejected','upcoming')),
    'eligible', count(*) filter (where eligibility_status = 'eligible'),
    'missing_requirements', count(*) filter (where eligibility_status = 'missing_requirements'),
    'needs_verification', count(*) filter (where eligibility_status in ('needs_verification','unknown')),
    'closing_30', count(*) filter (where close_date between t and t + 30 and stage not in ('closed','expired','withdrawn','rejected')),
    'submitted', count(*) filter (where stage in ('submitted','under_evaluation','approved','benefit_received')),
    'approved', count(*) filter (where stage in ('approved','benefit_received'))
  ) into op from public.opportunities;

  select jsonb_object_agg(a.id, (select to_jsonb(r) - 'report' from public.agent_runs r where r.agent_id = a.id order by r.started_at desc limit 1)) into ag
    from public.agent_configs a;

  return jsonb_build_object('today', t, 'obligations', ob, 'finance', fin, 'opportunities', op, 'agents', coalesce(ag, '{}'::jsonb),
    'reviews_pending', (select count(*) from public.review_queue where status = 'pending'));
end $$;

-- ---------------------------------------------------------------------
-- 13. Function permissions
-- ---------------------------------------------------------------------
revoke all on function public.ci_level(), public.ci_can(text), public.ci_profile_facts(public.corporate_profiles),
  public.ci_add_document_version(text, text, text, text, bigint, text), public.ci_log_document_access(text, text, int),
  public.ci_document_activity(text), public.ci_row_history(text, text), public.ci_evaluate_opportunity(text), public.ci_score_opportunity(text), public.ci_evaluate_all(),
  public.ci_ensure_task(text, text, text, text, text, text, date, text), public.ci_run_engine(date),
  public.ci_complete_occurrence(uuid, text, text, date), public.ci_fetch_sources(text, int), public.ci_collect_sources(uuid, text),
  public.ci_run_guardian(text), public.ci_run_radar(text), public.ci_import_report(jsonb), public.ci_decide_review(uuid, text, text),
  public.ci_dashboard() from public, anon;

grant execute on function public.ci_level(), public.ci_can(text), public.ci_add_document_version(text, text, text, text, bigint, text),
  public.ci_log_document_access(text, text, int), public.ci_document_activity(text), public.ci_row_history(text, text),
  public.ci_complete_occurrence(uuid, text, text, date), public.ci_import_report(jsonb), public.ci_decide_review(uuid, text, text),
  public.ci_dashboard() to authenticated;

-- manual runs from the app go through these wrappers (they check "edit" themselves)
create or replace function public.ci_run_agent(p_agent text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_agent = 'guardian' then return public.ci_run_guardian('manual');
  elsif p_agent = 'radar' then return public.ci_run_radar('manual');
  else raise exception 'Unknown agent'; end if;
end $$;
create or replace function public.ci_reevaluate() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.ci_can('edit') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return public.ci_evaluate_all();
end $$;
revoke all on function public.ci_run_agent(text), public.ci_reevaluate() from public, anon;
grant execute on function public.ci_run_agent(text), public.ci_reevaluate() to authenticated;

-- ---------------------------------------------------------------------
-- 14. Generic reference data (no company data here)
-- ---------------------------------------------------------------------
insert into public.compliance_rules (id, name_ar, name_en, offsets, task_at_days) values
  ('default',     'افتراضي',        'Default',
   '[{"days":1,"level":"critical"},{"days":7,"level":"ceo"},{"days":14,"level":"owner"},{"days":30,"level":"task"},{"days":60,"level":"review"},{"days":90,"level":"plan"}]', 30),
  ('certificate', 'شهادات وتجديد',   'Certificates and renewals',
   '[{"days":1,"level":"critical"},{"days":7,"level":"ceo"},{"days":14,"level":"task"},{"days":30,"level":"review"}]', 14),
  ('monthly',     'التزام شهري',     'Monthly',
   '[{"days":1,"level":"critical"},{"days":3,"level":"owner"},{"days":7,"level":"task"}]', 7),
  ('quarterly',   'التزام ربع سنوي', 'Quarterly',
   '[{"days":1,"level":"critical"},{"days":7,"level":"ceo"},{"days":14,"level":"owner"},{"days":21,"level":"task"},{"days":45,"level":"review"}]', 21)
on conflict (id) do nothing;

insert into public.agent_configs (id, name, mission, schedule_local, weights) values
  ('guardian', 'Crewv Guardian', 'حماية كروڤ من المخالفات وفوات الاستحقاقات والتغييرات النظامية المؤثرة.', '08:00', null),
  ('radar',    'Crewv Radar',    'رصد فرص الدعم والتمويل والمزايا وتقييم ملاءمتها لكروڤ.', '09:00',
   '{"fit":30,"value":25,"strategic":20,"time":15,"ease":10}')
on conflict (id) do nothing;

insert into public.government_entities (id, name_ar, name_en, website, kind) values
  ('MC',     'وزارة التجارة',                         'Ministry of Commerce',                 'https://mc.gov.sa', 'government'),
  ('ZATCA',  'هيئة الزكاة والضريبة والجمارك',          'ZATCA',                                'https://zatca.gov.sa', 'government'),
  ('GOSI',   'المؤسسة العامة للتأمينات الاجتماعية',     'GOSI',                                 'https://www.gosi.gov.sa', 'government'),
  ('HRSD',   'وزارة الموارد البشرية والتنمية الاجتماعية (قوى)', 'HRSD / Qiwa',                 'https://qiwa.sa', 'platform'),
  ('SPL',    'سبل (العنوان الوطني)',                   'SPL (National Address)',               'https://splonline.com.sa', 'semi_government'),
  ('MOMAH',  'وزارة البلديات والإسكان (بلدي)',          'Ministry of Municipalities (Balady)',  'https://balady.gov.sa', 'government'),
  ('CHAMBER','الغرفة التجارية',                        'Chamber of Commerce',                  null, 'semi_government'),
  ('SAIP',   'الهيئة السعودية للملكية الفكرية',         'SAIP',                                 'https://www.saip.gov.sa', 'government'),
  ('SDAIA',  'سدايا (حماية البيانات الشخصية)',          'SDAIA (PDPL)',                         'https://sdaia.gov.sa', 'government'),
  ('MONSHAAT','منشآت',                                 'Monsha''at',                           'https://www.monshaat.gov.sa', 'government'),
  ('CCHI',   'مجلس الضمان الصحي',                      'Council of Health Insurance',          'https://www.chi.gov.sa', 'government'),
  ('BANK',   'البنك التجاري',                          'Commercial bank',                      null, 'bank'),
  ('OWNER',  'مالك رأس المال',                         'Capital owner',                        null, 'private'),
  ('INTERNAL','داخلي',                                 'Internal',                             null, 'private')
on conflict (id) do nothing;

-- Source registry: websites are the entities' public homepages. Program / news pages and social accounts
-- are added from the app after checking them; url_verified marks the ones confirmed by search.
insert into public.opportunity_sources (id, name_ar, name_en, website, url_verified, watch_for, access_method) values
  ('SRC-MONSHAAT', 'منشآت', 'Monsha''at', 'https://www.monshaat.gov.sa', true, 'both', 'manual'),
  ('SRC-NTDP', 'برنامج تطوير التقنية الوطني NTDP', 'National Technology Development Program', null, false, 'opportunities', 'manual'),
  ('SRC-RDIA', 'هيئة تنمية البحث والتطوير والابتكار RDIA', 'RDIA', 'https://rdia.gov.sa', false, 'opportunities', 'manual'),
  ('SRC-MCIT', 'وزارة الاتصالات وتقنية المعلومات', 'MCIT', 'https://mcit.gov.sa', true, 'opportunities', 'manual'),
  ('SRC-HRDF', 'صندوق تنمية الموارد البشرية (هدف)', 'HRDF', 'https://www.hrdf.org.sa', false, 'opportunities', 'manual'),
  ('SRC-SDAIA', 'سدايا', 'SDAIA', 'https://sdaia.gov.sa', false, 'both', 'manual'),
  ('SRC-DGA', 'هيئة الحكومة الرقمية', 'Digital Government Authority', 'https://dga.gov.sa', false, 'opportunities', 'manual'),
  ('SRC-CST', 'هيئة الاتصالات والفضاء والتقنية', 'CST', 'https://www.cst.gov.sa', false, 'both', 'manual'),
  ('SRC-SMEBANK', 'بنك المنشآت الصغيرة والمتوسطة', 'SME Bank', 'https://smebank.gov.sa', true, 'opportunities', 'manual'),
  ('SRC-SDB', 'بنك التنمية الاجتماعية', 'Social Development Bank', 'https://www.sdb.gov.sa', false, 'opportunities', 'manual'),
  ('SRC-KAFALAH', 'كفالة', 'Kafalah', 'https://kafalah.gov.sa', true, 'opportunities', 'manual'),
  ('SRC-SVC', 'الشركة السعودية للاستثمار الجريء SVC', 'Saudi Venture Capital', 'https://svc.com.sa', false, 'opportunities', 'manual'),
  ('SRC-WAED', 'وعد للاستثمار الجريء', 'Wa''ed Ventures', 'https://www.aramco.com/en/what-we-do/commercial-ecosystems/waed-ventures', true, 'opportunities', 'manual'),
  ('SRC-MISK', 'مسك', 'Misk', 'https://misk.org.sa', false, 'opportunities', 'manual'),
  ('SRC-KACST', 'مدينة الملك عبدالعزيز للعلوم والتقنية', 'KACST', 'https://www.kacst.gov.sa', false, 'opportunities', 'manual'),
  ('SRC-ETIMAD', 'منصة اعتماد', 'Etimad', 'https://etimad.sa', false, 'opportunities', 'manual'),
  ('SRC-AWS', 'AWS Activate', 'AWS', 'https://aws.amazon.com/startups', false, 'opportunities', 'manual'),
  ('SRC-MSFT', 'Microsoft for Startups', 'Microsoft', 'https://www.microsoft.com/en-us/startups', false, 'opportunities', 'manual'),
  ('SRC-GCP', 'Google for Startups Cloud', 'Google Cloud', 'https://cloud.google.com/startup', false, 'opportunities', 'manual'),
  ('SRC-ORACLE', 'Oracle for Startups', 'Oracle', 'https://www.oracle.com/startup/', false, 'opportunities', 'manual'),
  ('SRC-AIPROV', 'مزودو نماذج الذكاء الاصطناعي', 'AI model providers', null, false, 'opportunities', 'manual')
on conflict (id) do nothing;

-- Initial opportunities to monitor. None is assumed open, and Crewv is not assumed eligible.
insert into public.opportunities (id, source_id, program, entity, category, benefit_type, official_source, stage, priority, notes, close_date, close_date_verified) values
  ('OPP-001', 'SRC-MONSHAAT', 'مبادرة استرداد', 'منشآت', 'fee_refund', 'refund',
   'https://www.monshaat.gov.sa', 'under_review', 'P0',
   'أولوية عاجلة: التحقق من الموعد المتداول 31 ديسمبر 2026، ومن شروط الملكية والنشاط والشهادة والحساب البنكي من الدليل التعريفي الرسمي قبل اعتماد أي موعد أو أهلية.',
   '2026-12-31', false),
  ('OPP-002', 'SRC-MONSHAAT', 'شهادة حجم المنشأة', 'منشآت', 'gov_exemption', 'non_financial', 'https://www.monshaat.gov.sa', 'discovered', 'P1',
   'غير متوفرة حاليًا لعدم وجود موظفين نشطين. تُعاد الدراسة عند تسجيل أول موظف، دون افتراض إصدارها.', null, false),
  ('OPP-003', 'SRC-MONSHAAT', 'مزايا منشآت', 'منشآت', 'tech_discount', 'discount', 'https://www.monshaat.gov.sa', 'discovered', 'P2', null, null, false),
  ('OPP-004', 'SRC-MONSHAAT', 'جدير', 'منشآت', 'gov_exemption', 'non_financial', 'https://www.monshaat.gov.sa', 'discovered', 'P2', 'التحقق من نطاق البرنامج وشروطه من المصدر الرسمي.', null, false),
  ('OPP-005', 'SRC-HRDF', 'دعم التوظيف من هدف', 'صندوق تنمية الموارد البشرية', 'hiring_support', 'cash', null, 'discovered', 'P1', 'مرتبط بقرار التوظيف الأول.', null, false),
  ('OPP-006', 'SRC-NTDP', 'برامج NTDP', 'برنامج تطوير التقنية الوطني', 'grant', 'cash', null, 'discovered', 'P1', null, null, false),
  ('OPP-007', 'SRC-RDIA', 'منح RDIA', 'هيئة تنمية البحث والتطوير والابتكار', 'rnd', 'cash', null, 'discovered', 'P2', null, null, false),
  ('OPP-008', null, 'برامج الأرصدة السحابية', 'AWS / Microsoft / Google Cloud / Oracle', 'cloud_credits', 'credits', null, 'discovered', 'P1', 'سجل منفصل لكل مزود عند بدء التقديم.', null, false),
  ('OPP-009', 'SRC-SMEBANK', 'برامج التمويل', 'بنك المنشآت / كفالة / بنك التنمية الاجتماعية', 'repayable_finance', 'loan', 'https://smebank.gov.sa', 'discovered', 'P2', 'تمويل مسترد: لا يُحتسب دعمًا أو إيرادًا.', null, false),
  ('OPP-010', 'SRC-ETIMAD', 'التأهيل للمنافسات الحكومية', 'منصة اعتماد', 'gov_procurement', 'non_financial', null, 'discovered', 'P1', null, null, false)
on conflict (id) do nothing;

-- Conditions named by management for Istirdad. They are NOT confirmed from the official guide yet
-- (verified = false), so the engine can never return "eligible" for them until a manager confirms them.
insert into public.opportunity_requirements (opportunity_id, label_ar, label_en, fact, op, value, mandatory, achievable, verified, sort)
select * from (values
  ('OPP-001', 'السجل التجاري نشط', 'Commercial registration is active', 'cr_status', 'eq', '"active"'::jsonb, true, true, false, 1),
  ('OPP-001', 'شروط الملكية (حسب الدليل الرسمي)', 'Ownership conditions (per the official guide)', 'owner_is_saudi', 'is_true', null, true, false, false, 2),
  ('OPP-001', 'النشاط ضمن الأنشطة المشمولة', 'Activity is covered', 'activity_codes_known', 'is_true', null, true, true, false, 3),
  ('OPP-001', 'شهادة حجم المنشأة', 'Establishment size certificate', 'size_certificate', 'is_true', null, true, true, false, 4),
  ('OPP-001', 'حساب بنكي تجاري مفتوح', 'Commercial bank account open', 'bank_account_open', 'is_true', null, true, true, false, 5),
  ('OPP-002', 'وجود موظفين نشطين', 'Has active employees', 'employees_total', 'gte', '1'::jsonb, true, true, false, 1),
  ('OPP-005', 'وجود موظفين سعوديين', 'Has Saudi employees', 'employees_saudi', 'gte', '1'::jsonb, true, true, false, 1)
) v(opportunity_id, label_ar, label_en, fact, op, value, mandatory, achievable, verified, sort)
where not exists (select 1 from public.opportunity_requirements r where r.opportunity_id = v.opportunity_id and r.fact = v.fact);

select public.ci_evaluate_all();

commit;
