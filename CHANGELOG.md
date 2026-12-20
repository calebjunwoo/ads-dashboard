# Changelog

## 1.0.0 (2026-12-20)

First release meant for real use by one company.

- Overview of Google Ads and Meta spend against Shopify or GA4 revenue, in one currency and time zone chosen at setup.
- Diagnosis: explainable findings from the last 7 days against the 28 before.
- Budget planner with per-campaign response curves, a rule that holds when the gain is uncertain, and an approval trail for proposed changes.
- Roles (owner, editor, viewer) and one-time invites. The workspace is closed to anyone not invited.
- Monday report by email and Slack.
- Docker Compose install with a scheduler, and a Vercel guide.

Upgrading from earlier commits: run `npm run db:migrate`. It now also creates the sign-in tables, which earlier versions never created on a fresh database. On a database that already had accounts, the first person to sign in after the upgrade becomes the owner; everyone else needs an invite.
