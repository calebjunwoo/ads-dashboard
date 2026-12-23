-- What each daily sync saw for each recent day. Comparing them shows how long conversions take to arrive.
CREATE TABLE IF NOT EXISTS conversion_snapshots (
  provider text NOT NULL CHECK (provider IN ('google', 'meta')),
  account_id text NOT NULL,
  date date NOT NULL,
  observed_on date NOT NULL,
  conversions numeric(14, 4) NOT NULL DEFAULT 0,
  revenue numeric(14, 4) NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, account_id, date, observed_on)
);
CREATE INDEX IF NOT EXISTS conversion_snapshots_observed ON conversion_snapshots (observed_on);

-- What the business earns from an order or a customer. Drives break-even and target cost.
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS business_model text CHECK (business_model IN ('store', 'subscription', 'b2b'));
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS gross_margin numeric(6, 4) CHECK (gross_margin > 0 AND gross_margin <= 1);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS monthly_revenue numeric(14, 2) CHECK (monthly_revenue > 0);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS monthly_churn numeric(6, 4) CHECK (monthly_churn >= 0 AND monthly_churn <= 1);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS horizon_months integer CHECK (horizon_months > 0);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS payback_months numeric(6, 2) CHECK (payback_months > 0);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS qualify_days integer CHECK (qualify_days >= 0);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS customer_days integer CHECK (customer_days >= 0);

-- Leads or trials by the day they came in, and how many became customers. Totals only: no names, no emails.
CREATE TABLE IF NOT EXISTS campaign_outcomes (
  date date NOT NULL,
  campaign text NOT NULL,
  conversions numeric(14, 2) NOT NULL DEFAULT 0,
  qualified numeric(14, 2) NOT NULL DEFAULT 0,
  customers numeric(14, 2) NOT NULL DEFAULT 0,
  uploaded_by text REFERENCES "user"(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, campaign)
);
