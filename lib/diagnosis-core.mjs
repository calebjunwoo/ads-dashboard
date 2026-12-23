import { accountBridge, campaignKey, goalsOf } from "./bridge-core.mjs";
import { benjaminiHochberg, compareRates } from "./stats-core.mjs";

const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const n = v => Number(v) || 0;
const pct = x => `${Math.round(Math.abs(x) * 100)}%`;
const x2 = v => `${v.toFixed(2)}×`;

export const DEFAULT_THRESHOLDS = {
  minSpend: 100, // last 7 days, in the workspace currency; smaller campaigns are not worth a person's time
  falseAlarmShare: 0.2, // of the drops reported, how many may on average be chance (Benjamini–Hochberg)
  stoppedChance: 0.005, // conversions count as stopped when silence this long had less than this chance
  dropMedium: 0.25,
  dropHigh: 0.45,
  cpaRiseMedium: 0.3,
  cpaRiseHigh: 0.6,
  ctrDrop: 0.25,
  ctrChance: 0.01,
  minImpressions: 1000,
  enoughConversions: 15, // expected in the days judged; below this the comparison uses 14 or 28 days instead of 7
  flatSpendCv: 0.08,
  budgetLimitedMultiple: 1.5,
  shiftDrop: 0.1, // the account's return fell this much…
  shiftShare: 0.6, // …and at least this share of the fall is money moving between campaigns
  pacingTolerance: 0.1,
  claimShift: 0.35,
};

const WORSE = { mix: "budget moving to campaigns with weaker returns", cpc: "a higher cost per click", cvr: "a lower conversion rate", rpc: "less revenue per conversion" };
const BETTER = { mix: "budget moving to campaigns with stronger returns", cpc: "a lower cost per click", cvr: "a higher conversion rate", rpc: "more revenue per conversion" };
const list = items => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Names the part that hurt most, from the same split the overview shows, and what offset it. */
function explain(bridge, money2) {
  if (!bridge) return "";
  const bad = bridge.goal === "revenue" ? -1 : 1; // a fall in ROAS hurts; a rise in cost per conversion hurts
  const amount = v => `${v < 0 ? "\u2212" : "+"}${bridge.goal === "revenue" ? `${Math.abs(v).toFixed(2)}×` : money2(Math.abs(v))}`;
  const worst = bridge.steps.reduce((a, b) => (b.effect * bad > a.effect * bad ? b : a));
  if (worst.effect * bad <= 0) return "";
  const minor = 0.05 * Math.abs(bridge.to - bridge.from);
  const others = bridge.steps.filter(s => s !== worst && Math.abs(s.effect) >= minor);
  const worse = others.filter(s => s.effect * bad > 0).map(s => `${WORSE[s.key]} (${amount(s.effect)})`);
  const better = others.filter(s => s.effect * bad < 0).map(s => `${BETTER[s.key]} (${amount(s.effect)})`);
  return ` Main cause: ${WORSE[worst.key]} (${amount(worst.effect)}).`
    + (worse.length ? ` Also ${list(worse)}.` : "")
    + (better.length ? ` Partly offset by ${list(better)}.` : "");
}

function funnelEvidence(R, B, goal) {
  if (!R.clicks || !B.clicks) return [];
  const out = [
    { label: "Cost per click", recent: R.spend / R.clicks, baseline: B.spend / B.clicks, format: "money2" },
    { label: "Conversion rate", recent: R.conversions / R.clicks, baseline: B.conversions / B.clicks, format: "pct" },
  ];
  if (goal === "revenue" && R.conversions && B.conversions) out.push({ label: "Revenue per conversion", recent: R.revenue / R.conversions, baseline: B.revenue / B.conversions, format: "money2" });
  return out;
}

const SEVERITY = { high: 0, medium: 1, low: 2 };
const FIELDS = ["spend", "revenue", "conversions", "clicks", "impressions"];

function sum(rows) {
  const t = { spend: 0, revenue: 0, conversions: 0, clicks: 0, impressions: 0 };
  for (const r of rows) for (const k of FIELDS) t[k] += n(r[k]);
  return t;
}

