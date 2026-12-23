const DAY = 86_400_000;
const toMs = d => Date.parse(`${d}T00:00:00Z`);
const shift = (d, days) => new Date(toMs(d) + days * DAY).toISOString().slice(0, 10);
const round = (x, places = 6) => Math.round(x * 10 ** places) / 10 ** places;
const FIELDS = ["spend", "revenue", "conversions", "clicks", "impressions"];

export function daysBetween(startDate, endDate) {
  return Math.round((toMs(endDate) - toMs(startDate)) / DAY) + 1;
}

/** The same number of days immediately before the range. */
export function previousPeriod(startDate, endDate) {
  const n = daysBetween(startDate, endDate);
  return { startDate: shift(startDate, -n), endDate: shift(startDate, -1) };
}

const ratio = (a, b) => (b ? a / b : null);

export function summarize(rows) {
  const t = { spend: 0, revenue: 0, conversions: 0, clicks: 0, impressions: 0 };
  for (const r of rows) for (const f of FIELDS) t[f] += Number(r[f]) || 0;
  for (const f of FIELDS) t[f] = round(t[f], 4);
  return {
    ...t,
    roas: ratio(t.revenue, t.spend),
    cpa: ratio(t.spend, t.conversions),
    ctr: ratio(t.clicks, t.impressions),
    cpc: ratio(t.spend, t.clicks),
    cvr: ratio(t.conversions, t.clicks),
  };
}

/** Relative change per key; null when either side is missing or the previous value is zero. */
export function compare(current, previous) {
  const out = {};
  for (const key of Object.keys(current)) {
    const a = current[key];
    const b = previous?.[key];
    out[key] = a === 0 && b === 0 ? 0 : a == null || b == null || b === 0 ? null : round(a / b - 1);
  }
  return out;
}

/**
 * Splits a ROAS change into its three parts, one at a time in this order:
 * cost per click, then conversion rate, then revenue per conversion (ROAS = CVR × revenue per conversion ÷ CPC).
 * The effects add up to the whole change; a different order would split it differently.
 */
export function roasBridge(current, previous) {
  const parts = s => (s && s.clicks > 0 && s.conversions > 0 && s.revenue > 0 && s.spend > 0)
    ? { cpc: s.spend / s.clicks, cvr: s.conversions / s.clicks, rpc: s.revenue / s.conversions } : null;
  const a = parts(previous);
  const b = parts(current);
  if (!a || !b) return null;
  const roas = p => (p.cvr * p.rpc) / p.cpc;
  const steps = [];
  let at = { ...a };
  for (const key of ["cpc", "cvr", "rpc"]) {
    const before = roas(at);
    at = { ...at, [key]: b[key] };
    steps.push({ key, from: a[key], to: b[key], effect: roas(at) - before });
  }
  return { from: roas(a), to: roas(b), steps };
}

/** Each platform's totals with its share of spend, the change in share (in points) and last period's figures. */
export function channelMix(current, previous) {
  const total = rows => rows.reduce((t, r) => t + (Number(r.spend) || 0), 0);
  const nowSpend = total(current);
  const prevSpend = total(previous);
  const out = [];
  for (const provider of ["google", "meta"]) {
    const nowRows = current.filter(r => r.provider === provider);
    const prevRows = previous.filter(r => r.provider === provider);
    const s = summarize(nowRows);
    const p = prevRows.length ? summarize(prevRows) : null;
    if (!s.spend && !p?.spend) continue;
    const share = nowSpend ? s.spend / nowSpend : 0;
    const prevShare = p && prevSpend ? p.spend / prevSpend : null;
    out.push({
      provider, ...s,
      cpm: s.impressions ? (s.spend / s.impressions) * 1000 : null,
      share: round(share),
      shareChange: prevShare == null ? null : round(share - prevShare),
      previous: p,
    });
  }
  return out;
}

const empty = () => ({ spend: 0, revenue: 0, conversions: 0, clicks: 0, impressions: 0 });

/** One entry per day in the range, with totals per provider and overall. */
export function dailySeries(rows, startDate, endDate) {
  const days = new Map();
  for (let i = 0; i < daysBetween(startDate, endDate); i++) {
    days.set(shift(startDate, i), { google: empty(), meta: empty(), total: empty() });
  }
  for (const r of rows) {
    const day = days.get(r.date);
    if (!day) continue;
    for (const f of FIELDS) {
      const v = Number(r[f]) || 0;
      if (day[r.provider]) day[r.provider][f] += v;
      day.total[f] += v;
    }
  }
  return [...days].map(([date, v]) => ({ date, ...v }));
}

const keyOf = r => `${r.provider}|${r.accountId}|${r.campaignId}`;

