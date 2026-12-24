-- The table the tracking server writes to, and a role that can add rows and nothing else.
-- Run once as an owner. Then give the role a password and use it in WAREHOUSE_URL:
--   \password tracking_writer
create schema if not exists tracking;

create table if not exists tracking.events (
  message_id   text primary key,
  type         text not null check (type in ('track', 'page', 'identify')),
  event        text not null,
  user_id      text,
  anonymous_id text,
  occurred_at  timestamptz not null,
  received_at  timestamptz not null,
  source       text not null,
  country      text,
  device       text not null,
  ad_consent   boolean,
  context      jsonb not null default '{}',
  properties   jsonb not null default '{}',
  traits       jsonb not null default '{}',
  check (user_id is not null or anonymous_id is not null)
);
create index if not exists events_occurred_at on tracking.events (occurred_at);

do $$ begin
  create role tracking_writer login;
exception when duplicate_object then null;
end $$;
revoke all on schema tracking from public;
grant usage on schema tracking to tracking_writer;
grant insert on tracking.events to tracking_writer;
