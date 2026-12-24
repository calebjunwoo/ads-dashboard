{# One row per conversion, credited to the last visit that was not Direct, within the lookback. An order sent twice counts once. #}
with found as (
  select e.*,
    {{ json_text('e.properties', ['order_id']) }} as order_id,
    {{ to_number("coalesce(" ~ json_text('e.properties', ['total']) ~ ", " ~ json_text('e.properties', ['revenue']) ~ ", " ~ json_text('e.properties', ['value']) ~ ")") }} as value,
    upper({{ json_text('e.properties', ['currency']) }}) as currency
  from {{ ref('visit_events') }} e
  where e.type = 'track'
    and e.event in ({% for e in var('conversion_events') %}'{{ e }}'{% if not loop.last %}, {% endif %}{% endfor %})
),
once as (
  select *, row_number() over (partition by source, event, coalesce(order_id, message_id) order by occurred_at, message_id) as copy
  from found
),
candidates as (
  select c.message_id, v.visit_id, v.channel, v.traffic_source, v.medium, v.campaign, v.started_at,
    row_number() over (
      partition by c.message_id
      order by case when v.channel = 'Direct' then 1 else 0 end, v.started_at desc, v.visit_id
    ) as preference
  from once c
  join {{ ref('visits') }} v
    on v.visitor_id = c.visitor_id and v.site = c.source and v.started_at <= c.occurred_at
    and {{ seconds_between('v.started_at', 'c.occurred_at') }} <= {{ var('attribution_days') }} * 86400
  where c.copy = 1
)
select
  c.message_id as conversion_id, c.event as conversion, c.source as site, c.visitor_id, c.visit_id,
  c.occurred_at, {{ local_date('c.occurred_at') }} as day,
  c.order_id, c.value, c.currency,
  a.visit_id as credited_visit_id,
  coalesce(a.channel, 'Direct') as channel,
  coalesce(a.traffic_source, '(direct)') as traffic_source,
  a.medium, a.campaign
from once c
left join candidates a on a.message_id = c.message_id and a.preference = 1
where c.copy = 1
