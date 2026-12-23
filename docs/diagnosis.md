# Diagnosis rules

A dashboard that flags every number that moved teaches people to ignore it. These rules try to report only changes that are large enough to matter and unlikely to be chance, and to say why.

## What is compared

Each campaign is compared with itself: the last 7 days against the 28 before. A campaign expected to bring fewer than 15 conversions in 7 days is compared over 14 days (against 56) or 28 (against 84), if it has the history. A campaign needs a minimum weekly spend (set in Connections; by default 2% of the account's spend that week).

A campaign that ever reported revenue in the last 180 days is judged on ROAS. One that never did is judged on cost per conversion, and ROAS is not shown for it.

### Conversions that have not arrived yet

Platforms keep adding conversions to past days. Google Ads can do so for the length of the conversion window, 30 days by default. Yesterday therefore always looks worse than it will in a week.

Every sync re-pulls 30 days and stores what each day's totals looked like at that moment (`conversion_snapshots`). From how days grew between syncs the app learns what share has arrived after 1, 2, 3… days, per platform. This is the chain-ladder method insurers use for claims that have happened but are not reported yet. Then:

- days with under 80% arrived are not used to judge results;
- later days are scaled up by what is still missing;
- the overview shows what the platforms report today, with "heading for" beside it, and compares expected final numbers with final numbers.

Until an account has about a month of daily syncs, the shares lean on an assumption written in `lib/maturity-core.mjs`, and the page says so. It is a guess, not a published figure.

### Chance

A fall counts as a finding when it passes two tests.

1. **Size.** ROAS down 25% or more, or cost per conversion up 30% or more.
2. **Evidence.** Given all conversions in both periods, how likely is it that so few would fall in the recent one if nothing had changed? This is the exact conditional test for two rates, on counts divided by the campaign's own day-to-day noise, so an erratic campaign needs a bigger fall. All campaigns are then judged together (Benjamini–Hochberg), so that about one reported fall in five may be a false alarm however many campaigns there are.

A fall that passes the first test and not the second is listed under "Too early to tell", with how often luck alone would do that.

## The rules

| Rule | Fires when | Severity |
|---|---|---|
| ROAS down, or cost per conversion up | Both tests above | medium; high from −45% ROAS or +60% cost |
| No conversions for N days | The silence had less than a 0.5% chance at the usual rate, counting late conversions. Uses days too fresh for the rule above, so a broken tag shows within days | high |
| Spending with no conversions | None in five weeks while spending three times the account's cost per conversion in a week | high |
| Cheap leads that rarely become customers | Cost per lead under the account's, and even the low end of the likely cost per customer above the payback target (see [economics.md](economics.md)) | high |
| Mostly from where the money went | The account's return fell 10% or more, and at least 60% of that is budget moving between campaigns | medium |
| Click-through down (Meta) | CTR fell 25% or more, with under a 1% chance of being luck | medium |
| Possibly held back by its budget | Daily spend varied less than 8% over 14 days while the return is at least 1.5× the account's | medium |
| Budget pacing | Month-to-date spend heads more than 10% over or under the monthly budget | medium; high over 30% |
| Tracking change | Platform-reported revenue ÷ store revenue moved 35% or more | medium |

Thresholds are in `lib/diagnosis-core.mjs` (`DEFAULT_THRESHOLDS`). Findings are sorted by severity, then by size.

## Why a return moved

ROAS = conversion rate × revenue per conversion ÷ cost per click, and an account's ROAS is its campaigns' ROAS weighted by spend. The change is split into money moving between campaigns, and cost per click, conversion rate and revenue per conversion inside them. Every campaign can improve while the account falls, if money moved to the weaker ones; blended numbers cannot show that.

The parts add up exactly and do not depend on the order they are worked out in: the split uses each campaign's average return for the shift in spend and logarithmic means for the rest (LMDI, `lib/bridge-core.mjs`). For campaigns without revenue the same split explains cost per conversion.

## How often it is right

`node scripts/validate-diagnosis.mjs 600` simulates accounts where the truth is known: volumes from under one to 60 conversions a day, days that vary by more than chance, slow drift, late conversions, order values that differ. 600 simulated accounts of 10 campaigns, one weekly check each. 511 campaigns had their conversion rate halved 14 days ago, 213 stopped converting 5 days ago, the rest are steady. Output:

| Method | Steady campaigns flagged | Of the drops reported, false |
|---|---|---|
| Size of the drop only, numbers as reported | 40% | 76% |
| Same, with late conversions estimated in | 20% | 65% |
| The app: also tested against chance | 2% | 22% |

| Halved conversion rate found, by usual conversions | under 1 a day | 1 to 5 a day | 5 to 20 a day | over 20 a day |
|---|---|---|---|---|
| Size of the drop only, numbers as reported | 77% | 89% | 97% | 100% |
| Same, with late conversions estimated in | 68% | 81% | 90% | 100% |
| The app: also tested against chance | 8% | 33% | 60% | 94% |

| Stopped conversions found after 5 days | under 1 a day | 1 to 5 a day | 5 to 20 a day | over 20 a day |
|---|---|---|---|---|
| Size of the drop only, numbers as reported | 95% | 100% | 100% | 100% |
| Same, with late conversions estimated in | 68% | 70% | 71% | 88% |
| The app: also tested against chance | 3% | 84% | 100% | 100% |

Of the halved campaigns the app did not report, 61% were listed under "Too early to tell".

Read it as a trade. Judging on size catches more real drops and buries them: three of four reports are false. The app reports far fewer, about as many false ones as it promises, and still finds a stopped campaign within five days once it brings more than one conversion a day. With one conversion a day or less, nothing can be known within a week, and the app says that instead. A second run with another seed gave the same picture (2% and 24%).

The simulation is mine, so it shares my assumptions. It does not cover promotions, seasonality or changes in attribution settings.

## Not covered

Search impression share lost to budget or rank, Meta frequency, and campaign budgets are not synced. The budget and creative findings say so and ask for a check in the platform before acting.
