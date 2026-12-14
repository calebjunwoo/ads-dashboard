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

## Design choices

- Each user signs in to their own workspace (Better Auth, email and password).
- They connect Google Ads (`adwords` scope) and Meta Ads (`ads_read`) through the platforms' own consent screens. The app lists the ad accounts that person can already see, including accounts under a Google Ads manager (MCC) ID.
- OAuth tokens are encrypted with AES-256-GCM before they reach Postgres. Report routes look up connections by the signed-in user's ID, so one user cannot request another user's account. Disconnecting an account deletes its stored token.
- Google and Meta responses are normalized into one schema (spend, impressions, clicks, conversions, revenue). The dashboard shows spend, revenue, ROAS, CPA and CTR for a date range, plus a campaign table. Conversion definitions differ by platform (Meta uses purchases, then leads; Google uses the account's primary conversions), and the dashboard says so below the totals.

### Architecture

Next.js (App Router) with TypeScript, Tailwind CSS and PostgreSQL. Route handlers live in `app/`, provider and auth logic in `lib/`, migrations in `db/`, and tests in `tests/`.

## Verification

- 30 Node tests cover token encryption and tamper detection, Google and Meta normalization, OAuth state, the sync window and error redaction, currency and time zone validation, period comparison, the campaign table and the sample data. Three more run against a real Postgres when `TEST_DATABASE_URL` is set (CI starts one): migrations apply once, re-pulled days replace rather than add, and the last successful sync is tracked per account.
- Playwright tests on desktop and mobile check the sign-in page, that `/dashboard` and `/overview` redirect anonymous visitors, and the demo overview: sample-data label, KPIs, campaign filter, search and date range.
- CI runs on every push and pull request: unit tests, production build, type check, the smoke test, `npm audit`, a small Semgrep rule set and a gitleaks scan of the full Git history.

```bash
npm test
npm run typecheck
npm run build
```

## Scope

The public version's live Google and Meta API calls, real OAuth sign-in and cross-user isolation against a real database have not been verified here; the report logic is tested against mocked responses. A Google developer token needs Google's approval before it works against accounts you don't manage.

## License

MIT. See [LICENSE](LICENSE).
