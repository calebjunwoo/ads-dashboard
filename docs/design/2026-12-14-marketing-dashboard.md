# Marketing dashboard for client engagements: design

Status: approved 2026-12-14.

## Why

In the first two weeks with a new client or employer the work is always the same: find out how the ads are doing, fix the campaigns that waste money, and move budget to where it earns more. The first thing I usually hand over is a dashboard. Today that means rebuilding a dashboard and a spreadsheet for every client.

This app is the dashboard I want to install on day one and leave behind. A client's team should be able to run it without me, trust its numbers, and act on what it says.

The test of success is use, not a demo: a marketer at the client opens it every week, and the budget changes it suggests get made.

## Who uses it

- **The consultant or new hire** (me): installs it, connects accounts, reads the diagnosis, presents the plan.
- **The client's marketer**: checks it weekly, gets the Monday report, approves budget moves.
- **The owner or manager**: reads the overview and the weekly email. Does not log in often.

Clients are mostly small and mid-sized businesses (D2C stores, lead-gen services, subscription apps) spending on Google Ads and Meta.

## Goals

1. **One instance per client, set up in under 30 minutes.** Deploy to Vercel with a managed Postgres (Neon or Supabase), or run with Docker Compose. Each client's data stays in their own database.
2. **Connect read-only:** Google Ads, Meta Ads, GA4 and Shopify through their own OAuth or token flows. The existing token encryption and per-user access checks stay.
3. **Sync on a schedule, read from the database.** A daily job pulls the last 30 days and re-pulls the last 7 (conversions keep updating). Pages read Postgres, so they are fast and API quotas are not spent on page views.
4. **Overview** of spend, platform-reported revenue, store revenue, blended ROAS (store revenue over total spend), CPA and their trends, with the comparison period. Platform numbers and store numbers sit side by side, because they never agree and the gap matters.
5. **Campaign table** across both platforms with sorting, filters and a sparkline per row.
6. **Diagnosis**: plain findings with the numbers behind them and a suggested action. First rules:
   - CPA or ROAS moved past a threshold against the 28-day baseline, above a minimum spend
   - Spend with no conversions over a window
   - Campaigns limited by budget while beating the account's ROAS target
   - Spend pacing against a monthly budget
   - Tracking gap: platform-reported conversions drifting away from store orders
   - Meta frequency rising while CTR falls (creative fatigue)
   - Google search impression share lost to budget or to rank
7. **Budget planner**: per-channel and per-campaign response curves fitted on the synced history (the method from budget-optimizer, ported to TypeScript), a recommended weekly split under min and max limits, the expected change as a range, and a refusal with a reason when the data cannot support a recommendation.
8. **Changes need a person.** Suggestions become a list of proposed changes that someone approves and then applies in the ad platform. Approved changes can be exported. v1 never writes to an ad account.
9. **Weekly report** by email and Slack: what moved, the top findings, the proposed budget moves.
10. **Team access**: owner, editor and viewer roles, invites by email.
11. **Demo mode** with realistic sample data so anyone can try it without accounts.

## Non-goals (v1)

- Writing to ad accounts (budget or bid changes). The approval list is the bridge to a later version.
- Multi-touch attribution models. The app shows platform-reported and store numbers and says where they differ.
- A hosted multi-tenant SaaS with billing.
- Channels beyond Google Ads, Meta, GA4 and Shopify. TikTok and LinkedIn can follow once the connector pattern holds.

## Anti-goals

- Numbers that look precise but are not. Every recommendation shows its range and its data limits.
- A dashboard that needs me to keep working. Setup, upgrades and common errors are documented for a client's team.
- Any client data or credential in the repo.

## Approaches considered

1. **A self-hosted web app per client, built on this repo** (Next.js, Better Auth, Postgres). Chosen. It suits small clients who have no data team, and the auth, encryption and Google and Meta connectors already exist and are tested.
2. Connectors into a client's BigQuery plus a Looker Studio template. Familiar to larger companies, but too much for small ones, and diagnosis and approvals do not fit in Looker Studio. A BigQuery export can be added later for larger clients.
3. Both at once. Twice the work before anything ships.

## Shape

```
app/
  (auth)/                 sign-in, invites
  overview/               KPIs, trends, platform vs store
  campaigns/              cross-platform table
  diagnosis/              findings
  planner/                budget planner, proposed changes
  settings/               connections, targets, report recipients
  api/sync/               scheduled sync entry (cron)
lib/
  connectors/             google-ads, meta, ga4, shopify (read-only)
  sync/                   windows, retries, upserts
  metrics/                definitions shared by pages and reports
  diagnosis/              one module per rule, each tested on fixtures
  optimizer/              adstock, saturation, fit, bootstrap ranges, allocation
  reports/                email and Slack rendering
db/migrations/            numbered SQL migrations
```

Tables: `connections`, `ad_accounts`, `daily_campaign_metrics` (date, platform, account, campaign, spend, impressions, clicks, conversions, conversion value, plus platform-specific fields such as frequency or lost impression share), `store_orders_daily`, `ga4_daily`, `sync_runs`, `findings`, `proposed_changes`, `members`.

## Quality bar

- Unit tests for each connector's normalization, each diagnosis rule and the optimizer (recovery on simulated data, as in budget-optimizer).
- Playwright tests for the main flows in demo mode.
- CI as now: tests, build, type check, audit, Semgrep, gitleaks on full history.
- A checklist for checking against a real account (run by me on my own accounts), with results recorded in the README only for what was actually checked.
- Versioned releases with a changelog and migration notes.

## Delivery

Built in small steps, one or more commits a day, each step usable:

1. Migrations, sync job and Google and Meta daily metrics in Postgres.
2. Overview and campaign table on the synced data, demo mode.
3. GA4 and Shopify, platform vs store comparison.
4. Diagnosis rules and page.
5. Budget planner and proposed changes.
6. Weekly report, roles and invites.
7. Deployment guides, upgrade notes, 1.0 release.

## Left to the builder

Chart library, exact thresholds (set per client in settings, with sensible defaults), email provider, cron mechanism per host.

## Decisions from review

- The repository keeps its name until 1.0, then gets a new one.
- Currency and time zone are chosen once at setup, per instance. Every ISO 4217 currency and every IANA time zone is offered. Daily rows are bucketed in the instance time zone; ad accounts reporting in another zone or currency are flagged, and other currencies are converted with a daily rate the user can override.
