# Page views and product events

`/events` takes conversions for ad platforms. This part records everything before them: which source brought a visit, what the person did, and which visits led to a conversion. The rows go to a warehouse you own, PostgreSQL or BigQuery, and dbt models turn them into visits and channels.

```text
browser or server ──> /v1/track, /v1/page, /v1/identify, /v1/batch
                        │ checked, personal data removed
                        ├──> outbox on disk ──> PostgreSQL or BigQuery ──> dbt: visits, conversions, channels
                        └──> Order Completed, Signed Up, Lead ──> Meta, Google Ads, GA4 (same rules as /events)
```

## Set it up

1. **Make the table.** PostgreSQL: run [`warehouse/postgres.sql`](../warehouse/postgres.sql), then give the `tracking_writer` role a password. That role can add rows and cannot read them. BigQuery: run [`warehouse/bigquery.sql`](../warehouse/bigquery.sql) and make a service account with the two roles named there.
2. **Set the variables** in `.env`: `WAREHOUSE`, `WRITE_KEYS` (for example `9f2c81d04b7e:website`), and the connection for your warehouse. Restart. The start-up line should say `events into postgres`.
3. **Send events**, in one of two ways:
   - *A Segment library.* The server speaks the Segment HTTP API, so set the library's host. Node: `new Analytics({ writeKey, host: "https://track.example.com" })`.
   - *The cookie-free script.* `<script src="https://track.example.com/lite.js" data-key="WRITE_KEY" defer></script>` sends a page view, and `lite.track("Demo Requested", { plan: "team" })` sends more. List the site in `ALLOWED_ORIGINS`.
4. **Build the models:** `cd dbt && pip install -r requirements.txt && dbt build --profiles-dir . --target postgres`. Set your time zone, conversion events and own domains in `dbt_project.yml`, and `count_from` once your set-up tests are done.

`GET /status` shows how many rows are waiting for the warehouse and the last error.

## What the models answer

| Model | One row per | Use it for |
|---|---|---|
| `visits` | visit | landing page, source, medium, campaign, channel, country, device, whether it converted |
| `conversions` | conversion | value and the visit credited with it |
| `channels_daily` | day, site and channel | the chart in a weekly report |
| `visit_events` | event | paths and funnels |

A new visit starts after 30 minutes without an event. A conversion is credited to the last visit in the previous 30 days that was not Direct. Once someone signs in, their earlier anonymous visits count as theirs. Bots that say so are left out.

## Personal data

- Emails and phones under their usual names are stored as SHA-256 hashes. Anything else shaped like an email is masked. IP addresses, names, street addresses and full user agents are dropped; the device type is kept.
- Only campaign parameters survive in URLs. Click IDs are kept when the message carries ad consent (`context.consent.categoryPreferences.Advertising: true`); without it, only the kind of click ID is stored.
- A conversion goes to Meta and Google Ads only with that same consent. A message that says nothing about consent counts as no consent.
- `lite.js` stores nothing on the visitor's device and stays off for Global Privacy Control and Do Not Track. The price is that two page loads by one person are two visits.

Whether you need a consent banner depends on where your visitors are and what else the site runs. These defaults make that easier. They are not legal advice.

## Decisions

- **Rows wait on disk first.** The sender gets its answer once the row is in a local SQLite outbox, so a slow or broken warehouse costs the visitor nothing.
- **Writes can be repeated.** After a lost answer nobody knows whether the write worked, so it is sent again. PostgreSQL ignores a `message_id` it has. BigQuery gets a job ID made from the rows, and refuses the same job twice.
- **BigQuery uses load jobs, not streaming.** They are free and work without a billing account. Rows arrive every five minutes instead of within seconds.
- **The Segment format, not a new one.** Libraries exist for every platform, and a company that outgrows this server, or already uses Segment or RudderStack, can change the host and keep its code.
- **dbt does the counting.** What a visit is and who gets credit change with the business. Raw events do not, so a rule can change and history is rebuilt.

## On Vercel

`src/serverless.ts` runs collection alone, with no disk: rows go straight to PostgreSQL and an outage answers 503. Import the `tracking` directory as a project and set `WAREHOUSE=postgres`, `WAREHOUSE_URL`, `WRITE_KEYS` and `ALLOWED_ORIGINS`. `WAREHOUSE_CA` takes your database's root certificate.

## How it was checked

- `scripts/check-warehouse.ts` sends 600 made-up visitors from 15 kinds of arrival through the server into a real PostgreSQL. A fifth of the messages are sent twice, clocks are up to three hours wrong, and the warehouse fails a third of the time, half of those after saving. The models must then give back exactly the visits per channel, conversions per channel and revenue that were sent. CI runs it on every change.
- Segment's own Node library sends to the server in a test.
- The BigQuery loader is tested against a stand-in for its jobs API, and CI checks that every model is valid BigQuery SQL. **It has not run against a real BigQuery project yet.**

## In use

[calebjunwoo.com](https://calebjunwoo.com) has run on this since 24 December 2026: `lite.js` on the site, `serverless.ts` on Vercel, an insert-only role on Supabase PostgreSQL. It records page views, opened projects and contact clicks, without cookies. What it collects is on the site's [privacy page](https://calebjunwoo.com/privacy.html).

## Limits

- `group`, `alias` and `screen` calls are rejected.
- One person on two devices is two visitors until both sign in.
- The rate limit counts requests per IP address, so servers should send batches.
- A write key is public, as it is with Segment. Someone who copies it can send false events, from a server too.
