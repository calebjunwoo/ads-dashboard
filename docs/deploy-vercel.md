# Deploy on Vercel with a hosted Postgres

This is the shortest path for one company: the app on Vercel, the database on Neon or Supabase, and Vercel Cron for the daily jobs. Expect about 30 minutes, most of it in the Google and Meta developer consoles.

## 1. Database

Create a Postgres database on Neon or Supabase (any Postgres 14 or later works). Copy its connection string. Keep TLS on: the app passes the string to `pg` unchanged, so `sslmode` in the URL decides how the certificate is checked. If the provider's certificate fails to verify, follow the provider's guide for its CA certificate instead of turning verification off.

## 2. Create the tables

From your own machine, with the repository checked out:

```bash
npm install
DATABASE_URL='postgresql://…' npm run db:migrate
```

This creates the sign-in tables and then applies `db/migrations` in order. It is safe to run again; it prints "Database is up to date." when nothing is left.

## 3. Vercel project

Import the repository in Vercel. Under Settings → Environment Variables, add every variable in `.env.example` except the Docker-only ones at the bottom:

| Variable | Value |
|---|---|
| `DATABASE_URL` | the connection string from step 1 |
| `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL` | the public address, for example `https://ads.example.com` |
| `BETTER_AUTH_SECRET` | 32+ random characters |
| `ADS_TOKEN_ENCRYPTION_KEY` | 64 hex characters: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
| `CRON_SECRET` | 16+ random characters. Vercel Cron sends it as a bearer token |
| `GOOGLE_*`, `META_*` | from the developer consoles (step 4) |
| `RESEND_API_KEY`, `REPORT_FROM_EMAIL` | optional, for the Monday email |

Deploy. `vercel.json` already schedules `/api/sync` and `/api/report` once a day (times in UTC).

## 4. Ad platforms

Register these redirect URIs, using your public address:

- Google Ads and GA4: `https://ads.example.com/api/connect/google/callback` and `https://ads.example.com/api/connect/ga4/callback`
- Meta: `https://ads.example.com/api/connect/meta/callback`

Google also needs a developer token, and Google must approve it before it works on accounts outside your own manager account. Meta needs an app with `ads_read`. Shopify uses a custom app's Admin API token with `read_orders`, pasted into the app.

## 5. First sign-in

Open the site and create an account. The first account becomes the owner. Choose the currency and time zone, connect the ad accounts, then invite colleagues from Connections → People. The first sync pulls 180 days; after that, each daily run re-pulls the last 7.

## Upgrading

See [upgrading.md](upgrading.md). In short: run `npm run db:migrate` against the production database before or right after the new version deploys.
