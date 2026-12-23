/**
 * Daily series for the planner. Units are the largest campaigns with revenue (up to `maxUnits`);
 * campaigns without revenue (lead generation) and the long tail stay at their current spend.
 * Each unit carries its own attributed revenue. When the store covers at least 90% of days,
 * `calibration` scales platform revenue to what the store actually recorded.
 *
 * With `valuePerConversion` (gross margin a trial or lead is worth, by campaign) campaigns are compared on
 * the customers they bring instead of on revenue. `include` keeps a campaign in even if it is a small one.
 */
export function plannerInput({ rows, store = [], startDate, endDate, maxUnits = 8, valuePerConversion = null, include = null }) {
  const dates = [];
  for (let t = Date.parse(`${startDate}T00:00:00Z`); t <= Date.parse(`${endDate}T00:00:00Z`); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  const index = new Map(dates.map((d, i) => [d, i]));
  const campaigns = new Map();
  for (const r of rows) {
    if (!index.has(r.date)) continue;
    const key = `${r.provider}:${r.accountId}:${r.campaignId}`;
    if (!campaigns.has(key)) campaigns.set(key, { id: key, name: r.campaignName, provider: r.provider, campaignId: r.campaignId, spend: new Array(dates.length).fill(0), daily: new Array(dates.length).fill(0), total: 0, revenue: 0 });
    const c = campaigns.get(key);
    c.spend[index.get(r.date)] += Number(r.spend) || 0;
    c.total += Number(r.spend) || 0;
    const worth = valuePerConversion ? (Number(r.conversions) || 0) * (valuePerConversion[key] ?? 0) : Number(r.revenue) || 0;
    c.revenue += worth;
    c.daily[index.get(r.date)] += worth;
    c.name = r.campaignName;
  }
  const all = [...campaigns.values()].sort((a, b) => b.total - a.total);
  const able = all.filter(c => c.revenue > 0 && c.total > 0);
  const units = able.slice(0, maxUnits);
  const wanted = able.find(c => c.id === include);
  if (wanted && !units.includes(wanted)) units[units.length - 1] = wanted;
  const fixed = all.filter(c => !units.includes(c));
  const storeByDate = new Map(store.map(d => [d.date, Number(d.revenue) || 0]));
  const storeDays = dates.filter(d => storeByDate.get(d) > 0).length;
  const useStore = !valuePerConversion && storeDays >= 0.9 * dates.length;
  const platformTotal = all.reduce((s, c) => s + c.revenue, 0);
  const storeTotal = dates.reduce((s, d) => s + (storeByDate.get(d) ?? 0), 0);
  return {
    dates,
    startWeekday: new Date(`${startDate}T00:00:00Z`).getUTCDay(),
    units: units.map(({ id, name, provider, campaignId, spend, daily }) => ({ id, name, provider, campaignId, spend, revenue: daily })),
    fixed: fixed.map(c => ({ id: c.id, name: c.name, provider: c.provider, reason: c.revenue > 0 ? "smaller campaign, kept as is" : valuePerConversion ? "no known customers yet, kept as is" : "no revenue (lead generation), kept as is" })),
    // Platform revenue is scaled to the store's total; without a store it is used as reported.
    calibration: useStore && platformTotal > 0 ? storeTotal / platformTotal : 1,
    target: valuePerConversion ? "customers" : useStore ? "store" : "platform",
  };
}
