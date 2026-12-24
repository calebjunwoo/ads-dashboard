# Changelog

## 2.2.0

- **Ideas page.** One ID per campaign idea (`PL014`), read from ad names and links, kept by the site tag, and carried through forms, CRM and orders to the payment. Shows 60-day payback by idea with a likely range, the ads where the ID gets lost, and how far spend and payments are from totals read off the ad platforms, Shopify and the payment provider. See [docs/ideas.md](docs/ideas.md).
- The sync also pulls spend by single ad (asset groups for Performance Max) and payments from the tracking server. A failure there does not affect the other pages.
- Payments can be uploaded as a CSV; customers are hashed while it is read.

Upgrading: run `npm run db:migrate`, and update the tracking server to 0.4.0 for payments. The first sync takes longer because it pulls 180 days of single ads.

## 2.1.0 (2026-12-24)

- **Page views and product events.** The tracking server accepts Segment's format and writes to a PostgreSQL or BigQuery warehouse you own. dbt models turn the rows into visits, channels and conversions. See [tracking/docs/events.md](tracking/docs/events.md).
- **Docker images** for the dashboard and the tracking server with each release, for amd64 and arm64.

Nothing to do when upgrading; collection is off until `WAREHOUSE` is set.

## 2.0.0 (2026-12-24)

Built around three kinds of business: online stores, subscription apps and B2B software.

- **Economics page.** Break-even ROAS and margin after ads for a store. Cost per customer, payback and a likely range by campaign for trials and leads, from a CSV of what became of them. Only daily totals are stored.
- **Late conversions.** Each sync records what it saw, and the app learns how fast conversions arrive. The overview shows where recent numbers are heading; the diagnosis no longer reports the usual gap of the last days as a drop. The daily sync now re-pulls 30 days instead of 7, which had been losing conversions that came later.
- **Chance.** A drop becomes a finding only when it is unlikely to be luck at that volume, over 7, 14 or 28 days depending on the campaign. The rest is listed under "Too early to tell". On simulated accounts, steady campaigns wrongly flagged fell from 40% to 2%.
- **Budget mix.** "Why ROAS moved" separates money moving between campaigns from changes inside them, and no longer depends on the order the parts are worked out in.
- **Campaigns without revenue** are judged on cost per conversion everywhere, split into click cost and conversion rate. They show a dash for ROAS instead of 0.00×, and are left out of the account's ROAS.
- **Conversions that stop** are noticed within days.
- **Planner.** Budgets can be edited with the expected result updating as you type, a finding opens as a plan, leads are valued by the customers they become, and the next unit of spend is compared with break-even. Curves now go through zero spend: on the sample store the estimated return on the next dollar was 13% too low and is now within 1%.
- Demo for all three businesses.

Fixes:

- Days still running when the sync ran are no longer counted as complete days.
- A Meta shop campaign's lead events on days without a sale were counted as its conversions.
- UTC can be chosen as the workspace time zone.

Upgrading: run `npm run db:migrate`. ROAS and cost per conversion on the overview will change if the account has campaigns without revenue. Conversion delay is assumed at first and measured after about a month of daily syncs.

## 1.2.0 (2026-12-23)

- Overview: "Why ROAS moved" splits the change in ROAS against the previous period into cost per click, conversion rate and revenue per conversion.
- Overview: impressions to clicks to conversions, with the rate at each step against the previous period.
- Overview: "By platform" is now one table with share of spend (and its change in points), CPM, CPC, CPA, ROAS, conversions, CTR and conversion rate.
- Diagnosis: a ROAS drop names the part that caused it and what offset it, and its table shows cost per click, conversion rate and revenue per conversion.

## 1.1.0 (2026-12-21)

- The conversion tracking server is now part of this repository, in `tracking/`, with its history. It used to be the separate server-side-tracking repository.
- Connections shows tracking status: the last 7 days per platform, the share blocked by consent, failures, and a button to send failed deliveries again.
- `docker compose --profile tracking up -d` starts it next to the dashboard.

## 1.0.0 (2026-12-20)

First release meant for real use by one company.

- Overview of Google Ads and Meta spend against Shopify or GA4 revenue, in one currency and time zone chosen at setup.
- Diagnosis: explainable findings from the last 7 days against the 28 before.
- Budget planner with per-campaign response curves, a rule that holds when the gain is uncertain, and an approval trail for proposed changes.
- Roles (owner, editor, viewer) and one-time invites. The workspace is closed to anyone not invited.
- Monday report by email and Slack.
- Docker Compose install with a scheduler, and a Vercel guide.

Upgrading from earlier commits: run `npm run db:migrate`. It now also creates the sign-in tables, which earlier versions never created on a fresh database. On a database that already had accounts, the first person to sign in after the upgrade becomes the owner; everyone else needs an invite.
