import { roasBridge } from "./overview-core.mjs";
const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const n = v => Number(v) || 0;
const pct = x => `${Math.round(Math.abs(x) * 100)}%`;
const x2 = v => `${v.toFixed(2)}×`;

export const DEFAULT_THRESHOLDS = {
  minSpend: 100, // last 7 days, in the workspace currency; smaller campaigns are too noisy to judge
  minBaselineConversions: 5,
  dropMedium: 0.25, // ROAS down, or CPA up by 30%
  dropHigh: 0.45,
  cpaRiseMedium: 0.3,
  cpaRiseHigh: 0.6,
  ctrDrop: 0.25,
  minImpressions: 1000,
  flatSpendCv: 0.08,
  budgetLimitedRoasMultiple: 1.5,
  pacingTolerance: 0.1,
  claimShift: 0.35,
};

const DRIVER = { cpc: "a higher cost per click", cvr: "a lower conversion rate", rpc: "less revenue per conversion" };
const DRIVER_UP = { cpc: "a lower cost per click", cvr: "a higher conversion rate", rpc: "more revenue per conversion" };
const effect = v => `${v < 0 ? "\u2212" : "+"}${Math.abs(v).toFixed(2)}×`;
const list = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Names the part of ROAS that moved most, from the same split the overview shows, and what offset it. */
function explainDrop(R, B) {
  const bridge = roasBridge(R, B);
  if (!bridge) return "";
  const worst = bridge.steps.reduce((a, b) => (b.effect < a.effect ? b : a));
  if (worst.effect >= 0) return "";
  const minor = 0.05 * Math.abs(bridge.to - bridge.from);
  const others = bridge.steps.filter(s => s !== worst && Math.abs(s.effect) >= minor);
  const down = others.filter(s => s.effect < 0).map(s => `${DRIVER[s.key]} (${effect(s.effect)})`);
  const up = others.filter(s => s.effect > 0).map(s => `${DRIVER_UP[s.key]} (${effect(s.effect)})`);
  return ` Main cause: ${DRIVER[worst.key]} (${effect(worst.effect)}).`
    + (down.length ? ` Also ${list(down)}.` : "")
    + (up.length ? ` Partly offset by ${list(up)}.` : "");
}

function funnelEvidence(R, B) {
  if (!R.clicks || !B.clicks) return [];
  const out = [
    { label: "Cost per click", recent: R.spend / R.clicks, baseline: B.spend / B.clicks, format: "money2" },
    { label: "Conversion rate", recent: R.conversions / R.clicks, baseline: B.conversions / B.clicks, format: "pct" },
  ];
  if (R.conversions && B.conversions) out.push({ label: "Revenue per conversion", recent: R.revenue / R.conversions, baseline: B.revenue / B.conversions, format: "money2" });
  return out;
}

const SEVERITY = { high: 0, medium: 1, low: 2 };

function sum(rows) {
  const t = { spend: 0, revenue: 0, conversions: 0, clicks: 0, impressions: 0 };
  for (const r of rows) for (const k of Object.keys(t)) t[k] += n(r[k]);
  return t;
}

