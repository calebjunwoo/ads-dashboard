# Changelog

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
