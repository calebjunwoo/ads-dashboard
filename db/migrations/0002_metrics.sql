-- One row per instance: chosen once at setup.
CREATE TABLE IF NOT EXISTS instance_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  currency char(3) NOT NULL,
  time_zone text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ad_accounts (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'meta')),
  account_id text NOT NULL,
  name text NOT NULL,
  manager_id text,
  currency char(3),
  time_zone text,
  enabled boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, account_id)
);

-- Re-pulled days replace earlier values through the primary key.
CREATE TABLE IF NOT EXISTS daily_campaign_metrics (
  date date NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google', 'meta')),
  account_id text NOT NULL,
  campaign_id text NOT NULL,
  campaign_name text NOT NULL,
  spend numeric(14, 4) NOT NULL DEFAULT 0,
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  conversions numeric(14, 4) NOT NULL DEFAULT 0,
  revenue numeric(14, 4) NOT NULL DEFAULT 0,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, provider, account_id, campaign_id)
);
CREATE INDEX IF NOT EXISTS daily_campaign_metrics_account_date ON daily_campaign_metrics (provider, account_id, date);

CREATE TABLE IF NOT EXISTS sync_runs (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  provider text NOT NULL,
  account_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('ok', 'error')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  rows integer NOT NULL DEFAULT 0,
  error text,
  finished_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_runs_account ON sync_runs (provider, account_id, finished_at DESC);
