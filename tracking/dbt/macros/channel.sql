{# One channel per visit. A tagged link wins over the referrer, and a click ID over an untagged referrer. #}
{% macro channel(medium, source, click_id, referrer_host) %}
case
  when {{ matches(medium, '^(cpc|ppc|paid|paidsearch|paid_search|sem)$') }}
    then case when {{ matches(source, '(facebook|instagram|meta|linkedin|tiktok|reddit|pinterest|twitter|^x$|^fb$|^ig$)') }} then 'Paid social' else 'Paid search' end
  when {{ matches(medium, '^(paid[_-]?social|social[_-]?paid|cpm|display|banner|video)$') }}
    then case when {{ matches(medium, 'social') }} or {{ matches(source, '(facebook|instagram|meta|linkedin|tiktok|^fb$|^ig$)') }} then 'Paid social' else 'Display' end
  when {{ matches(medium, '^(e-?mail|newsletter)$') }} then 'Email'
  when {{ matches(medium, '^(affiliate|partner|influencer)$') }} then 'Affiliate'
  when {{ matches(medium, '^(social|organic[_-]?social|social[_-]?organic)$') }} then 'Organic social'
  when {{ medium }} is null and {{ click_id }} in ('gclid', 'gbraid', 'wbraid', 'msclkid') then 'Paid search'
  when {{ medium }} is null and {{ click_id }} in ('ttclid', 'li_fat_id') then 'Paid social'
  when {{ matches(referrer_host, '(^|\\.)(chatgpt\\.com|openai\\.com|perplexity\\.ai|claude\\.ai|gemini\\.google\\.com|copilot\\.microsoft\\.com)$') }} then 'AI assistant'
  when {{ matches(referrer_host, '(^|\\.)(google|bing|duckduckgo|yahoo|ecosia|naver|daum|baidu|yandex|qwant|startpage|brave)\\.') }}
    and not {{ matches(referrer_host, '^(mail|docs|drive|calendar|meet)\\.') }} then 'Organic search'
  when {{ matches(referrer_host, '(^|\\.)(facebook|instagram|linkedin|lnkd|t|twitter|x|tiktok|reddit|pinterest|youtube|threads|bsky)\\.(com|in|co|net|app)$') }} then 'Organic social'
  when {{ matches(referrer_host, '^(mail\\.|outlook\\.)') }} then 'Email'
  when {{ source }} is not null or {{ medium }} is not null then 'Other campaign'
  when {{ referrer_host }} is not null then 'Referral'
  else 'Direct'
end
{% endmacro %}
