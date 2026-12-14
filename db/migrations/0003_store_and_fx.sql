-- GA4 and Shopify credentials live in the same encrypted table as the ad tokens.
ALTER TABLE ad_connections DROP CONSTRAINT IF EXISTS ad_connections_provider_check;
ALTER TABLE ad_connections ADD CONSTRAINT ad_connections_provider_check CHECK (provider IN ('google', 'meta', 'ga4', 'shopify'));

CREATE TABLE IF NOT EXISTS data_sources (
  kind text NOT NULL CHECK (kind IN ('ga4', 'shopify')),
  source_id text NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, source_id)
);

CREATE TABLE IF NOT EXISTS store_daily (
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ga4', 'shopify')),
  source_id text NOT NULL,
  orders numeric(14, 2) NOT NULL DEFAULT 0,
  revenue numeric(14, 4) NOT NULL DEFAULT 0,
  sessions bigint NOT NULL DEFAULT 0,
  currency char(3),
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, kind, source_id)
);

-- 1 base = rate quote. Manual rows override ECB rows for the same day.
CREATE TABLE IF NOT EXISTS fx_rates (
  date date NOT NULL,
  base char(3) NOT NULL,
  quote char(3) NOT NULL,
  rate numeric(20, 8) NOT NULL CHECK (rate > 0),
  source text NOT NULL CHECK (source IN ('ecb', 'manual')),
  PRIMARY KEY (date, base, quote, source)
);

ALTER TABLE sync_runs DROP CONSTRAINT IF EXISTS sync_runs_provider_check;
