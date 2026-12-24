-- The daily table must hold every visit and every conversion, once.
select *
from (
  select
    (select sum(visits) from {{ ref('channels_daily') }}) as daily_visits,
    (select count(*) from {{ ref('visits') }}) as all_visits,
    (select sum(conversions) from {{ ref('channels_daily') }}) as daily_conversions,
    (select count(*) from {{ ref('conversions') }}) as all_conversions
) t
where coalesce(daily_visits, 0) <> all_visits or coalesce(daily_conversions, 0) <> all_conversions
