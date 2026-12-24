# Conversion tracking server

Part of [ads-dashboard](../README.md). It runs beside the dashboard (`docker compose --profile tracking up -d` from the repository root), which shows its delivery counts, or on its own.

A small server with two jobs. It takes conversions from a website, a Shopify or WooCommerce store and a CRM, checks them, and sends them to Meta, Google Ads and GA4 in the format each one expects. It also records page views and product events in a PostgreSQL or BigQuery warehouse you own, with dbt models for visits, channels and what led to a conversion. One instance per client, on any machine with Docker.

A private version of this pipeline is in use across more than 50 client accounts. This public version runs on sample data and sends nothing to a real ad account unless you set it up to.

## What it handles

- **One event schema.** Purchase, Lead and CompleteRegistration, with a `schema_version`. An event that fails the schema is rejected with the field and rule that failed. The value that was sent is never echoed back.
- **Counting each conversion once.** The browser pixel and the server usually report the same purchase. Copies with the same event name and `event_id` inside a 48-hour window are dropped before any request is made.
- **Personal data.** Emails are trimmed and lowercased and phones put into E.164 before SHA-256 hashing. Meta gets the phone digits without the plus sign and Google gets them with it; Google also gets Gmail addresses without dots in the local part. Raw emails and phones never reach a request, a log line or the dead-letter store.
- **Consent.** Meta and Google only receive an event when `ad_user_data` and `ad_storage` are granted. GA4 receives the consent flags with the event and no personal data.
- **Failures.** Google reports rejected rows inside a 200 response, and so does GA4's validation endpoint; both count as failures here, not deliveries. 429, 5xx and network errors are retried with exponential backoff, and Retry-After is respected. Other 4xx responses are not retried. Each request carries an idempotency key (`<destination>:<event_id>`). Requests that run out of retries go to a dead-letter store that `POST /replay` resends.
- **Shop orders.** Shopify `orders/paid` and WooCommerce order webhooks, signature-checked, become one Purchase per order, keyed by the order ID. Test orders and unpaid statuses are ignored. Orders already sent are remembered for good, because WooCommerce fires order updates for weeks. Ad consent comes from order attributes the storefront writes; an order without them counts as consent denied.
- **The browser.** `/tag.js` gives the site `sst.track()`, which posts the event and returns its ID for the Meta pixel, so the browser and server copies match. Browser posts are accepted only from listed origins, only as web events, and at a per-IP rate. The client IP and browser come from the request, not from the page. Click IDs are stored in a first-party cookie only when ad storage is granted.
- **Page views and product events.** Segment's libraries can point at this server. Rows wait on disk until the warehouse has them, and raw emails, phones and IP addresses never get there. [docs/events.md](docs/events.md)
- **Who may send.** Servers need a bearer token. An input with no secret set is off.
- **CRM webhooks.** HubSpot (signature v3) and Salesforce (a Flow HTTP callout signed with HMAC) both map to one internal lead record. The server scores the lead, picks an owner by region and company size, and promotes a strong lead to MQL. A move to customer becomes an offline Purchase event, sent once.

## Run it

From the repository root, with the dashboard:

```bash
cp tracking/.env.example tracking/.env   # set INGEST_TOKEN; TRACKING_ADMIN_TOKEN in the root .env becomes ADMIN_TOKEN
docker compose --profile tracking up -d --build
curl localhost:3001/health
```

On its own: `docker build -t tracking tracking && docker run -p 3000:3000 --env-file tracking/.env -v tracking-data:/data tracking`, or `npm install && npm start` in `tracking/`.

```bash
curl -X POST localhost:3000/events -H "authorization: Bearer $INGEST_TOKEN" -H 'content-type: application/json' -d '{
  "schema_version": 1, "event_id": "ord_1001", "event_name": "Purchase",
  "event_time": 1765700000, "source": "server",
  "user": { "email": "jane@example.com", "gclid": "Cj0K...", "ga_client_id": "555.666" },
  "consent": { "ad_storage": "granted", "ad_user_data": "granted" },
  "value": 49.5, "currency": "AUD" }'
```

Endpoints: `POST /events` (up to 100 events from a server, 10 from a browser), `POST /shop/shopify`, `POST /shop/woo`, `POST /crm/hubspot`, `POST /crm/salesforce`, `POST /v1/track`, `/v1/page`, `/v1/identify` and `/v1/batch`, `GET /tag.js`, `GET /lite.js`, `GET /health`, `GET /payments` (admin token), and `POST /replay` (needs `Authorization: Bearer <ADMIN_TOKEN>`).

