-- Optional targets used by the diagnosis page.
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS monthly_budget numeric(14, 2) CHECK (monthly_budget IS NULL OR monthly_budget > 0);
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS min_spend numeric(14, 2) CHECK (min_spend IS NULL OR min_spend >= 0);
