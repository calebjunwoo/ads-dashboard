# server-side-tracking

A small server that takes conversion events from a website and from a CRM, checks them, and sends them to Meta, Google Ads and GA4 in the format each one expects.

A private version of this pipeline is in use across more than 50 client accounts. This public version runs on sample data and sends nothing to a real ad account unless you set it up to.

## What it handles

- **One event schema.** Purchase, Lead and CompleteRegistration, with a `schema_version`. An event that fails the schema is rejected with the field and rule that failed. The value that was sent is never echoed back.
- **Counting each conversion once.** The browser pixel and the server usually report the same purchase. Copies with the same event name and `event_id` inside a 48-hour window are dropped before any request is made.
- **Personal data.** Emails are trimmed and lowercased and phones put into E.164 before SHA-256 hashing. Meta gets the phone digits without the plus sign and Google gets them with it; Google also gets Gmail addresses without dots in the local part. Raw emails and phones never reach a request, a log line or the dead-letter store.
- **Consent.** Meta and Google only receive an event when `ad_user_data` and `ad_storage` are granted. GA4 receives the consent flags with the event and no personal data.
- **Failures.** 429, 5xx and network errors are retried with exponential backoff, and Retry-After is respected. Other 4xx responses are not retried. Each request carries an idempotency key (`<destination>:<event_id>`). Requests that run out of retries go to a dead-letter store that `POST /replay` resends.
- **CRM webhooks.** HubSpot (signature v3) and Salesforce (a Flow HTTP callout signed with HMAC) both map to one internal lead record. The server scores the lead, picks an owner by region and company size, and promotes a strong lead to MQL. A move to customer becomes an offline Purchase event, sent once.

## Run it

```bash
npm install
cp .env.example .env    # set the three secrets
npm start               # mock platforms, port 3000
```

```bash
curl -X POST localhost:3000/events -H 'content-type: application/json' -d '{
  "schema_version": 1, "event_id": "ord_1001", "event_name": "Purchase",
  "event_time": 1765700000, "source": "server",
  "user": { "email": "jane@example.com", "gclid": "Cj0K...", "ga_client_id": "555.666" },
  "consent": { "ad_storage": "granted", "ad_user_data": "granted" },
  "value": 49.5, "currency": "AUD" }'
```

Endpoints: `POST /events` (one event or up to 100), `POST /crm/hubspot`, `POST /crm/salesforce`, `POST /replay` (needs `Authorization: Bearer <ADMIN_TOKEN>`).

By default the server talks to an in-process mock of the three platforms that checks request shapes and fails at configurable rates. `TRANSPORT=http` sends real requests with credentials from the environment, and it refuses to start without a Meta test event code.

## How it was checked

`npm test` runs 55 unit and HTTP tests. `npm run validate -- 5000 1` pushes simulated traffic through the real pipeline: 5,000 purchases, about 65% reported by both the pixel and the server, 3% retried by the client, 2% malformed, and 15% without ad consent. The mock platforms fail at the rates in each row. This is the script's output, unedited:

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
- No real account was called for this README. The request formats follow the platforms' public documentation and are covered by tests, but documentation and APIs change.
- The lead scoring weights and the routing table are examples. Real ones come from a sales team.
- Salesforce sends no signature on its own; the HMAC header is a convention the Flow has to be set up to send.
- There is no browser tag here, no tag manager container and no hosted deployment.

## Layout

```text
src/schema.ts        event schema and rejection reasons
src/identity.ts      email and phone normalization, hashing
src/dedup.ts         event_id window (SQLite)
src/consent.ts       consent rules per destination
src/destinations.ts  Meta CAPI, Google enhanced conversions, GA4 request builders
src/delivery.ts      retries, idempotency keys, dead letters, replay
src/crm.ts           HubSpot and Salesforce adapters, scoring, routing, offline conversions
src/server.ts        HTTP endpoints
src/transport.ts     mock and HTTP transports
scripts/validate.ts  the check above
```
