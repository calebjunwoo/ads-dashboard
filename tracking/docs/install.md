# Installing it for a client

One tracking server per client. Expect half a day the first time, most of it in the ad platforms' settings.

## 1. Run the server

Any machine with Docker and a disk that survives restarts: a small VM, Fly.io or Railway with a volume, or the client's own server.

With the dashboard, from the repository root:

```bash
cp tracking/.env.example tracking/.env   # set INGEST_TOKEN
# in the root .env: TRACKING_ADMIN_TOKEN=<16+ random characters>
docker compose --profile tracking up -d --build
curl localhost:3001/health   # {"ok":true,"deadLetters":0}
```

The dashboard's Connections page then shows the tracking status. Without the dashboard, build `tracking/` on its own and set `ADMIN_TOKEN` in `tracking/.env`.

Put it behind HTTPS on a subdomain of the client's site, for example `track.client.com`, and set `PUBLIC_URL` to that address. A subdomain of the site keeps the browser tag first-party. If a proxy or load balancer sits in front, set `TRUST_PROXY=true` so the client IP comes from `X-Forwarded-For`; leave it `false` otherwise, or a browser could put any address there.

The server keeps its SQLite files in `/data`: the dedup window, orders already sent, CRM stages, payments, dead letters and counts. Losing them means a repeated webhook could send an order twice, so the disk has to persist. Platforms that wipe the disk on every deploy (plain Cloud Run, for example) are not suitable without a mounted volume.

## 2. Connect the inputs

Turn on only what the client uses. An input with no secret set answers 404.

**Shopify.** Create a custom app with the `read_orders` scope and subscribe it to `orders/paid` (and `refunds/create`, if the dashboard's Ideas page is used), pointing at `https://track.client.com/shop/shopify`. Put the app's client secret in `SHOPIFY_WEBHOOK_SECRET`. If the client also runs Shopify's own Meta or Google channel with its server-side sending on, turn that destination off here (`DESTINATIONS=ga4`, for example), or the platform receives two server copies with different IDs and counts both.

**WooCommerce.** WooCommerce → Settings → Advanced → Webhooks: topic "Order updated", delivery URL `https://track.client.com/shop/woo`, and a secret that also goes in `WOO_WEBHOOK_SECRET`. The server sends an order the first time it reaches processing or completed, and never again for that order.

**Consent and click IDs on orders.** Orders carry no ad consent. The server reads it from order attributes (`note_attributes` on Shopify, `meta_data` on WooCommerce) named `_ad_storage` and `_ad_user_data`, with values `granted` or `denied`. The storefront has to write them at checkout, from its consent banner. Orders without them use `SHOP_DEFAULT_CONSENT`, which is `denied`: Meta and Google then receive nothing and GA4 receives the event without personal data. Change it only where the client has a legal basis to send without a recorded choice. The same attributes can carry `_gclid`, `_fbp`, `_fbc` and `_ga_client_id`. Without them, the server takes `gclid` and `fbclid` from Shopify's landing page URL when present.

**The campaign idea on orders.** For the dashboard's [Ideas page](../../docs/ideas.md), the storefront also writes `_idea_id`. On Shopify, where the consent banner reports a choice:

```html
<script>
  const id = sst.idea({ ad_storage: "granted" }); // pass the visitor's real choice
  if (id) fetch("/cart/update.js", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attributes: { _idea_id: id } }) });
</script>
```

**Lead forms on the site.** Add the tag and call it when the form is sent:

```html
<script src="https://track.client.com/tag.js" async></script>
<script>
  // after the form is accepted; consent comes from the site's banner
  const id = sst.track("Lead", { email: form.email.value }, { ad_storage: "granted", ad_user_data: "granted" });
  fbq("track", "Lead", {}, { eventID: id }); // same ID, so Meta counts it once
</script>
```

List the site in `ALLOWED_ORIGINS` (`https://client.com,https://www.client.com`). Browser posts may only be web events, at most 10 per request and `BROWSER_EVENTS_PER_MINUTE` per IP.

**Servers.** Anything else (a backend, a booking system) posts to `/events` with `Authorization: Bearer <INGEST_TOKEN>`.

**HubSpot and Salesforce.** See the README; set `HUBSPOT_CLIENT_SECRET` or `SALESFORCE_WEBHOOK_SECRET` to turn them on.

## 3. Destinations

| Destination | Settings |
|---|---|
| Meta | `META_PIXEL_ID`, `META_ACCESS_TOKEN` (a system user token from Business Manager) |
| Google Ads | `GOOGLE_CUSTOMER_ID`, `GOOGLE_CONVERSION_ACTION`, `GOOGLE_DEVELOPER_TOKEN`, and an OAuth client with a refresh token (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`). Add `GOOGLE_LOGIN_CUSTOMER_ID` when access goes through a manager account |
| GA4 | `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` (Admin → Data streams → Measurement Protocol API secrets) |

The server refuses to start in `test` or `live` mode until every setting for every destination in `DESTINATIONS` is present, and lists the missing ones.

Then follow [go-live.md](go-live.md).
