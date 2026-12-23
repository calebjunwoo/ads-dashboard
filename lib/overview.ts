import { accountBridge, campaignKey, goalsOf, type Goal } from "@/lib/bridge-core.mjs";
import { asReported, between, loadDataset, shift } from "@/lib/dataset";
import type { DemoBusiness } from "@/lib/demo-core.mjs";
import { campaignTable, channelMix, compare, dailySeries, previousPeriod, summarize } from "@/lib/overview-core.mjs";
import { blend, type CombinedDay } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";

export const RANGES = [7, 14, 30, 90] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type OverviewData = Awaited<ReturnType<typeof loadOverview>>;

/** Range from URL params: ?days=7|14|30|90 or ?start=&end=. Defaults to the last 30 complete days. */
export function resolveRange(params: { days?: string; start?: string; end?: string }, lastDay: string) {
  if (params.start && params.end && DATE.test(params.start) && DATE.test(params.end) && params.start <= params.end && params.end <= shift(lastDay, 1)) {
    const span = (Date.parse(params.end) - Date.parse(params.start)) / 86_400_000;
    if (span <= 365) return { startDate: params.start, endDate: params.end, days: null };
  }
  const days = RANGES.find(d => String(d) === params.days) ?? 30;
  return { startDate: shift(lastDay, -(days - 1)), endDate: lastDay, days };
}

const sumStore = (days: CombinedDay[]) => days.reduce((t, d) => ({ revenue: t.revenue + d.revenue, orders: t.orders + d.orders, sessions: t.sessions + d.sessions }), { revenue: 0, orders: 0, sessions: 0 });

export async function loadOverview(params: { days?: string; start?: string; end?: string }, options: { demo?: DemoBusiness } = {}) {
  const data = await loadDataset({ demo: options.demo, from: today => previousPeriod(resolveRange(params, shift(today, -1)).startDate, today).startDate });
  if (!data) return { needsSetup: true as const };
  const range = resolveRange(params, data.endDate);
  const prev = previousPeriod(range.startDate, range.endDate);
  const current = between(data.rows, range.startDate, range.endDate);
  const previous = between(data.rows, prev.startDate, prev.endDate);
  const reported = asReported(current);

  // Campaigns with revenue and campaigns that only bring trials or leads are never averaged together.
  const goals = goalsOf(data.rows);
  const goal: Goal = data.economics ? (data.economics.model === "store" ? "revenue" : "conversions") : [...goals.values()].includes("revenue") || !goals.size ? "revenue" : "conversions";
  const of = <T extends MetricRow>(rows: T[], g: Goal) => rows.filter(r => goals.get(campaignKey(r)) === g);
  // Everything that is compared uses settled numbers on both sides; what is shown matches the platforms.
  const totals = summarize(of(reported, goal));
  const settled = summarize(of(current, goal));
  const before = summarize(of(previous, goal));
  const other = summarize(of(reported, goal === "revenue" ? "conversions" : "revenue"));
  const all = summarize(reported), allBefore = summarize(previous);

  const storeNow = between(data.store, range.startDate, range.endDate);
  const storeTotals = sumStore(storeNow);
  const store = blend(all, storeTotals), storeBefore = blend(allBefore, sumStore(between(data.store, prev.startDate, prev.endDate)));
  const storeByDate = new Map(storeNow.map(d => [d.date, d]));
  const arrived = new Map<string, { seen: number; due: number }>();
  for (const r of current) {
    const d = arrived.get(r.date) ?? { seen: 0, due: 0 };
    d.seen += r.reported.conversions; d.due += r.conversions;
    arrived.set(r.date, d);
  }
  const measures = (c: ReturnType<typeof summarize>) => ({ spend: c.spend, cpm: c.impressions ? (c.spend / c.impressions) * 1000 : null, cpc: c.cpc, cpa: c.cpa, roas: c.roas, conversions: c.conversions, ctr: c.ctr, cvr: c.cvr });
  const shown = new Map(campaignTable(reported, previous, range.startDate, range.endDate).map(c => [campaignKey(c), c]));
  return {
    needsSetup: false as const,
    demo: data.demo,
    settings: data.settings,
    noun: data.noun,
    goal,
    range,
    previousRange: prev,
    spend: all.spend,
    totals,
    settled,
    previousTotals: before,
    change: { ...compare(settled, before), spend: compare({ spend: all.spend }, { spend: allBefore.spend }).spend },
    other: other.spend > 0 ? other : null,
    arriving: { missing: settled.conversions - totals.conversions, learned: data.curves.google.learned || data.curves.meta.learned },
    bridge: accountBridge(of(current, goal), of(previous, goal), goal),
    channels: channelMix(of(current, goal), of(previous, goal)).map(c => ({ ...c, change: compare(measures(c), c.previous ? measures(c.previous) : {}) })),
    series: dailySeries(reported, range.startDate, range.endDate).map(d => {
      const a = arrived.get(d.date);
      return { ...d, storeRevenue: storeByDate.get(d.date)?.revenue ?? null, arrived: a?.due ? a.seen / a.due : 1 };
    }),
    campaigns: campaignTable(current, previous, range.startDate, range.endDate).map(c => {
      const now = shown.get(campaignKey(c)) ?? c;
      return { ...now, change: c.change, goal: goals.get(campaignKey(c)) ?? goal };
    }),
    store: storeNow.length ? {
      ...store,
      sessions: storeTotals.sessions,
      source: storeNow.some(d => d.source === "shopify") ? "Shopify" : "GA4",
      change: compare({ storeRevenue: store.storeRevenue, orders: store.orders, mer: store.mer, claimRatio: store.storeRevenue ? summarize(current).revenue / store.storeRevenue : null, costPerOrder: store.costPerOrder },
        { storeRevenue: storeBefore.storeRevenue, orders: storeBefore.orders, mer: storeBefore.mer, claimRatio: storeBefore.claimRatio, costPerOrder: storeBefore.costPerOrder }),
    } : null,
    missingRates: data.missingRates,
    storeMissingRates: data.storeMissingRates,
    lastSync: data.lastSync,
    staleDays: data.staleDays,
    hasData: current.length > 0,
  };
}
