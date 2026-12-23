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
