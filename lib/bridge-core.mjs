// Why did the account's return change? Either money moved between campaigns with different returns, or the
// campaigns themselves did better or worse. Blended numbers cannot tell the two apart: every campaign can
// improve while the account falls. This splits the change exactly, with no left-over and no order effects.

const n = v => Number(v) || 0;
export const campaignKey = r => `${r.provider}|${r.accountId}|${r.campaignId}`;

/** How each campaign is judged: on revenue if it ever reported any in these rows, on conversions otherwise. */
export function goalsOf(rows) {
  const goals = new Map();
  for (const r of rows) {
    const k = campaignKey(r);
    if (n(r.revenue) > 0) goals.set(k, "revenue");
    else if (!goals.has(k)) goals.set(k, "conversions");
  }
  return goals;
}

function group(rows) {
  const out = new Map();
  for (const r of rows) {
    const k = campaignKey(r);
    const c = out.get(k) ?? { provider: r.provider, accountId: r.accountId, campaignId: r.campaignId, campaignName: r.campaignName, spend: 0, revenue: 0, conversions: 0, clicks: 0 };
    for (const f of ["spend", "revenue", "conversions", "clicks"]) c[f] += n(r[f]);
    c.campaignName = r.campaignName;
    out.set(k, c);
  }
  return out;
}

/** Logarithmic mean: turns a change in a product into a sum of changes in its factors, exactly. */
const logMean = (a, b) => (Math.abs(a - b) < 1e-12 * Math.max(a, b) ? a : (a - b) / Math.log(a / b));

/**
 * Splits the change in return between two periods into:
 *   mix  money moving between campaigns with higher and lower returns (and campaigns starting or stopping)
 *   cpc  what a click costs within campaigns
 *   cvr  how many clicks convert within campaigns
 *   rpc  what a conversion is worth within campaigns (revenue only)
 *
 * With `goal` "revenue" the return is ROAS. With "conversions" it is cost per conversion, so a positive
 * effect means it got dearer. The mix part weights each campaign's average return by its change in share
 * of spend; the rest splits each campaign's own change with logarithmic means (LMDI).
 */
export function accountBridge(current, previous, goal = "revenue") {
  const now = group(current), before = group(previous);
  const spendNow = [...now.values()].reduce((t, c) => t + c.spend, 0);
  const spendBefore = [...before.values()].reduce((t, c) => t + c.spend, 0);
  if (!spendNow || !spendBefore) return null;
  const value = c => (goal === "revenue" ? c.revenue : c.conversions);
  const to = [...now.values()].reduce((t, c) => t + value(c), 0) / spendNow;
  const from = [...before.values()].reduce((t, c) => t + value(c), 0) / spendBefore;
  if (!(to > 0) || !(from > 0)) return null;

  const keys = goal === "revenue" ? ["cpc", "cvr", "rpc"] : ["cpc", "cvr"];
  const effect = { mix: 0, cpc: 0, cvr: 0, rpc: 0 };
  const weight = { cpc: 0, cvr: 0, rpc: 0 }, logs = { cpc: 0, cvr: 0, rpc: 0 };
  const middle = (from + to) / 2;
  const campaigns = [];
  for (const k of new Set([...before.keys(), ...now.keys()])) {
    const a = before.get(k), b = now.get(k);
    const ran = a?.spend > 0 && b?.spend > 0;
    const shareFrom = (a?.spend ?? 0) / spendBefore, shareTo = (b?.spend ?? 0) / spendNow;
    if (!shareFrom && !shareTo) continue;
    const y0 = a?.spend > 0 ? value(a) / a.spend : value(b) / b.spend;
    const y1 = b?.spend > 0 ? value(b) / b.spend : y0;
    const mix = (shareTo - shareFrom) * ((y0 + y1) / 2 - middle);
    const w = (shareFrom + shareTo) / 2;
    const own = ran ? w * (y1 - y0) : 0;
    effect.mix += mix;
    if (own) {
      const parts = c => ({ cpc: c.spend / c.clicks, cvr: c.conversions / c.clicks, rpc: goal === "revenue" ? c.revenue / c.conversions : 1 });
      const whole = c => c.clicks > 0 && c.conversions > 0 && value(c) > 0;
      if (whole(a) && whole(b)) {
        const p0 = parts(a), p1 = parts(b), L = w * logMean(y1, y0);
        for (const f of keys) {
          const ln = Math.log(p1[f] / p0[f]);
          effect[f] += (f === "cpc" ? -1 : 1) * L * ln;
          weight[f] += L; logs[f] += L * ln;
        }
      } else effect.cvr += own; // results appeared or vanished altogether: nothing converts, whatever the click costs
    }
    const c = b ?? a;
    campaigns.push({ provider: c.provider, accountId: c.accountId, campaignId: c.campaignId, campaignName: c.campaignName, status: ran ? "ran" : a?.spend > 0 ? "stopped" : "started", shareFrom, shareTo, returnFrom: a?.spend > 0 ? y0 : null, returnTo: b?.spend > 0 ? y1 : null, mix, own });
  }
  // Cost per conversion is the inverse of conversions per dollar; this factor carries every part across exactly.
  const flip = goal === "revenue" ? 1 : -1 / (from * to);
  const invert = v => (goal === "revenue" ? v : v ? 1 / v : null);
  return {
    goal,
    from: invert(from), to: invert(to),
    steps: ["mix", ...keys].map(key => ({ key, effect: effect[key] * flip, change: key !== "mix" && weight[key] ? Math.exp(logs[key] / weight[key]) - 1 : null })),
    campaigns: campaigns
      .map(c => ({ ...c, mix: c.mix * flip, own: c.own * flip, returnFrom: c.returnFrom == null ? null : invert(c.returnFrom), returnTo: c.returnTo == null ? null : invert(c.returnTo) }))
      .sort((x, y) => Math.abs(y.mix + y.own) - Math.abs(x.mix + x.own)),
  };
}