`SEND_MODE` decides where events go:

- `mock` (the default): an in-process stand-in for the three platforms that checks request shapes and fails at configurable rates. Nothing leaves the server.
- `test`: the real APIs, without counting anything. Meta files the events under Test events, Google Ads uploads run with `validateOnly`, and GA4 events go to the validation endpoint.
- `live`: real conversions. It refuses to start while a Meta test code is set.

In `test` and `live`, the server will not start until every credential for every destination in `DESTINATIONS` is set, and it names the missing ones. Google access tokens are refreshed from a refresh token as they expire.

Setting it up for a client: [docs/install.md](docs/install.md), then [docs/go-live.md](docs/go-live.md).

## How it was checked

`npm test` runs the unit and HTTP tests. CI also starts it with the dashboard in Docker Compose, sends a signed Shopify order, restarts the container, checks that the same order is not sent again, and checks that the dashboard container can read its status. `npm run validate -- 5000 1` pushes simulated traffic through the real pipeline: 5,000 purchases, about 65% reported by both the pixel and the server, 3% retried by the client, 2% malformed, and 15% without ad consent. The mock platforms fail at the rates in each row. This is the script's output, unedited:

| scenario | copies received | extra copies before dedup | duplicates sent | malformed rejected | Meta delivered (after replay) | Google delivered (after replay) | GA4 delivered (after replay) | denied-consent events sent to ads | dead letters | after replay | raw email in any request |
|---|---|---|---|---|---|---|---|---|---|---|---|
| steady (2% errors, 2% rate limits) | 8462 | 67.4% | 0 | 94 of 94 | 100.0% | 100.0% | 100.0% | 0 | 0 | 0 still failing | no |
| rough (10% errors, 10% rate limits) | 8462 | 67.4% | 0 | 94 of 94 | 100.0% | 100.0% | 100.0% | 0 | 4 | 0 still failing | no |
| Meta down for the first 10% of traffic | 8462 | 67.4% | 0 | 94 of 94 | 100.0% | 100.0% | 100.0% | 0 | 690 | 0 still failing | no |

Reading it:

- About two thirds more copies arrive than there are purchases. None of the extra copies reached a platform.
- Every malformed event was rejected, and no event without consent reached Meta or Google.
- With a 10% error rate and a 10% rate-limit rate, 4 requests still ran out of retries; replay delivered them. A Meta outage over the first 10% of traffic left 690 dead letters, and replay delivered all of them.
- No raw email appears in any request that left the server.

## What this does not show

- The mock platforms accept anything with the right shape. They do not check field values the way Meta or Google do, and they do not tell you match rates. Those depend on the data a real site collects.
- No real account was called for this README, in any mode. The request formats follow the platforms' public documentation and are covered by tests, but documentation and APIs change.
- The lead scoring weights and the routing table are examples. Real ones come from a sales team.
- Salesforce sends no signature on its own; the HMAC header is a convention the Flow has to be set up to send.
- There is no Google Tag Manager template; the tag is a script include.
- Consent and click IDs on shop orders depend on the storefront writing them at checkout. That part is the client's theme, not this server.
- The rate limit is per server process and in memory.

## Layout

```text
src/schema.ts        event schema and rejection reasons
src/identity.ts      email and phone normalization, hashing
src/dedup.ts         event_id window (SQLite)
src/consent.ts       consent rules per destination
src/destinations.ts  Meta CAPI, Google enhanced conversions, GA4 request builders
src/delivery.ts      retries, idempotency keys, dead letters, replay
src/crm.ts           HubSpot and Salesforce adapters, scoring, routing, offline conversions
src/shop.ts          Shopify and WooCommerce orders
src/tag.ts           the browser tag
src/idea.ts          the campaign idea's ID
src/payments.ts      the payment ledger
src/collect.ts       Segment messages cleaned into warehouse rows
src/collector.ts     the /v1 endpoints
src/warehouse.ts     the outbox, PostgreSQL and BigQuery
src/lite.ts          the cookie-free script
src/serverless.ts    collection alone, for Vercel
src/config.ts        settings, checked at start-up
src/google-auth.ts   Google access token refresh
src/server.ts        HTTP endpoints
src/transport.ts     mock and HTTP transports
scripts/validate.ts  the check above
warehouse/           table definitions
dbt/                 visits, channels and conversions
```
