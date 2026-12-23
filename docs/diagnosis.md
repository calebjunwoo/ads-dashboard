# Diagnosis rules

Each finding's table shows "Now" against "Compared with": the earlier period for most rules, the account for the budget rule, the monthly budget for pacing.

Every check compares the last 7 complete days with the 28 days before them, on synced data converted to the workspace currency. A campaign is only judged if it spent at least the minimum weekly spend (set in Connections; by default 2% of the whole account's spend that week), so small campaigns do not raise alarms from noise.

| Rule | Fires when | Severity | Rough size shown |
|---|---|---|---|
| ROAS down | Campaign ROAS fell by 25% or more (45% or more is high) | medium / high | Revenue the same spend would have brought at the earlier ROAS |
| Cost per conversion up | For campaigns without revenue, CPA rose 30% or more (60% is high), with at least 5 conversions before | medium / high | Extra spend against the earlier CPA |
| Spending with no conversions | No conversions and no revenue this week while spending at least twice the earlier CPA | high | The week's spend |
| Click-through down (Meta) | CTR fell 25% or more on at least 1,000 impressions | medium | — |
| Possibly held back by its budget | Daily spend varied less than 8% over 14 days while the campaign's ROAS is at least 1.5× the account's | medium | Extra revenue from 20% more budget at its ROAS gap, for a week |
| Budget pacing | Month-to-date spend projects more than 10% over or under the monthly budget | medium / high (over 30%) | Projected over- or underspend |
| Tracking change | The ratio of platform-reported revenue to store revenue moved 35% or more | medium | — |

A ROAS drop also says which part moved. ROAS is conversion rate × revenue per conversion ÷ cost per click, so the change is split into those three, one at a time in that order (cost per click first). The finding names the largest loss and anything that offset it, and its table adds the three measures. The overview's "Why ROAS moved" section uses the same split for the whole account. The order matters a little: done in another order, the three parts would come out slightly different, though they always add up to the full change.

Thresholds live in `lib/diagnosis-core.mjs` (`DEFAULT_THRESHOLDS`). Findings are sorted by severity, then by size.

What these rules cannot see yet: search impression share lost to budget or rank, Meta frequency, and campaign budgets themselves. The budget and creative findings say so and ask for a check in the platform before acting.
