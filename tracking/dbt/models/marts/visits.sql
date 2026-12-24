{# One row per visit. Source and channel come from its first event. #}
{%- set conversions = var('conversion_events') -%}
{%- set own = var('own_domains') -%}
with first_event as (
  select *,
    case when referrer_host = page_host
      {%- if own %} or referrer_host in ({% for d in own %}'{{ d }}'{% if not loop.last %}, {% endif %}{% endfor %}){% endif %}
      then null else referrer_host end as outside_referrer
  from {{ ref('visit_events') }}
  where step = 1
),
totals as (
  select visit_id,
    max(occurred_at) as last_event_at,
    sum(case when type = 'page' then 1 else 0 end) as page_views,
    sum(case when type = 'track' then 1 else 0 end) as actions,
    sum(case when type = 'track' and event in ({% for e in conversions %}'{{ e }}'{% if not loop.last %}, {% endif %}{% endfor %}) then 1 else 0 end) as conversions
  from {{ ref('visit_events') }}
  group by visit_id
)
select
  f.visit_id, f.visitor_id, f.source as site, f.visit_number,
  f.occurred_at as started_at,
  {{ local_date('f.occurred_at') }} as day,
  t.last_event_at,
  {{ seconds_between('f.occurred_at', 't.last_event_at') }} as seconds,
  f.page_path as landing_path,
  f.outside_referrer as referrer_host,
  coalesce(f.utm_source, f.outside_referrer, '(direct)') as traffic_source,
  f.utm_medium as medium,
  f.utm_campaign as campaign,
  {{ channel('f.utm_medium', 'f.utm_source', 'f.click_id', 'f.outside_referrer') }} as channel,
  f.country, f.device, f.locale,
  t.page_views, t.actions, t.conversions,
  t.conversions > 0 as converted
from first_event f
join totals t on t.visit_id = f.visit_id
