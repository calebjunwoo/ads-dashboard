# Ads dashboard

[![CI](https://github.com/calebjunwoo/ads-dashboard/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/calebjunwoo/ads-dashboard/actions/workflows/verify.yml)

A self-hosted dashboard for the person who runs paid acquisition at one company: an online store, a subscription app or a B2B product. It pulls Google Ads and Meta Ads through their official APIs and answers four questions in order.

1. **What happened?** Spend and results in one currency, next to what the store really took.
2. **What changed, and is it real?** Findings that allow for late conversions and for luck, with the cause named.
3. **Does it pay?** Break-even for a store; cost per customer, not per lead, for subscriptions and B2B.
4. **What should I change?** A budget split to edit, with the expected result and its range, and an approval trail.

It only reads from ad accounts. Nothing in the app can change a campaign, a budget or a bid. The repository also holds the tracking server that feeds it: conversions to the ad platforms, and page views and product events into a warehouse you own.

**[Live demo](https://ads-dashboard-demo-gamma.vercel.app)** on sample data, for an [online store](https://ads-dashboard-demo-gamma.vercel.app/demo), a [subscription app](https://ads-dashboard-demo-gamma.vercel.app/demo?b=app) and a [B2B SaaS company](https://ads-dashboard-demo-gamma.vercel.app/demo?b=saas).

![Cost per customer by campaign for the sample B2B company: the cheapest leads come from the campaign that brings no customers](docs/images/economics-b2b.png)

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

The live demo is this repository deployed with `DEMO_ONLY=1`, so every push to `main` updates it.

To put it in front of a team, use one of the two guides: [Vercel with Neon or Supabase](docs/deploy-vercel.md), or [Docker Compose on your own server](docs/deploy-docker.md) (Postgres, the app, migrations and a daily scheduler in one file). [Upgrading](docs/upgrading.md) covers new versions.

To look around without any account, run `npm run dev` and open `/demo`. It shows the overview on generated sample data and needs no database.

After signing in: choose the workspace currency and time zone (every ISO 4217 currency and IANA time zone is available), connect Google Ads and Meta, and add the ad accounts to sync. A daily job (`/api/sync`, scheduled in `vercel.json`, or by the scheduler container under Docker) pulls 180 days on the first run and then re-pulls the last 30 days each time, because platforms keep adding conversions to past days. The overview reads from Postgres, not from the ad APIs.

### Store and analytics

Platforms report the revenue they attribute to their own ads, and Google and Meta often both claim the same sale. Connecting the store puts the revenue it actually took next to theirs:

- **Shopify**: create a custom app in the store's admin with the `read_orders` scope only, then paste the store domain and the Admin API token under Connections. Daily orders and revenue after refunds are grouped on the workspace calendar; test and cancelled orders are left out.
- **GA4**: connect Google Analytics (read-only `analytics.readonly` scope; enable the Analytics Admin and Data APIs in the same Google Cloud project and register `/api/connect/ga4/callback`), then choose a property. GA4 supplies sessions, and revenue when there is no Shopify store.

The overview then shows store revenue, orders, MER (store revenue ÷ ad spend), ad cost per order, and how many times the store's revenue the platforms claim.

### Diagnosis

The Diagnosis page lists what changed and what to do about it. Three things keep it from crying wolf:

- **Late conversions.** Each sync records what every recent day looked like. From that the app learns how fast this account's conversions arrive, and does not mistake yesterday's gap for a drop.
- **Luck.** A 40% fall on 12 conversions and on 1,200 are different things. A fall is reported when it is unlikely to be chance at that campaign's volume, with all campaigns tested together. The rest is listed under "Too early to tell".
- **Mix.** When the account's ROAS falls because money moved to weaker campaigns, it says so, instead of blaming campaigns that held up.

On 600 simulated accounts with known problems, judging by the size of a drop flagged 40% of the steady campaigns; the app flagged 2%. It also misses more real drops at low volume. [docs/diagnosis.md](docs/diagnosis.md) has the rules, the method and both sides of that trade.

### Economics

Enter what a sale earns once, and the page shows which campaigns pay for themselves. A store gets its margin after ads and break-even ROAS. A subscription or B2B company uploads a CSV of what became of its trials or leads and gets cost per customer and payback by campaign, with ranges that admit when there are too few customers to say. Names and emails in the file are dropped on arrival. See [docs/economics.md](docs/economics.md).

### Ideas

An ad, an email and a page about the same idea have three names, so nobody can add them up. Give the idea one ID (`PL014`), put it in the ad's name and link, and this page follows it to the payment: 60-day payback by idea with a likely range, the ads where the ID gets lost, and the difference between this app's totals and the ones you read off Ads Manager, Google Ads, Shopify and the payment provider. See [docs/ideas.md](docs/ideas.md).

![60-day payback by idea for the sample store, with one idea held back because its links lost the ID](docs/images/ideas-store.png)

### Budget planner

The Planner suggests next week's daily budget for up to eight campaigns, keeping the total and moving each by at most 30%. Any budget can be edited to see what it should bring, and a finding can be opened as a plan ("Plan a 30% cut").

- Each campaign gets its own response curve (carry-over plus diminishing returns), fitted on its own spend and results. For a store the result is revenue, scaled to what the store recorded. For trials and leads it is the margin of the customers they become, so budget does not chase cheap leads.
- Campaigns whose spend barely varied are kept where they are: the data cannot show what a different budget would do, and a change to one is left out of the expected result rather than guessed.
- The expected change comes with a 5th to 95th percentile range. If it includes a loss, the planner recommends no move.
- The next unit of spend is compared with break-even, which shows when the total is the problem and not the split.
- A split can be saved as proposed changes, approved or rejected, marked applied, and exported as CSV. Each decision records who made it and when.

It needs at least 56 days of history; the first sync pulls 180.

**How it was checked.** `node scripts/validate-planner.mjs` plans for the three sample businesses, on data with late conversions, and scores each plan against the curves the samples were generated from. Two separate sets of dates:

| Business | plans that moved budget | of those, lost money | true weekly gain, median | share of the best possible gain | true gain inside the range | predicted ÷ true, median | next-unit return, estimated ÷ true (middle half) |
|---|---|---|---|---|---|---|---|
| Online store | 24 of 24 | 0 | 551 AUD | 100% | 21 of 24 | 0.9 | 0.99 (0.94 to 1.06) |
| Subscription app | 21 of 24 | 0 | 324 USD | 95% | 20 of 21 | 1.5 | 1.02 (0.84 to 1.25) |
| B2B SaaS | 21 of 24 | 0 | 2565 GBP | 67% | 21 of 21 | 0.7 | 0.36 (0.24 to 0.64) |

| Business | plans that moved budget | of those, lost money | true weekly gain, median | share of the best possible gain | true gain inside the range | predicted ÷ true, median | next-unit return, estimated ÷ true (middle half) |
|---|---|---|---|---|---|---|---|
| Online store | 24 of 24 | 0 | 549 AUD | 99% | 24 of 24 | 1.0 | 1.01 (0.95 to 1.07) |
| Subscription app | 23 of 24 | 0 | 319 USD | 93% | 19 of 23 | 1.4 | 1.03 (0.94 to 1.19) |
| B2B SaaS | 18 of 24 | 0 | 2788 GBP | 73% | 18 of 18 | 1.1 | 0.86 (0.40 to 1.44) |

No plan that moved money lost any. B2B is the weakest: with one or two leads a day the value of a campaign's leads is uncertain, the return on the next pound is underestimated, and plans reach about two thirds of the possible gain.

What this does not cover: the samples' platforms over-credit every campaign by the same share. Real platforms credit some (retargeting, brand search) more than others, and only a geo or holdout test shows that.

### Tracking server

`tracking/` holds a server that sends website, Shopify, WooCommerce, HubSpot and Salesforce conversions to Meta CAPI, Google Ads and GA4. It deduplicates them, hashes personal data and checks consent. It runs next to the dashboard (`docker compose --profile tracking up -d`), and Connections shows what reached each platform in the last 7 days, how much consent blocked, what failed, and a button to send failed deliveries again. It can also run on its own. Setup: [tracking/docs/install.md](tracking/docs/install.md).

It also takes page views and product events in Segment's format, from Segment's own libraries or a cookie-free script, and writes them to PostgreSQL or BigQuery. dbt models turn them into visits, channels and conversions with last non-direct credit. The models are checked in CI against made-up traffic where the answer is known. Setup and decisions: [tracking/docs/events.md](tracking/docs/events.md).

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

- The tracking server has its own 125 tests in `tracking/`. 182 Node tests cover token encryption and tamper detection, Google and Meta normalization (including account currency), OAuth state, the sync windows and error redaction for ad accounts and stores, currency and time zone validation, GA4 report parsing, Shopify daily grouping by local day after refunds, exchange-rate lookup (cross rates, weekend gaps, manual overrides), combining Shopify and GA4, period comparison, the campaign table, the sample data, each diagnosis rule, learning how fast conversions arrive, the statistical tests (against exact values, and that false alarms come as often as stated), the split of a return into its parts, customer value and payback, reading CSV exports without keeping personal data, the planner (non-negative least squares, curve recovery, allocation under limits, refusing with too little history, keeping flat campaigns, the no-move rule, store calibration, recent-results scaling, scoring an edited split) the change approval order, roles and invites (first owner, invite only for its email, once, before expiry, never removing the last owner), and the weekly report (content order, escaping, Slack blocks, Monday in the workspace's time zone, ISO weeks), and the Docker scheduler's daily timing. Fourteen of them run against a real Postgres when `TEST_DATABASE_URL` is set (CI starts one).
- Playwright tests on desktop and mobile check the sign-in page, that `/dashboard` and `/overview` redirect anonymous visitors, and the demo overview: sample-data label, KPIs, the store comparison, the split of ROAS into its parts, the funnel and the platform table, campaign filter, search and date range, the diagnosis, economics and planner pages for the sample businesses, that no page scrolls sideways, and that `/planner` redirects anonymous visitors. With `E2E_DATABASE_URL` set (CI does), six more use real accounts against a migrated database: the first becomes owner and invites a viewer, a stranger who signs up is turned away and cannot use someone else's invite, the viewer gets in read-only and cannot reuse the link, and the owner goes from synced data through business settings, a CSV upload and a finding to an approved budget change.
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