/** One row per campaign, highest spend first, with change against the previous period. */
export function campaignTable(current, previous, startDate, endDate) {
  const n = daysBetween(startDate, endDate);
  const groups = new Map();
  for (const r of current) {
    const k = keyOf(r);
    if (!groups.has(k)) groups.set(k, { rows: [], first: r });
    groups.get(k).rows.push(r);
  }
  const before = new Map();
  for (const r of previous) {
    const k = keyOf(r);
    if (!before.has(k)) before.set(k, []);
    before.get(k).push(r);
  }
  const table = [];
  for (const [k, { rows, first }] of groups) {
    const s = summarize(rows);
    const p = before.has(k) ? summarize(before.get(k)) : null;
    const spendByDay = new Array(n).fill(0);
    for (const r of rows) {
      const i = daysBetween(startDate, r.date) - 1;
      if (i >= 0 && i < n) spendByDay[i] += Number(r.spend) || 0;
    }
    table.push({
      provider: first.provider,
      accountId: first.accountId,
      campaignId: first.campaignId,
      campaignName: rows.at(-1).campaignName,
      ...s,
      change: p ? compare(s, p) : compare(s, {}),
      spendByDay: spendByDay.map(v => round(v, 2)),
    });
  }
  return table.sort((a, b) => b.spend - a.spend);
}

// Sample data for the demo page. Deterministic, clearly labelled, never mixed with real accounts.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_CAMPAIGNS = [
  // provider, id, name, daily spend, ROAS, average order, CPC, CTR, shape
  ["google", "g1", "Brand Search", 60, 9.5, 85, 0.9, 0.12, "capped"],
  ["google", "g2", "Generic Search · Running shoes", 180, 2.6, 92, 1.8, 0.045, "flat"],
  ["google", "g3", "Performance Max · All products", 260, 3.1, 88, 0.7, 0.012, "growing"],
  ["google", "g4", "Display Remarketing", 45, 1.4, 80, 0.4, 0.004, "flat"],
  ["meta", "m1", "Advantage+ Shopping · Prospecting", 320, 2.4, 78, 1.1, 0.011, "flat"],
  ["meta", "m2", "Retargeting · 30-day visitors", 90, 4.2, 82, 0.9, 0.016, "flat"],
  ["meta", "m3", "UGC creative test · Q4", 140, 2.2, 75, 1.3, 0.010, "fatigue"],
  ["meta", "m4", "Lead form · Wholesale enquiries", 35, 0, 0, 1.6, 0.008, "leads"],
];

export function demoRows(endDate, days = 90) {
  const out = [];
  const epoch = Date.parse("2026-01-05T00:00:00Z"); // budget changes land on fixed fortnights, whatever the range
  for (const [provider, id, name, base, roas, aov, cpc, ctr, shape] of DEMO_CAMPAIGNS) {
    const random = rng([...id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7));
    const level = rng([...id].reduce((h, c) => h * 17 + c.charCodeAt(0), 3));
    const levels = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const date = shift(endDate, -i);
      const progress = (days - 1 - i) / Math.max(days - 1, 1);
      const fortnight = Math.floor((toMs(date) - epoch) / (14 * DAY));
      if (!levels.has(fortnight)) levels.set(fortnight, 0.65 + 0.7 * level());
      const weekday = new Date(toMs(date)).getUTCDay();
      const weekly = weekday === 0 || weekday === 6 ? 0.85 : 1.05;
      // Marketers change budgets every couple of weeks; that variation is what lets the planner learn the curves.
      let x = levels.get(fortnight) * weekly * (0.9 + 0.2 * random());
      if (shape === "capped") x = 0.97 + 0.03 * random(); // budget-limited: the daily cap is reached every day
      if (shape === "growing") x *= 0.75 + 0.5 * progress;
      let spend = round(base * x, 2);
      // Diminishing returns: revenue = roas × base × x(1+h)/(x+h), so ROAS at the usual budget is `roas`.
      const h = shape === "capped" ? 6 : 2.5;
      let dayRoas = roas * ((1 + h) / (x + h)) * (0.85 + 0.3 * random());
      if (shape === "fatigue" && progress > 0.8) dayRoas *= 1 - (progress - 0.8) * 3;
      const clicks = Math.max(1, Math.round(spend / (cpc * (0.9 + 0.2 * random()))));
      const impressions = Math.max(clicks, Math.round(clicks / (ctr * (shape === "fatigue" && progress > 0.8 ? 0.7 : 1))));
      const revenue = shape === "leads" ? 0 : round(spend * dayRoas, 2);
      const conversions = shape === "leads" ? Math.round(clicks * 0.06) : Math.round(revenue / aov);
      out.push({ date, provider, accountId: `demo-${provider}`, campaignId: id, campaignName: name, spend, revenue, conversions, clicks, impressions });
    }
  }
  return out;
}

/** Sample Shopify and GA4 days that match demoRows: the store records about 70% of what the platforms claim. */
export function demoStoreRows(endDate, days = 90) {
  const ads = demoRows(endDate, days);
  const byDate = new Map();
  for (const r of ads) {
    const d = byDate.get(r.date) ?? { revenue: 0, clicks: 0 };
    d.revenue += r.revenue; d.clicks += r.clicks;
    byDate.set(r.date, d);
  }
  const random = rng(4242);
  const out = [];
  for (const [date, d] of [...byDate].sort()) {
    const revenue = round(d.revenue * (0.64 + 0.12 * random()), 2);
    const orders = Math.max(1, Math.round(revenue / 86));
    out.push({ date, kind: "shopify", sourceId: "demo-store.myshopify.com", orders, revenue, sessions: 0, currency: "AUD" });
    out.push({ date, kind: "ga4", sourceId: "demo-ga4", orders: Math.round(orders * 0.9), revenue: round(revenue * 0.9, 2), sessions: Math.round(d.clicks * 1.35), currency: "AUD" });
  }
  return out;
}
