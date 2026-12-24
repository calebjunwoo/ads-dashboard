{# Which person an anonymous ID turned out to be: the last user ID seen with it. #}
with seen as (
  select anonymous_id, user_id,
    row_number() over (partition by anonymous_id order by occurred_at desc, message_id) as latest
  from {{ ref('stg_events') }}
  where anonymous_id is not null and user_id is not null
)
select anonymous_id, user_id from seen where latest = 1