function cv(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (!mean) return Infinity;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

const byLuck = p => `would turn up by chance about ${p < 0.01 ? "1% of the time or less" : `${Math.round(p * 100)}% of the time`} at this volume`;

/** Days to compare, and the days before them to compare with. Fewer conversions need more days. */
const WINDOWS = [[7, 28], [14, 56], [28, 84]];

/**
 * Explainable findings on synced data: the last 7 days against the 28 before them, per campaign.
 * Campaigns with few conversions are compared over 14 or 28 days instead, if there is history for it.
 *
 * `rows` should be settled (see maturity-core): conversions still on their way are estimated in.
 * `through` gives, per platform, the last day complete enough to judge results on; click and spend
 * checks always run to `endDate`. A fall in results becomes a finding only when it is large enough to
 * matter and unlikely to be chance given the campaign's own volume and day-to-day swings. Large falls
 * that could be chance are returned in `watching`.
 */
export function diagnose({ rows, store = [], endDate, through = {}, settings = {}, thresholds = {}, noun = "conversion", money = v => Math.round(v).toLocaleString("en"), money2 = v => v.toFixed(2) }) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const flatStart = shift(endDate, -13);
  const endFor = provider => through[provider] ?? endDate;
  const between = (r, from, to) => r.date >= from && r.date <= to;
  const start = rows.reduce((d, r) => (r.date < d ? r.date : d), endDate);
  const recentOf = days => r => between(r, shift(endFor(r.provider), 1 - days), endFor(r.provider));
  const baseOf = (days, before) => r => between(r, shift(endFor(r.provider), 1 - days - before), shift(endFor(r.provider), -days));
  /** The shortest window expected to hold enough conversions, among those the history can fill. */
  const windowFor = list => {
    let pick = WINDOWS[0];
    for (const [days, before] of WINDOWS) {
      const base = list.filter(baseOf(days, before));
      if (days > 7 && !base.some(r => r.date <= shift(endFor(r.provider), 7 - days - before) || start > r.date)) break;
      pick = [days, before];
      if ((sum(base).conversions / before) * days >= t.enoughConversions) break;
    }
    return pick;
  };
  const inRecent = r => between(r, shift(endDate, -6), endDate);
  const inBase = r => between(r, shift(endDate, -34), shift(endDate, -7));
  const findings = [];
  const candidates = []; // possible drops, decided together once every campaign has been tested

  const goals = goalsOf(rows);
  const campaigns = new Map();
  for (const r of rows) {
    const key = campaignKey(r);
    if (!campaigns.has(key)) campaigns.set(key, []);
    campaigns.get(key).push(r);
  }

  const last14 = rows.filter(r => between(r, flatStart, endDate));
  const accountReturn = {};
  for (const goal of ["revenue", "conversions"]) {
    const s = sum(last14.filter(r => goals.get(campaignKey(r)) === goal));
    accountReturn[goal] = s.spend ? s[goal] / s.spend : 0;
  }
  const accountCpa = (() => { const s = sum(rows.filter(inBase)); return s.conversions ? s.spend / s.conversions : null; })();

  for (const [key, listed] of campaigns) {
    const own = [...listed].sort((a, b) => a.date.localeCompare(b.date));
    const goal = goals.get(key);
    const first = own.at(-1);
    const id = { provider: first.provider, accountId: first.accountId, campaignId: first.campaignId, campaignName: first.campaignName };
    const unitId = `${id.provider}:${id.accountId}:${id.campaignId}`;
    const [span, spanBefore] = windowFor(own);
    const recent = own.filter(recentOf(span)), base = own.filter(baseOf(span, spanBefore));
    const R = sum(recent), B = sum(base);
    const latest = sum(own.filter(inRecent)), before = sum(own.filter(inBase));
    if (latest.spend < t.minSpend) continue;
    const finding = (rule, severity, title, detail, evidence, action, impact, change = null, extra = {}) =>
      ({ id: `${rule}:${unitId}`, rule, severity, ...id, goal, title, detail, evidence, action, impact: Math.max(0, Math.round(impact)), plan: change == null ? null : { unitId, change }, days: 7, ...extra });

    // Have conversions stopped? Uses days too fresh for the efficiency check, weighing each by how much of
    // its conversions should have arrived, so a broken tag shows up in days rather than after a week.
    const late = recent.filter(r => r.completeness > 0);
    const inflate = late.length ? late.reduce((s, r) => s + 1 / r.completeness, 0) / late.length : 1;
    const conversionTest = compareRates(recent, base, "conversions", "spend", { inflate });
    let silent = 0, silentSpend = 0, expected = 0;
    if (B.conversions > 0) {
      const quietBefore = shift(endFor(id.provider), -Math.max(span, 7)); // the baseline ends here
      for (let k = 0; shift(endDate, -k) > quietBefore; k++) {
        const day = own.filter(r => r.date === shift(endDate, -k));
        if (day.some(r => n(r.conversions) > 0 || n(r.revenue) > 0)) break;
        silent++;
        silentSpend += sum(day).spend;
        expected += day.reduce((s, r) => s + n(r.spend) * (r.completeness ?? 1), 0) * (B.conversions / B.spend);
      }
    }
    const stopped = silent >= 2 && Math.exp(-expected / (conversionTest?.dispersion ?? 1)) < t.stoppedChance;
    if (stopped) {
      findings.push(finding("no_conversions", "high", `No ${noun}s for ${silent} days`,
        `This campaign usually brings ${(B.conversions / spanBefore).toFixed(1)} a day. At its current spend, and allowing for ${noun}s that arrive late, about ${Math.max(1, Math.round(expected))} should have come in since then.`,
        [{ label: "Spend", recent: silentSpend, baseline: (B.spend / spanBefore) * silent, format: "money" }, { label: "Conversions", recent: 0, baseline: expected, format: "number", baselineLabel: "expected" }],
        "Check that the conversion action still fires first (a broken tag looks like this). If tracking is fine, pause until the cause is found.",
        latest.spend, -1, { days: silent }));
    } else if (B.conversions === 0 && R.conversions === 0 && latest.conversions === 0 && latest.spend >= Math.max(t.minSpend, accountCpa ? 3 * accountCpa : 0)) {
      findings.push(finding("no_conversions", "high", `Spending with no ${noun}s`,
        `No ${noun}s in the last 7 days and none in the 28 before.${accountCpa ? ` The account's average cost per ${noun} is ${money2(accountCpa)}; this campaign spent ${money(latest.spend)} this week.` : ""}`,
        [{ label: "Spend", recent: latest.spend, baseline: before.spend / 4, format: "money" }, { label: "Conversions", recent: 0, baseline: 0, format: "number" }],
        "Check that a conversion action is attached to it and fires. If this campaign is meant for awareness, judge it on reach instead.",
        latest.spend, -1));
    } else {
      const test = goal === "revenue"
        ? compareRates(recent, base, "revenue", "spend", { unit: B.conversions ? B.revenue / B.conversions : B.revenue / spanBefore || 1, inflate })
        : conversionTest;
      if (test && B.conversions >= 1) {
        const drop = -test.change;
        const rise = test.recent > 0 ? test.baseline / test.recent - 1 : Infinity;
        const [large, veryLarge] = goal === "revenue" ? [drop >= t.dropMedium, drop >= t.dropHigh] : [rise >= t.cpaRiseMedium, rise >= t.cpaRiseHigh];
        const bridge = large ? accountBridge(recent, base, goal) : null;
        const daily = [{ label: "Spend per day", recent: R.spend / span, baseline: B.spend / spanBefore, format: "money" }, { label: "Conversions per day", recent: R.conversions / span, baseline: B.conversions / spanBefore, format: "number" }, ...funnelEvidence(R, B, goal)];
        const build = () => {
          if (goal === "revenue") {
            const range = ` On ${Math.round(R.conversions)} conversions, the true drop could be anywhere between ${pct(Math.min(0, test.high))} and ${pct(test.low)}.`;
            return finding("efficiency_drop", veryLarge ? "high" : "medium", `ROAS down ${pct(drop)}`,
              `Return on ad spend fell from ${x2(test.baseline)} to ${x2(test.recent)} over the last ${span} days.${explain(bridge, money2)}${range}`,
              [{ label: "ROAS", recent: test.recent, baseline: test.baseline, format: "x" }, ...daily],
              "Look at what changed: new creative, audience, bid strategy or a landing page. If nothing explains it, move budget to the campaigns that held up and refresh the creative.",
              ((R.spend * test.baseline - R.revenue) / span) * 7, -0.3, { days: span });
          }
          return finding("efficiency_drop", veryLarge ? "high" : "medium", rise === Infinity ? `No ${noun}s in ${span} days` : `Cost per ${noun} up ${pct(rise)}`,
            `Cost per ${noun} rose from ${money2(1 / test.baseline)} to ${test.recent > 0 ? money2(1 / test.recent) : "no result at all"} over the last ${span} days.${explain(bridge, money2)}`,
            [{ label: "Cost per conversion", recent: test.recent > 0 ? 1 / test.recent : null, baseline: 1 / test.baseline, format: "money2" }, ...daily],
            "Check the form or landing page first, then audiences and bids. Hold the budget until the cost recovers.",
            ((R.spend - R.conversions / test.baseline) / span) * 7, -0.3, { days: span });
        };
        candidates.push({ p: test.pWorse, large, build, watch: () => ({
          id: `watch:${unitId}`, ...id, goal, change: goal === "revenue" ? -drop : rise, conversions: R.conversions, chance: test.pWorse, days: span,
          text: `${goal === "revenue" ? `ROAS is down ${pct(drop)}` : rise === Infinity ? `There were no ${noun}s` : `Cost per ${noun} is up ${pct(rise)}`} over ${span} days, on ${Math.round(R.conversions)} ${goal === "revenue" ? "conversion" : noun}${Math.round(R.conversions) === 1 ? "" : "s"}. A change that size ${byLuck(test.pWorse)}.`,
        }) });
      }
    }

    if (id.provider === "meta" && latest.impressions >= t.minImpressions) {
      const ctr = compareRates(own.filter(inRecent), own.filter(inBase), "clicks", "impressions");
      if (ctr && ctr.change <= -t.ctrDrop && ctr.pWorse < t.ctrChance) {
        findings.push(finding("ctr_decline", "medium", `Click-through down ${pct(ctr.change)}`,
          `People click less on the same ads (${(ctr.baseline * 100).toFixed(2)}% → ${(ctr.recent * 100).toFixed(2)}%), the usual sign of creative fatigue.`,
          [{ label: "CTR", recent: ctr.recent, baseline: ctr.baseline, format: "pct" }, { label: "Impressions per day", recent: latest.impressions / 7, baseline: before.impressions / 28, format: "number" }],
          "Rotate in new creative or a new hook. Frequency is not synced yet, so confirm it in Ads Manager before cutting spend.",
          0));
      }
    }

    const daily = new Map();
    const flat = own.filter(r => between(r, flatStart, endDate));
    for (const r of flat) daily.set(r.date, (daily.get(r.date) ?? 0) + n(r.spend));
    const L = sum(flat);
    const own14 = L.spend ? L[goal] / L.spend : 0;
    if (daily.size >= 12 && cv([...daily.values()]) < t.flatSpendCv && accountReturn[goal] && own14 >= t.budgetLimitedMultiple * accountReturn[goal]) {
      const ratio = own14 / accountReturn[goal];
      const revenue = goal === "revenue";
      findings.push(finding("budget_limited", "medium", "Possibly held back by its budget",
        `Spend has been almost the same every day for two weeks while ${revenue ? `its ROAS (${x2(own14)}) is ${x2(ratio)} the account's` : `it brings ${noun}s at ${money2(1 / own14)}, against ${money2(1 / accountReturn[goal])} for the account`}. That pattern usually means the daily budget, not demand, sets the limit.`,
        [revenue
          ? { label: "ROAS against the account", recent: own14, baseline: accountReturn[goal], format: "x" }
          : { label: "Cost per conversion against the account", recent: 1 / own14, baseline: 1 / accountReturn[goal], format: "money2" },
          { label: "Spend per day", recent: L.spend / 14, baseline: null, format: "money" }],
        "Raise the daily budget by about 20% for a week and watch whether the return holds. Budget data is not synced yet, so check the campaign's status in the platform first.",
        revenue ? L.spend / 14 * 0.2 * 7 * (own14 - accountReturn[goal]) : 0, 0.2, { days: 14 }));
    }
  }

  const keep = benjaminiHochberg(candidates.map(c => c.p), t.falseAlarmShare);
  const watching = [];
  candidates.forEach((c, i) => { if (c.large) { if (keep[i]) findings.push(c.build()); else watching.push(c.watch()); } });

  // Did the account fall because money moved, rather than because campaigns got worse?
  for (const goal of ["revenue", "conversions"]) {
    const ofGoal = rows.filter(r => goals.get(campaignKey(r)) === goal);
    const [span, spanBefore] = windowFor(ofGoal);
    const judgedRecent = recentOf(span);
    const bridge = accountBridge(ofGoal.filter(judgedRecent), ofGoal.filter(baseOf(span, spanBefore)), goal);
    if (!bridge) continue;
    const bad = goal === "revenue" ? -1 : 1;
    const moved = (bridge.to / bridge.from - 1) * bad;
    const mix = bridge.steps[0].effect;
    if (moved < t.shiftDrop || (mix * bad) / Math.abs(bridge.to - bridge.from) < t.shiftShare) continue;
    const into = bridge.campaigns.filter(c => c.shareTo > c.shareFrom && c.mix * bad > 0).sort((a, b) => b.mix * bad - a.mix * bad)[0];
    if (!into) continue;
    const spend = sum(ofGoal.filter(judgedRecent)).spend;
    if (spend < t.minSpend) continue;
    const weekly = v => (v / span) * 7;
    const show = v => (goal === "revenue" ? x2(v) : money2(v));
    const worth = into.returnTo ?? into.returnFrom;
    findings.push({
      id: `budget_shift:${goal}`, rule: "budget_shift", severity: "medium", provider: null, accountId: null, campaignId: null, campaignName: null, goal,
      title: goal === "revenue" ? `Account ROAS down ${pct(moved)}, mostly from where the money went` : `Cost per ${noun} up ${pct(moved)}, mostly from where the money went`,
      detail: `The campaigns largely held up over the last ${span} days; the budget moved. ${into.campaignName} went from ${pct(into.shareFrom)} to ${pct(into.shareTo)} of spend${worth ? ` at ${show(worth)}, against ${show(bridge.from)} for the account before` : ""}. That shift explains ${show(Math.abs(mix))} of the ${show(Math.abs(bridge.to - bridge.from))} change.`,
      evidence: [
        { label: goal === "revenue" ? "Account ROAS" : "Account cost per conversion", recent: bridge.to, baseline: bridge.from, format: goal === "revenue" ? "x" : "money2" },
        { label: `${into.campaignName}, share of spend`, recent: into.shareTo, baseline: into.shareFrom, format: "pct" },
      ],
      action: "If the shift was deliberate (a launch, a test, a brand push), nothing is broken: judge the new campaign on its own goal. If it was not, move the budget back.",
      impact: Math.round(weekly(goal === "revenue" ? Math.abs(mix) * spend : Math.max(0, spend - (spend / bridge.to) * bridge.from))), plan: null, days: span,
    });
  }

  const accountFinding = f => findings.push({ provider: null, accountId: null, campaignId: null, campaignName: null, goal: null, plan: null, days: 7, ...f });
  if (settings.monthlyBudget) {
    const month = endDate.slice(0, 7);
    const elapsed = Number(endDate.slice(8, 10));
    const [y, m] = month.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mtd = sum(rows.filter(r => r.date.startsWith(month) && r.date <= endDate)).spend;
    const projected = (mtd / elapsed) * daysInMonth;
    const gap = projected / settings.monthlyBudget - 1;
    if (Math.abs(gap) > t.pacingTolerance) {
      const over = gap > 0;
      accountFinding({
        id: `pacing:${month}`, rule: "pacing", severity: Math.abs(gap) > 0.3 ? "high" : "medium",
        title: over ? `Heading ${pct(gap)} over the monthly budget` : `Heading ${pct(gap)} under the monthly budget`,
        detail: `Month-to-date spend is ${money(mtd)}; at this rate the month ends near ${money(projected)} against a budget of ${money(settings.monthlyBudget)}.`,
        evidence: [{ label: "Projected month vs budget", recent: projected, baseline: settings.monthlyBudget, format: "money" }],
        action: over ? `Cut daily spend by about ${money((projected - settings.monthlyBudget) / (daysInMonth - elapsed || 1))} for the rest of the month, starting with the weakest campaigns.` : "Raise budgets on the campaigns with the best return, or confirm the underspend is intended.",
        impact: Math.round(Math.abs(projected - settings.monthlyBudget)),
      });
    }
  }

  if (store.length) {
    // One window for both platforms and the store: the earlier of the platforms' judged ends.
    const end = [endFor("google"), endFor("meta")].sort()[0];
    const near = r => between(r, shift(end, -6), end), far = r => between(r, shift(end, -34), shift(end, -7));
    const sR = sum(store.filter(near)).revenue, sB = sum(store.filter(far)).revenue;
    const pR = sum(rows.filter(near)).revenue, pB = sum(rows.filter(far)).revenue;
    if (sR > 0 && sB > 0 && pB > 0) {
      const ratioR = pR / sR, ratioB = pB / sB;
      const change = ratioR / ratioB - 1;
      if (Math.abs(change) >= t.claimShift) {
        accountFinding({
          id: "tracking_gap", rule: "tracking_gap", severity: "medium",
          title: change > 0 ? "Platforms now claim much more of the store's revenue" : "Platforms now claim much less of the store's revenue",
          detail: `Google and Meta reported ${x2(ratioR)} the store's revenue over 7 days, against ${x2(ratioB)} before. Real sales do not move like that on their own; a tracking or attribution change usually does.`,
          evidence: [{ label: "Platform ÷ store revenue", recent: ratioR, baseline: ratioB, format: "x" }],
          action: change > 0 ? "Look for a duplicated pixel or conversion action, a new view-through setting, or a conversion event that now fires on more pages." : "Check that the pixel, CAPI and Google conversion tags still fire on the order confirmation page, and that consent changes did not cut them.",
          impact: 0,
        });
      }
    }
  }

  return {
    findings: sortFindings(findings),
    watching: watching.sort((a, b) => a.chance - b.chance),
    judged: candidates.length,
  };
}

export function sortFindings(findings) {
  return [...findings].sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || b.impact - a.impact);
}
