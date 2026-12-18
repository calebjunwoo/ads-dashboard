ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS workspace_name text;
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS report_emails text[] NOT NULL DEFAULT '{}';
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS report_slack_ciphertext text;

-- One row per ISO week, so the Monday report goes out once even if the job runs again.
CREATE TABLE IF NOT EXISTS report_runs (
  week text PRIMARY KEY,
  sent_at timestamptz NOT NULL DEFAULT now(),
  channels text[] NOT NULL DEFAULT '{}',
  error text
);
