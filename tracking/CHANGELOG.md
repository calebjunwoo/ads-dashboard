# Changelog

## 0.4.0

- The campaign idea's ID: `sst.idea(consent)` in the browser tag, `idea_id` on events, HubSpot `idea_id`, Salesforce `Idea_ID__c`, and the order attribute `_idea_id` or the Shopify landing page. No ad platform receives it.
- A ledger of payments, read by the dashboard through `GET /payments` with the admin token. Customers are stored as a keyed hash.
- Shopify `refunds/create`.

## 0.3.0 (2026-12-24)

- Page views and product events through the Segment HTTP API, into PostgreSQL or BigQuery, with an outbox on disk.
- dbt models for visits, channels and conversions with last non-direct credit.
- `/lite.js`, a cookie-free browser script.
- `Order Completed`, `Signed Up` and `Lead` go on to the ad platforms under the existing consent and deduplication rules.
- A build of the collection part for Vercel.

## 0.2.0 (2026-12-20)

For installing at a client.

- Shopify and WooCommerce order webhooks, with signature checks and one send per order.
- Browser tag at `/tag.js`, with allowed origins, CORS and a per-IP rate limit.
- `SEND_MODE=mock|test|live` and `DESTINATIONS`. Test mode uses Meta test events, Google `validateOnly` and the GA4 validation endpoint.
- Google access tokens refreshed from a refresh token.
- Google partial failures and GA4 validation messages count as failed deliveries, with the reason kept.
- Docker image, Compose file, `/health`, install and go-live guides.

Breaking: `POST /events` now needs `Authorization: Bearer <INGEST_TOKEN>` (or an allowed browser origin). `TRANSPORT=http` is replaced by `SEND_MODE`. HubSpot and Salesforce are off unless their secrets are set; before, a missing secret stopped the server from starting.

## 0.1.0 (2026-12-14)

- Event schema, deduplication, hashing and consent.
- Request builders for Meta CAPI, Google enhanced conversions and GA4.
- Retries, dead letters and replay.
- HubSpot and Salesforce webhooks with scoring, routing and offline conversions.
- Validation script on simulated traffic.
