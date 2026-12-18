# Cross-channel ads dashboard

[![CI](https://github.com/calebjunwoo/cross-channel-ads-dashboard/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/calebjunwoo/cross-channel-ads-dashboard/actions/workflows/verify.yml)

A Next.js and TypeScript app that connects Google Ads and Meta Ads through their official OAuth flows and shows each signed-in user's campaign performance side by side. It only reads data. Nothing in the app can change a campaign, a budget or a bid.

I use a version of this with client ad accounts in my consulting work. This repository contains no client data or credentials, and none are in its history.

## Problem

Small teams that run both Google and Meta usually compare results by exporting two reports into a spreadsheet. The platforms name metrics differently, count conversions differently and report in different time zones, so the spreadsheet is slow to build and easy to get wrong. Many clients also won't hand a third-party tool full access to their ad accounts.

## Run it

Requirements: Node 20+ and PostgreSQL. Copy `.env.example` to `.env` and fill it in, then:

```bash
npm install
npm run db:migrate   # applies numbered migrations in db/migrations; safe to re-run
npm run dev
```

`.env.example` documents every variable. Google needs a developer token and an OAuth client; Meta needs an app with `ads_read`. A live deployment also needs `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` set to the public origin, the OAuth redirect URIs registered for that origin, and `CRON_SECRET` for the daily sync.

To look around without any account, run `npm run dev` and open `/demo`. It shows the overview on generated sample data and needs no database.

After signing in: choose the workspace currency and time zone (every ISO 4217 currency and IANA time zone is available), connect Google Ads and Meta, and add the ad accounts to sync. A daily job (`/api/sync`, scheduled in `vercel.json`) pulls 30 days on the first run and then re-pulls the last 7 days each time, because platforms keep revising conversions. The overview reads from Postgres, not from the ad APIs.

### Store and analytics

Platforms report the revenue they attribute to their own ads, and Google and Meta often both claim the same sale. Connecting the store puts the revenue it actually took next to theirs:

- **Shopify**: create a custom app in the store's admin with the `read_orders` scope only, then paste the store domain and the Admin API token under Connections. Daily orders and revenue after refunds are grouped on the workspace calendar; test and cancelled orders are left out.
- **GA4**: connect Google Analytics (read-only `analytics.readonly` scope; enable the Analytics Admin and Data APIs in the same Google Cloud project and register `/api/connect/ga4/callback`), then choose a property. GA4 supplies sessions, and revenue when there is no Shopify store.

The overview then shows store revenue, orders, MER (store revenue ÷ ad spend), ad cost per order, and how many times the store's revenue the platforms claim.

### Diagnosis

The Diagnosis page compares each campaign's last 7 days with the 28 before and lists what needs a look: ROAS or cost per conversion moving the wrong way, spend with no conversions, falling click-through on Meta, campaigns that look held back by their budget, monthly budget pacing, and a shift in how much revenue the platforms claim against the store. Each finding shows the numbers behind it, a rough size in money and a suggested action. The rules and thresholds are written out in `docs/diagnosis.md`; they point at where to look and do not prove a cause.

### Currencies

Each workspace reports in one currency. Accounts and stores in other currencies are converted with the European Central Bank's daily reference rates (fetched through Frankfurter during the sync; weekends use the last earlier rate). For a currency the ECB does not cover, or to match a finance team's rate, set a manual rate under Connections; it applies from its date until a newer one. An account with no usable rate is left out of the totals and named on the page rather than counted at the wrong value.

## Design choices

- Each user signs in to their own workspace (Better Auth, email and password).
- They connect Google Ads (`adwords` scope) and Meta Ads (`ads_read`) through the platforms' own consent screens. The app lists the ad accounts that person can already see, including accounts under a Google Ads manager (MCC) ID.
- OAuth tokens are encrypted with AES-256-GCM before they reach Postgres. Report routes look up connections by the signed-in user's ID, so one user cannot request another user's account. Disconnecting an account deletes its stored token.
- Google and Meta responses are normalized into one schema (spend, impressions, clicks, conversions, revenue). The dashboard shows spend, revenue, ROAS, CPA and CTR for a date range, plus a campaign table. Conversion definitions differ by platform (Meta uses purchases, then leads; Google uses the account's primary conversions), and the dashboard says so below the totals.

### Architecture

Next.js (App Router) with TypeScript, Tailwind CSS and PostgreSQL. Route handlers live in `app/`, provider and auth logic in `lib/`, migrations in `db/`, and tests in `tests/`.

## Verification

- 60 Node tests cover token encryption and tamper detection, Google and Meta normalization (including account currency), OAuth state, the sync windows and error redaction for ad accounts and stores, currency and time zone validation, GA4 report parsing, Shopify daily grouping by local day after refunds, exchange-rate lookup (cross rates, weekend gaps, manual overrides), combining Shopify and GA4, period comparison, the campaign table, the sample data, and each diagnosis rule (including that it stays quiet on steady data and finds the problems planted in the sample). Five of them run against a real Postgres when `TEST_DATABASE_URL` is set (CI starts one).
- Playwright tests on desktop and mobile check the sign-in page, that `/dashboard` and `/overview` redirect anonymous visitors, and the demo overview: sample-data label, KPIs, the store comparison, campaign filter, search and date range, and the demo diagnosis page.
- CI runs on every push and pull request: unit tests, production build, type check, the smoke test, `npm audit`, a small Semgrep rule set and a gitleaks scan of the full Git history.

```bash
npm test
npm run typecheck
npm run build
```

## Scope

The public version's live Google Ads, Meta, GA4, Shopify and exchange-rate calls, real OAuth sign-in and cross-user isolation against a real database have not been verified here; parsing and calculations are tested against fixtures shaped like the documented responses. A Google developer token needs Google's approval before it works against accounts you don't manage.

## License

MIT. See [LICENSE](LICENSE).
