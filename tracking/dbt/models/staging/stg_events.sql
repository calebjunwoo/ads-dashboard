{# One row per message, with the page and campaign fields pulled out. BigQuery has no primary key to stop a repeated load, so repeats are dropped here on both. #}
with ranked as (
  select *, row_number() over (partition by message_id order by received_at) as copy
  from {{ source('tracking', 'events') }}
  {%- if var('count_from') %}
  where received_at >= cast('{{ var("count_from") }}' as {{ 'timestamp' if target.type == 'bigquery' else 'timestamptz' }})
  {%- endif %}
),
parsed as (
  select
    message_id, type, event, user_id, anonymous_id, occurred_at, received_at, source, country, device, ad_consent,
    {{ json_text('context', ['page', 'url']) }} as page_url,
    {{ json_text('context', ['page', 'path']) }} as page_path,
    {{ json_text('context', ['page', 'referrer']) }} as referrer,
    {{ json_text('context', ['page', 'click_id']) }} as click_id,
    {{ json_text('context', ['locale']) }} as locale,
    properties
  from ranked
  where copy = 1
)
select
  *,
  lower({{ url_param('page_url', 'utm_source') }}) as utm_source,
  lower({{ url_param('page_url', 'utm_medium') }}) as utm_medium,
  {{ url_param('page_url', 'utm_campaign') }} as utm_campaign,
  {{ url_host('page_url') }} as page_host,
  {{ url_host('referrer') }} as referrer_host
from parsed
