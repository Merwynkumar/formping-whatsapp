-- =============================================================================
-- Payments v1: UPI ID or pasted payment link, no gateway keys.
-- ResponsePing never touches the money: the respondent pays the form owner
-- directly. We only keep a record so the owner can see who was asked to pay,
-- who says they paid (UPI reference) and what the owner confirmed.
-- Safe to re-run.
-- =============================================================================

create table if not exists formping.formping_payments (
  id                 uuid primary key default gen_random_uuid(),
  token              text not null unique check (length(token) between 16 and 64),
  owner_email        text not null
                       references formping.formping_users (email) on delete cascade,
  form_id            text not null check (length(form_id) <= 200),
  form_title         text not null default '' check (length(form_title) <= 300),
  response_id        text not null check (length(response_id) <= 200),
  is_test            boolean not null default false,
  mode               text not null check (mode in ('upi', 'link')),
  upi_id             text check (upi_id is null or length(upi_id) <= 256),
  payee_name         text check (payee_name is null or length(payee_name) <= 100),
  link_url           text check (link_url is null or length(link_url) <= 600),
  amount_paise       bigint check (amount_paise is null or (amount_paise > 0 and amount_paise <= 1000000000)),
  currency           text not null default 'INR' check (currency in ('INR')),
  note               text check (note is null or length(note) <= 80),
  respondent_label   text check (respondent_label is null or length(respondent_label) <= 80),
  respondent_phone   text check (respondent_phone is null or length(respondent_phone) <= 32), -- masked
  status             text not null default 'pending'
                       check (status in ('pending', 'sent', 'send_failed', 'opened',
                                         'reference_submitted', 'confirmed', 'rejected')),
  utr                text check (utr is null or length(utr) <= 40),
  meta_message_id    text,
  error              text,
  opened_at          timestamptz,
  reference_at       timestamptz,
  decided_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint formping_payments_mode_fields check (
    (mode = 'upi'  and upi_id is not null and payee_name is not null) or
    (mode = 'link' and link_url is not null)
  )
);

-- One payment request per form response (Apps Script may retry).
create unique index if not exists formping_payments_response_uidx
  on formping.formping_payments (form_id, response_id);
create index if not exists formping_payments_owner_created_idx
  on formping.formping_payments (owner_email, created_at desc);
create index if not exists formping_payments_form_created_idx
  on formping.formping_payments (owner_email, form_id, created_at desc);

alter table formping.formping_payments enable row level security;
revoke all on formping.formping_payments from anon, authenticated;
grant all on formping.formping_payments to service_role;

-- Retention: payment records are kept for 12 months, like delivery logs.
create or replace function formping.purge_formping_logs()
returns integer
language sql
security definer
set search_path = formping, pg_temp
as $$
  with d as (
    delete from formping.formping_message_logs
     where created_at < now() - interval '12 months'
    returning 1
  ), p as (
    delete from formping.formping_payments
     where created_at < now() - interval '12 months'
    returning 1
  )
  select ((select count(*) from d) + (select count(*) from p))::int;
$$;

revoke all on function formping.purge_formping_logs() from public, anon, authenticated;
grant execute on function formping.purge_formping_logs() to service_role;
