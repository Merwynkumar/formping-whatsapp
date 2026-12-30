-- =============================================================================
-- Payments v2: Razorpay auto-confirm (Pro).
-- The form owner connects their OWN Razorpay account by pasting an API key.
-- ResponsePing creates a Razorpay payment link per response with that key;
-- the money still goes straight to the owner. When Razorpay reports the link
-- paid (return redirect, webhook or a status check), the payment turns
-- confirmed by itself and a WhatsApp receipt goes to the respondent.
-- Additive and safe to re-run.
-- =============================================================================

-- One Razorpay connection per owner. Secrets are AES-256-GCM encrypted by the
-- web app with a key that lives only in Vercel (RP_GATEWAY_ENC_KEY), so a
-- database dump alone does not reveal them.
create table if not exists formping.formping_gateway_connections (
  owner_email         text primary key
                        references formping.formping_users (email) on delete cascade,
  provider            text not null default 'razorpay' check (provider in ('razorpay')),
  key_id              text not null check (key_id ~ '^rzp_(test|live)_[A-Za-z0-9]{6,40}$'),
  key_mode            text not null check (key_mode in ('test', 'live')),
  key_secret_enc      text not null check (length(key_secret_enc) <= 600),
  webhook_id          text not null unique check (webhook_id ~ '^[A-Za-z0-9_-]{16,64}$'),
  webhook_secret_enc  text not null check (length(webhook_secret_enc) <= 600),
  webhook_seen_at     timestamptz,
  connected_at        timestamptz not null default now(),
  last_verified_at    timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

alter table formping.formping_gateway_connections enable row level security;
revoke all on formping.formping_gateway_connections from anon, authenticated;
grant all on formping.formping_gateway_connections to service_role;

-- Payment records: allow mode 'razorpay' and keep what auto-confirm needs.
alter table formping.formping_payments drop constraint if exists formping_payments_mode_check;
alter table formping.formping_payments
  add constraint formping_payments_mode_check check (mode in ('upi', 'link', 'razorpay'));

alter table formping.formping_payments drop constraint if exists formping_payments_mode_fields;
alter table formping.formping_payments
  add constraint formping_payments_mode_fields check (
    (mode = 'upi'      and upi_id is not null and payee_name is not null) or
    (mode = 'link'     and link_url is not null) or
    (mode = 'razorpay' and amount_paise is not null)
  );

alter table formping.formping_payments
  add column if not exists gateway_link_id     text check (gateway_link_id is null or length(gateway_link_id) <= 64),
  add column if not exists gateway_link_url    text check (gateway_link_url is null or length(gateway_link_url) <= 300),
  add column if not exists gateway_payment_id  text check (gateway_payment_id is null or length(gateway_payment_id) <= 64),
  add column if not exists gateway_checked_at  timestamptz,
  add column if not exists paid_at             timestamptz,
  add column if not exists confirmed_by        text check (confirmed_by is null or confirmed_by in ('owner', 'gateway')),
  -- Full numbers, encrypted, kept only until the receipt / owner alert is sent.
  add column if not exists respondent_phone_enc text check (respondent_phone_enc is null or length(respondent_phone_enc) <= 300),
  add column if not exists owner_phone_enc      text check (owner_phone_enc is null or length(owner_phone_enc) <= 300),
  add column if not exists receipt_status      text check (receipt_status is null or receipt_status in
                                                  ('sent', 'failed', 'skipped_quota', 'skipped_no_phone')),
  add column if not exists receipt_message_id  text;

create index if not exists formping_payments_gateway_link_idx
  on formping.formping_payments (gateway_link_id) where gateway_link_id is not null;
