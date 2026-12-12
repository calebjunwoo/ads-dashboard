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
npm run db:migrate
npm run dev
```

`.env.example` documents every variable. Google needs a developer token and an OAuth client; Meta needs an app with `ads_read`. To run it without real accounts, set `MOCK_ADS=1` and `MOCK_SESSION=1`. A live deployment also needs `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` set to the public origin, and the OAuth redirect URIs registered for that origin.

## Design choices

- Each user signs in to their own workspace (Better Auth, email and password).
- They connect Google Ads (`adwords` scope) and Meta Ads (`ads_read`) through the platforms' own consent screens. The app lists the ad accounts that person can already see, including accounts under a Google Ads manager (MCC) ID.
- OAuth tokens are encrypted with AES-256-GCM before they reach Postgres. Report routes look up connections by the signed-in user's ID, so one user cannot request another user's account. Disconnecting an account deletes its stored token.
- Google and Meta responses are normalized into one schema (spend, impressions, clicks, conversions, revenue). The dashboard shows spend, revenue, ROAS, CPA and CTR for a date range, plus a campaign table. Conversion definitions differ by platform (Meta uses purchases, then leads; Google uses the account's primary conversions), and the dashboard says so below the totals.

### Architecture

Next.js (App Router) with TypeScript, Tailwind CSS and PostgreSQL. Route handlers live in `app/`, provider and auth logic in `lib/`, migrations in `db/`, and tests in `tests/`.

## Verification

- 12 Node tests cover token encryption and tamper detection, Google and Meta response normalization, date-range validation, OAuth state (owner, provider, expiry) and Google result pagination.
- A Playwright smoke test checks that the sign-in page renders and that `/dashboard` redirects anonymous visitors.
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
