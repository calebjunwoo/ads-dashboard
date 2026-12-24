-- One ID per campaign idea (PL014), followed from the ad to the payment.
CREATE TABLE IF NOT EXISTS ideas (
  id text PRIMARY KEY CHECK (id ~ '^[A-Z]{2,4}[0-9]{3}$'),
  name text NOT NULL,
  created_by text REFERENCES "user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Each ad once, with the idea it belongs to now. Renaming an ad moves its whole history.
CREATE TABLE IF NOT EXISTS ads (
  provider text NOT NULL CHECK (provider IN ('google', 'meta')),
  account_id text NOT NULL,
  ad_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ad', 'asset_group')),
  campaign_id text NOT NULL,
  campaign_name text NOT NULL,
  name text NOT NULL,
  idea_id text,
  name_id text,
  link_id text,
  status text NOT NULL CHECK (status IN ('linked', 'name_only', 'link_only', 'conflict', 'none', 'unchecked')),
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, account_id, ad_id)
);

CREATE TABLE IF NOT EXISTS daily_ad_spend (
  date date NOT NULL,
  provider text NOT NULL,
  account_id text NOT NULL,
  ad_id text NOT NULL,
  spend numeric(14, 4) NOT NULL DEFAULT 0,
  PRIMARY KEY (date, provider, account_id, ad_id),
  FOREIGN KEY (provider, account_id, ad_id) REFERENCES ads ON DELETE CASCADE
);

-- Money received, one row per payment; refunds are negative. The customer is a keyed hash, never a name or an email.
CREATE TABLE IF NOT EXISTS payments (
  source text NOT NULL CHECK (source IN ('tracking', 'upload')),
  payment_id text NOT NULL,
  customer text NOT NULL,
  paid_on date NOT NULL,
  amount numeric(14, 4) NOT NULL,
  currency char(3) NOT NULL,
  idea_id text,
  is_new boolean,
  seq bigint, -- the tracking server's row number, to ask only for newer ones
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, payment_id)
);
CREATE INDEX IF NOT EXISTS payments_paid_on ON payments (paid_on);

-- Month totals a person read off Ads Manager, Google Ads or the payment provider, in that account's currency.
CREATE TABLE IF NOT EXISTS control_totals (
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  kind text NOT NULL CHECK (kind IN ('google', 'meta', 'payments')),
  account_id text NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  entered_by text REFERENCES "user"(id) ON DELETE SET NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, kind, account_id)
);
