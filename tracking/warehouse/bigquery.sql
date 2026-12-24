-- Run in the BigQuery console with your own project. The service account needs
-- roles/bigquery.jobUser on the project and roles/bigquery.dataEditor on this dataset.
create schema if not exists tracking;

create table if not exists tracking.events (
  message_id   string not null,
  type         string not null,
  event        string not null,
  user_id      string,
  anonymous_id string,
  occurred_at  timestamp not null,
  received_at  timestamp not null,
  source       string not null,
  country      string,
  device       string not null,
  ad_consent   bool,
  context      json,
  properties   json,
  traits       json
)
partition by date(occurred_at)
cluster by source, event;
