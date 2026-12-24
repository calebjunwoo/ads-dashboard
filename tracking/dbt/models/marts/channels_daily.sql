{# Visits and what they led to, by day, site and channel. Conversions sit on their own day, under the channel credited with them. #}
with visits as (
  select day, site, channel, count(*) as visits, count(distinct visitor_id) as visitors,
    sum(case when actions > 0 then 1 else 0 end) as engaged_visits
  from {{ ref('visits') }}
  group by day, site, channel
),
conversions as (
  select day, site, channel, count(*) as conversions
  from {{ ref('conversions') }}
  group by day, site, channel
)
select
  coalesce(v.day, c.day) as day,
  coalesce(v.site, c.site) as site,
  coalesce(v.channel, c.channel) as channel,
  coalesce(v.visits, 0) as visits,
  coalesce(v.visitors, 0) as visitors,
  coalesce(v.engaged_visits, 0) as engaged_visits,
  coalesce(c.conversions, 0) as conversions
from visits v
full outer join conversions c on c.day = v.day and c.site = v.site and c.channel = v.channel
