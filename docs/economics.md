# Economics

Cost per lead and ROAS compare campaigns with each other. They do not say whether any of them earns money. This page needs a few inputs from the owner (Connections → What a sale earns) and, for trials and leads, a CSV of what became of them.

## Online store

Input: the margin on an order before ads, in percent (after product, shipping and payment costs).

- **Margin after ads** = store revenue × margin − ad spend, for the last 28 days and week by week.
- **Break-even** ROAS and MER = 1 ÷ margin.
- **By campaign**, platform revenue is scaled to what the store took, by the same share for every campaign. That keeps the total honest. It does not correct campaigns that platforms credit too generously, usually brand search and retargeting; only a holdout test does.
- A verdict appears when the whole likely range is on one side of break-even. The range assumes orders vary in size about as much as in number.

## Subscriptions and B2B

Inputs: margin, monthly revenue per customer, monthly churn, months to count, payback target, and how long a trial or lead takes to decide.

- **A customer is worth** the margin of each month, with the share that churns leaving, up to the months to count.
- **Most to pay for one** is that sum up to the payback target. This is what campaigns are judged against, not a fixed LTV:CAC ratio, because cash comes back at the speed of payback.
- **Cost per customer** = spend ÷ customers, from trials or leads old enough to have decided. Newer ones would count as failures only because they are new.

### Few customers

A campaign with 3 leads and 2 customers does not have a 67% rate. Rates are pulled toward the account's average, more strongly the fewer leads a campaign has and the less campaigns differ beyond chance (empirical Bayes, `shrinkRates` in `lib/stats-core.mjs`). For B2B the rate is worked out in two steps, lead to qualified and qualified to customer, since the first has many times the data of the second. Each cost per customer comes with a likely range, and "too early to tell" when the range spans the target.

### The CSV

One line per lead or trial:

```csv
created,campaign,qualified,customer
2026-11-02,Search - Payroll,yes,2026-12-01
2026-11-02,Lead form - Guide,no,
```

or daily totals:

```csv
date,campaign,leads,qualified,customers
2026-11-02,Search - Payroll,7,3,1
```

- `date` is the day the lead or trial came in, as YYYY-MM-DD. Common export headers are recognised (`Create Date`, `utm_campaign`, `Closed Won`, `Paid`…).
- `campaign` is the campaign's name or ID. A name used by two campaigns is listed as unmatched rather than guessed at; use the ID.
- Uploading a day and campaign again replaces it, so exports may overlap.
- Only daily totals per campaign are stored. Names, emails and every other column are dropped when the file is read, and the file itself is not kept.

From HubSpot, export contacts with their create date, the property that holds your campaign, and the dates they became a sales qualified lead and a customer. From Salesforce, a lead report with the created date, your campaign field, and whether the opportunity was won. From a billing system, the trial start, the campaign you attached at sign-up and whether the trial was ever paid. If a header is not recognised, rename it to one of the names above; the page lists every column it did not use.

## What else uses it

- **Diagnosis** flags campaigns whose leads are cheap and whose customers are not.
- **Planner** values each lead or trial at its campaign's customer rate × what a customer is worth, so budget moves toward customers. It also shows what the next unit of spend returns against break-even.
