# Changelog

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
