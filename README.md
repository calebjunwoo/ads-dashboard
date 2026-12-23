# Ads dashboard

[![CI](https://github.com/calebjunwoo/cross-channel-ads-dashboard/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/calebjunwoo/cross-channel-ads-dashboard/actions/workflows/verify.yml)

A self-hosted marketing dashboard for one company, with the conversion tracking that feeds it. It pulls Google Ads and Meta Ads through their official APIs, sets them against Shopify or GA4 revenue in one currency, flags what changed this week and why, and suggests a budget split with a range on the expected gain. A team signs in with roles; a summary goes out by email and Slack every Monday. It only reads from ad accounts. Nothing in the app can change a campaign, a budget or a bid.

I use a version of this with client ad accounts in my consulting work. This repository contains no client data or credentials, and none are in its history.

## Problem

Small teams that run both Google and Meta usually compare results by exporting two reports into a spreadsheet. The platforms name metrics differently, count conversions differently and report in different time zones, so the spreadsheet is slow to build and easy to get wrong. Many clients also won't hand a third-party tool full access to their ad accounts.

## Run it

Requirements: Node 20+ and PostgreSQL. Copy `.env.example` to `.env` and fill it in, then:

```bash
npm install
npm run db:migrate   # creates the sign-in tables, then applies db/migrations in order; safe to re-run
npm run dev
```

`.env.example` documents every variable. Google needs a developer token and an OAuth client; Meta needs an app with `ads_read`. A live deployment also needs `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` set to the public origin, the OAuth redirect URIs registered for that origin, and `CRON_SECRET` for the daily sync.

**Live demo:** [ads-dashboard-demo-gamma.vercel.app](https://ads-dashboard-demo-gamma.vercel.app), on sample data. It is this repository deployed with `DEMO_ONLY=1`, so every push to `main` updates it.

To put it in front of a team, use one of the two guides: [Vercel with Neon or Supabase](docs/deploy-vercel.md), or [Docker Compose on your own server](docs/deploy-docker.md) (Postgres, the app, migrations and a daily scheduler in one file). [Upgrading](docs/upgrading.md) covers new versions.

To look around without any account, run `npm run dev` and open `/demo`. It shows the overview on generated sample data and needs no database.

After signing in: choose the workspace currency and time zone (every ISO 4217 currency and IANA time zone is available), connect Google Ads and Meta, and add the ad accounts to sync. A daily job (`/api/sync`, scheduled in `vercel.json`, or by the scheduler container under Docker) pulls 180 days on the first run and then re-pulls the last 7 days each time, because platforms keep revising conversions. The overview reads from Postgres, not from the ad APIs.

### Store and analytics

Platforms report the revenue they attribute to their own ads, and Google and Meta often both claim the same sale. Connecting the store puts the revenue it actually took next to theirs:

- **Shopify**: create a custom app in the store's admin with the `read_orders` scope only, then paste the store domain and the Admin API token under Connections. Daily orders and revenue after refunds are grouped on the workspace calendar; test and cancelled orders are left out.
- **GA4**: connect Google Analytics (read-only `analytics.readonly` scope; enable the Analytics Admin and Data APIs in the same Google Cloud project and register `/api/connect/ga4/callback`), then choose a property. GA4 supplies sessions, and revenue when there is no Shopify store.

The overview then shows store revenue, orders, MER (store revenue ÷ ad spend), ad cost per order, and how many times the store's revenue the platforms claim.

### Diagnosis

The Diagnosis page compares each campaign's last 7 days with the 28 before and lists what needs a look: ROAS or cost per conversion moving the wrong way, spend with no conversions, falling click-through on Meta, campaigns that look held back by their budget, monthly budget pacing, and a shift in how much revenue the platforms claim against the store. Each finding shows the numbers behind it, a rough size in money and a suggested action. The rules and thresholds are written out in `docs/diagnosis.md`; they point at where to look and do not prove a cause.

### Budget planner

The Planner page suggests next week's daily budget for the largest campaigns that earn revenue (up to six), keeping the total the same and moving each campaign by at most 30%.

- Each campaign gets its own response curve (carry-over plus diminishing returns), fitted on its own daily spend and the revenue its platform attributes to it. Platform revenue is then scaled to what the store actually recorded, and each curve is scaled to the campaign's last two weeks, so a worn-out campaign is judged on how it does now.
- Campaigns whose spend never varied are kept where they are: the data cannot show what a different budget would do. Lead-generation campaigns without revenue are kept as they are too.
- The expected change in weekly revenue comes with a 5th to 95th percentile range from refits on resampled residuals. If that range includes a loss, the planner recommends no move and says so.
- A recommendation can be saved as proposed changes, approved or rejected, marked applied once someone has made it in Google Ads or Ads Manager, and exported as CSV. Each decision records who made it and when. The app never edits an ad account.

It needs at least 56 days of history; the first sync pulls 180.

**How it was checked.** `node scripts/validate-planner.mjs` runs the planner on the sample data at 24 end dates and scores each recommendation against the curves the sample was generated from. The residual scale behind the range (3) was chosen on the first set of dates; the second set was not used to choose anything. Output, unedited:

| | plans | true weekly gain, median | share of the best possible gain, median | plans that lost money | true gain inside the predicted range | predicted ÷ true, median |
|---|---|---|---|---|---|---|
| budget moved | 24 | 390 | 97% | 0 | 23 of 24 | 0.8 |

| | plans | true weekly gain, median | share of the best possible gain, median | plans that lost money | true gain inside the predicted range | predicted ÷ true, median |
|---|---|---|---|---|---|---|
| budget moved | 24 | 391 | 96% | 0 | 22 of 24 | 0.9 |

An earlier version fitted one model of total store revenue on all campaigns at once, as the budget part of [growth-analytics](https://github.com/calebjunwoo/growth-analytics) does with weekly data. On six months of daily data it could not tell six campaigns apart: 4 of 17 moves lost money and predictions ran five times too high. The per-campaign design above replaced it.

What this check does not cover: the sample's platforms over-credit every campaign by the same share, so calibrating to the store fixes it exactly. Real platforms credit some campaigns (retargeting, brand search) far more generously than others, which this planner cannot see. Before a large move, a geo or holdout test (`growth experiment` in [growth-analytics](https://github.com/calebjunwoo/growth-analytics) designs and reads one) is the way to check it.

### Conversion tracking

`tracking/` holds a server that sends website, Shopify, WooCommerce, HubSpot and Salesforce conversions to Meta CAPI, Google Ads and GA4. It deduplicates them, hashes personal data and checks consent. It runs next to the dashboard (`docker compose --profile tracking up -d`), and Connections shows what reached each platform in the last 7 days, how much consent blocked, what failed, and a button to send failed deliveries again. It can also run on its own. Setup: [tracking/docs/install.md](tracking/docs/install.md).

### Team access

One instance holds one company's data, so it is closed by default. The first person to sign in becomes the owner. Anyone else who signs up sees a "not a member" page until the owner invites them.

- **Owner**: everything below, plus the workspace currency, report recipients and people.
- **Editor**: connects accounts and stores, runs the sync, and proposes, approves and rejects budget changes.
- **Viewer**: reads the overview, diagnosis, planner and proposed changes.

An invite is a one-time link for one email address, valid for 7 days; only a hash of it is stored. It only works when the person signs in with that address. The last owner cannot be demoted or removed.

### Monday report

Every Monday morning in the workspace's time zone, the app sends last week against the week before, the top findings and the planner's suggestion, by email (through Resend; set `RESEND_API_KEY` and `REPORT_FROM_EMAIL`) and to a Slack channel (incoming webhook, stored encrypted). A daily job (`/api/report`) sends it once per ISO week. Connections has a preview and a "send a test now" button.

### Currencies

Each workspace reports in one currency. Accounts and stores in other currencies are converted with the European Central Bank's daily reference rates (fetched through Frankfurter during the sync; weekends use the last earlier rate). For a currency the ECB does not cover, or to match a finance team's rate, set a manual rate under Connections; it applies from its date until a newer one. An account with no usable rate is left out of the totals and named on the page rather than counted at the wrong value.

## Design choices

- One instance is one company's workspace. People sign in with email and password (Better Auth) and get a role; see Team access.
- Editors connect Google Ads (`adwords` scope) and Meta Ads (`ads_read`) through the platforms' own consent screens. The app lists the ad accounts that person can already see, including accounts under a Google Ads manager (MCC) ID. Each person's token stays theirs: only they can add or remove the accounts it reaches, and the synced numbers go into the shared workspace.
- OAuth tokens and the Slack webhook are encrypted with AES-256-GCM before they reach Postgres. Disconnecting deletes the stored token. The app only reads from ad accounts; it never changes a budget or a campaign. Approved budget changes are exported as CSV for someone to apply.
- Google and Meta responses are normalized into one schema (spend, impressions, clicks, conversions, revenue). The dashboard shows spend, revenue, ROAS, CPA and CTR for a date range, plus a campaign table. Conversion definitions differ by platform (Meta uses purchases, then leads; Google uses the account's primary conversions), and the dashboard says so below the totals.

### Architecture

Next.js (App Router) with TypeScript and PostgreSQL. Route handlers live in `app/`, provider and auth logic in `lib/`, migrations in `db/`, and tests in `tests/`.

## Verification

- The tracking server has its own 96 tests in `tracking/`. 89 Node tests cover token encryption and tamper detection, Google and Meta normalization (including account currency), OAuth state, the sync windows and error redaction for ad accounts and stores, currency and time zone validation, GA4 report parsing, Shopify daily grouping by local day after refunds, exchange-rate lookup (cross rates, weekend gaps, manual overrides), combining Shopify and GA4, period comparison, the campaign table, the sample data, each diagnosis rule (including that it stays quiet on steady data and finds the problems planted in the sample), the planner (non-negative least squares, curve recovery, allocation under limits, refusing with too little history, keeping flat campaigns, the no-move rule, store calibration and recent-results scaling) the change approval order, roles and invites (first owner, invite only for its email, once, before expiry, never removing the last owner), and the weekly report (content order, escaping, Slack blocks, Monday in the workspace's time zone, ISO weeks), and the Docker scheduler's daily timing. Nine of them run against a real Postgres when `TEST_DATABASE_URL` is set (CI starts one).
- Playwright tests on desktop and mobile check the sign-in page, that `/dashboard` and `/overview` redirect anonymous visitors, and the demo overview: sample-data label, KPIs, the store comparison, the ROAS split, the funnel and the platform table, campaign filter, search and date range, the demo diagnosis and planner pages, and that `/planner` redirects anonymous visitors. With `E2E_DATABASE_URL` set (CI does), three more sign up real users against a migrated database: the first becomes owner and invites a viewer, a stranger who signs up is turned away and cannot use someone else's invite, and the viewer gets in read-only and cannot reuse the link.
- CI runs on every push and pull request: unit tests, production build, type check, the browser tests, a Docker Compose start-up (migrations applied, demo page served, cron route refuses without the secret, scheduler running, second migration a no-op), `npm audit`, a small Semgrep rule set and a gitleaks scan of the full Git history.

```bash
npm test
npm run typecheck
npm run build
```

## Scope

Sign-in, roles and invites are tested against a real database. The live Google Ads, Meta, GA4, Shopify and exchange-rate calls, the platforms' OAuth consent screens, and email and Slack delivery have not been verified here; parsing and calculations are tested against fixtures shaped like the documented responses. A Google developer token needs Google's approval before it works against accounts you don't manage.

## License

MIT. See [LICENSE](LICENSE).
