-- Budget changes the planner suggested and a person decided on. The app never applies them itself.
CREATE TABLE IF NOT EXISTS proposed_changes (
  id bigserial PRIMARY KEY,
  batch uuid NOT NULL,
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  provider text NOT NULL,
  account_id text NOT NULL,
  campaign_id text NOT NULL,
  campaign_name text NOT NULL,
  daily_from numeric(14, 2) NOT NULL,
  daily_to numeric(14, 2) NOT NULL,
  currency char(3) NOT NULL,
  expected_weekly_low numeric(14, 2),
  expected_weekly_mid numeric(14, 2),
  expected_weekly_high numeric(14, 2),
  note text,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'applied')),
  decided_by text REFERENCES "user"(id) ON DELETE SET NULL,
  decided_at timestamptz
);
CREATE INDEX IF NOT EXISTS proposed_changes_created ON proposed_changes (created_at DESC);