function cv(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (!mean) return Infinity;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

/**
 * Explainable findings on synced data. The last 7 days (to `endDate`) are compared with the
 * 28 days before them. Every finding carries the numbers behind it and a suggested action.
 */
export function diagnose({ rows, store = [], endDate, settings = {}, thresholds = {}, money = v => Math.round(v).toLocaleString("en") }) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const recentStart = shift(endDate, -6);
  const baseStart = shift(endDate, -34);
  const flatStart = shift(endDate, -13);
  const inRecent = r => r.date >= recentStart && r.date <= endDate;
  const inBase = r => r.date >= baseStart && r.date < recentStart;
  const findings = [];

  const campaigns = new Map();
  for (const r of rows) {
    const key = `${r.provider}|${r.accountId}|${r.campaignId}`;
    if (!campaigns.has(key)) campaigns.set(key, []);
    campaigns.get(key).push(r);
  }

  const last14 = sum(rows.filter(r => r.date >= flatStart && r.date <= endDate));
  const accountRoas14 = last14.spend ? last14.revenue / last14.spend : 0;

  for (const list of campaigns.values()) {
    const first = list.at(-1);
    const id = { provider: first.provider, accountId: first.accountId, campaignId: first.campaignId, campaignName: first.campaignName };
    const R = sum(list.filter(inRecent));
    const B = sum(list.filter(inBase));
    if (R.spend < t.minSpend) continue;
    const add = (rule, severity, title, detail, evidence, action, impact) =>
      findings.push({ id: `${rule}:${id.provider}:${id.accountId}:${id.campaignId}`, rule, severity, ...id, title, detail, evidence, action, impact: Math.max(0, Math.round(impact)) });

    const cpaB = B.conversions ? B.spend / B.conversions : null;

    if (R.conversions === 0 && R.revenue === 0) {
      if (R.spend >= Math.max(t.minSpend, cpaB ? 2 * cpaB : 0)) {
        add("no_conversions", "high", "Spending with no conversions",
          `No conversions in the last 7 days after ${B.conversions ? `${Math.round(B.conversions)} in the 28 days before` : "none before either"}.`,
          [{ label: "Spend, last 7 days", recent: R.spend, baseline: B.spend / 4, format: "money" }, { label: "Conversions", recent: 0, baseline: B.conversions / 4, format: "number" }],
          "Check that the conversion action still fires first (a broken tag looks like this). If tracking is fine, cut the budget or pause until the cause is found.",
          R.spend);
      }
    } else if (B.revenue > 0 && B.spend > 0) {
      const roasB = B.revenue / B.spend;
      const roasR = R.revenue / R.spend;
      const drop = 1 - roasR / roasB;
      if (drop >= t.dropMedium) {
        add("efficiency_drop", drop >= t.dropHigh ? "high" : "medium", `ROAS down ${pct(drop)}`,
          `Return on ad spend fell from ${x2(roasB)} to ${x2(roasR)} over the last 7 days.${explainDrop(R, B)}`,
          [{ label: "ROAS", recent: roasR, baseline: roasB, format: "x" }, { label: "Spend per day", recent: R.spend / 7, baseline: B.spend / 28, format: "money" }, { label: "Conversions per day", recent: R.conversions / 7, baseline: B.conversions / 28, format: "number" },
            ...funnelEvidence(R, B)],
          "Look at what changed: new creative, audience, bid strategy or a landing page. If nothing explains it, move budget to the campaigns that held up and refresh the creative.",
          R.spend * roasB - R.revenue);
      }
    } else if (cpaB && B.conversions >= t.minBaselineConversions && R.conversions > 0) {
      const cpaR = R.spend / R.conversions;
      const rise = cpaR / cpaB - 1;
      if (rise >= t.cpaRiseMedium) {
        add("efficiency_drop", rise >= t.cpaRiseHigh ? "high" : "medium", `Cost per conversion up ${pct(rise)}`,
          `Cost per conversion rose from ${money(cpaB)} to ${money(cpaR)} over the last 7 days.`,
          [{ label: "CPA", recent: cpaR, baseline: cpaB, format: "money" }, { label: "Conversions per day", recent: R.conversions / 7, baseline: B.conversions / 28, format: "number" }],
          "Check lead quality and the form or landing page first, then audiences and bids. Hold budget flat until the cost recovers.",
          R.spend - R.conversions * cpaB);
      }
    }

    if (id.provider === "meta" && R.impressions >= t.minImpressions && B.impressions > 0 && B.clicks > 0) {
      const ctrR = R.clicks / R.impressions;
      const ctrB = B.clicks / B.impressions;
      if (ctrR / ctrB - 1 <= -t.ctrDrop) {
        add("ctr_decline", "medium", `Click-through down ${pct(ctrR / ctrB - 1)}`,
          `People click less on the same ads (${(ctrB * 100).toFixed(2)}% → ${(ctrR * 100).toFixed(2)}%), the usual sign of creative fatigue.`,
          [{ label: "CTR", recent: ctrR, baseline: ctrB, format: "pct" }, { label: "Impressions per day", recent: R.impressions / 7, baseline: B.impressions / 28, format: "number" }],
          "Rotate in new creative or a new hook. Frequency is not synced yet, so confirm it in Ads Manager before cutting spend.",
          0);
      }
    }

    const daily = new Map();
    for (const r of list.filter(r => r.date >= flatStart)) daily.set(r.date, (daily.get(r.date) ?? 0) + n(r.spend));
    const L = sum(list.filter(r => r.date >= flatStart));
    if (daily.size >= 12 && cv([...daily.values()]) < t.flatSpendCv && L.spend && accountRoas14 && L.revenue / L.spend >= t.budgetLimitedRoasMultiple * accountRoas14) {
      const roas = L.revenue / L.spend;
      add("budget_limited", "medium", "Possibly held back by its budget",
        `Spend has been almost the same every day for two weeks while its ROAS (${x2(roas)}) is ${x2(roas / accountRoas14)} the account's. That pattern usually means the daily budget, not demand, sets the limit.`,
        [{ label: "ROAS vs the account, last 14 days", recent: roas, baseline: accountRoas14, format: "x" }, { label: "Spend per day, last 14 days", recent: L.spend / 14, baseline: null, format: "money" }],
        "Raise the daily budget by about 20% for a week and watch whether ROAS holds. Budget data is not synced yet, so check the campaign's status in the platform first.",
        L.spend / 14 * 0.2 * 7 * (roas - accountRoas14));
    }
  }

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
      findings.push({
        id: `pacing:${month}`, rule: "pacing", severity: Math.abs(gap) > 0.3 ? "high" : "medium",
        provider: null, accountId: null, campaignId: null, campaignName: null,
        title: over ? `Heading ${pct(gap)} over the monthly budget` : `Heading ${pct(gap)} under the monthly budget`,
        detail: `Month-to-date spend is ${money(mtd)}; at this rate the month ends near ${money(projected)} against a budget of ${money(settings.monthlyBudget)}.`,
        evidence: [{ label: "Projected month vs budget", recent: projected, baseline: settings.monthlyBudget, format: "money" }],
        action: over ? `Cut daily spend by about ${money((projected - settings.monthlyBudget) / (daysInMonth - elapsed || 1))} for the rest of the month, starting with the weakest campaigns.` : "Raise budgets on the campaigns with the best ROAS, or confirm the underspend is intended.",
        impact: Math.round(Math.abs(projected - settings.monthlyBudget)),
      });
    }
  }

  if (store.length) {
    const sR = sum(store.filter(inRecent)).revenue;
    const sB = sum(store.filter(inBase)).revenue;
    const pR = sum(rows.filter(inRecent)).revenue;
    const pB = sum(rows.filter(inBase)).revenue;
    if (sR > 0 && sB > 0 && pB > 0) {
      const ratioR = pR / sR;
      const ratioB = pB / sB;
      const change = ratioR / ratioB - 1;
      if (Math.abs(change) >= t.claimShift) {
        findings.push({
          id: "tracking_gap", rule: "tracking_gap", severity: "medium",
          provider: null, accountId: null, campaignId: null, campaignName: null,
          title: change > 0 ? "Platforms now claim much more of the store's revenue" : "Platforms now claim much less of the store's revenue",
          detail: `Google and Meta reported ${x2(ratioR)} the store's revenue in the last 7 days, against ${x2(ratioB)} before. Real sales do not move like that on their own; a tracking or attribution change usually does.`,
          evidence: [{ label: "Platform ÷ store revenue", recent: ratioR, baseline: ratioB, format: "x" }],
          action: change > 0 ? "Look for a duplicated pixel or conversion action, a new view-through setting, or a conversion event that now fires on more pages." : "Check that the pixel, CAPI and Google conversion tags still fire on the order confirmation page, and that consent changes did not cut them.",
          impact: 0,
        });
      }
    }
  }

  return findings.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || b.impact - a.impact);
}
