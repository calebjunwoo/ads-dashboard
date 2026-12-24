{# Every event from a person, with the visit it belongs to. #}
with people as (
  select e.*, coalesce(e.user_id, v.user_id, e.anonymous_id) as visitor_id
  from {{ ref('stg_events') }} e
  left join {{ ref('stg_visitors') }} v on v.anonymous_id = e.anonymous_id
  where e.device <> 'bot' and e.type <> 'identify'
),
gaps as (
  select *,
    lag(occurred_at) over (partition by source, visitor_id order by occurred_at, message_id) as previous_at
  from people
),
numbered as (
  select *,
    sum(case when previous_at is null or {{ seconds_between('previous_at', 'occurred_at') }} > {{ var('visit_gap_minutes') }} * 60 then 1 else 0 end)
      over (partition by source, visitor_id order by occurred_at, message_id rows between unbounded preceding and current row) as visit_number
  from gaps
)
select
  message_id, type, event, visitor_id, source, visit_number,
  first_value(message_id) over (partition by source, visitor_id, visit_number order by occurred_at, message_id) as visit_id,
  row_number() over (partition by source, visitor_id, visit_number order by occurred_at, message_id) as step,
  occurred_at, page_url, page_path, page_host, referrer, referrer_host, click_id, locale, country, device,
  utm_source, utm_medium, utm_campaign, properties
from numbered
