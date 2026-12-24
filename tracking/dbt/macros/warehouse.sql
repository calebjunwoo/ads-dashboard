{# The few places where Postgres and BigQuery differ. #}

{% macro json_text(column, path) %}{{ return(adapter.dispatch('json_text')(column, path)) }}{% endmacro %}
{% macro default__json_text(column, path) %}({{ column }} #>> '{{ "{" ~ path | join(",") ~ "}" }}'){% endmacro %}
{% macro bigquery__json_text(column, path) %}json_value({{ column }}, '$.{{ path | join(".") }}'){% endmacro %}

{# A query parameter from a URL, decoded only for spaces, or null. #}
{% macro url_param(url, name) %}{{ return(adapter.dispatch('url_param')(url, name)) }}{% endmacro %}
{% macro default__url_param(url, name) %}nullif(replace(substring({{ url }} from '[?&]{{ name }}=([^&#]*)'), '+', ' '), ''){% endmacro %}
{% macro bigquery__url_param(url, name) %}nullif(replace(regexp_extract({{ url }}, r'[?&]{{ name }}=([^&#]*)'), '+', ' '), ''){% endmacro %}

{# The host of a URL without www. #}
{% macro url_host(url) %}{{ return(adapter.dispatch('url_host')(url)) }}{% endmacro %}
{% macro default__url_host(url) %}regexp_replace(lower(substring({{ url }} from '^https?://([^/?#:]+)')), '^www\.', ''){% endmacro %}
{% macro bigquery__url_host(url) %}regexp_replace(lower(regexp_extract({{ url }}, r'^https?://([^/?#:]+)')), r'^www\.', ''){% endmacro %}

{% macro matches(value, pattern) %}{{ return(adapter.dispatch('matches')(value, pattern)) }}{% endmacro %}
{% macro default__matches(value, pattern) %}({{ value }} ~ '{{ pattern }}'){% endmacro %}
{% macro bigquery__matches(value, pattern) %}regexp_contains({{ value }}, r'{{ pattern }}'){% endmacro %}

{% macro seconds_between(from, to) %}{{ return(adapter.dispatch('seconds_between')(from, to)) }}{% endmacro %}
{% macro default__seconds_between(from, to) %}extract(epoch from ({{ to }} - {{ from }})){% endmacro %}
{% macro bigquery__seconds_between(from, to) %}timestamp_diff({{ to }}, {{ from }}, second){% endmacro %}

{% macro local_date(at) %}{{ return(adapter.dispatch('local_date')(at)) }}{% endmacro %}
{% macro default__local_date(at) %}(({{ at }}) at time zone '{{ var("time_zone") }}')::date{% endmacro %}
{% macro bigquery__local_date(at) %}date({{ at }}, '{{ var("time_zone") }}'){% endmacro %}

{% macro to_number(value) %}{{ return(adapter.dispatch('to_number')(value)) }}{% endmacro %}
{% macro default__to_number(value) %}(case when {{ value }} ~ '^[0-9]+(\.[0-9]+)?$' then {{ value }}::numeric end){% endmacro %}
{% macro bigquery__to_number(value) %}safe_cast({{ value }} as numeric){% endmacro %}
