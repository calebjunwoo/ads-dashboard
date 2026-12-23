import { pool } from "@/lib/db";
import { ratesBetween } from "@/lib/metrics-store.mjs";
import { campaignTable, channelMix, compare, dailySeries, demoRows, demoStoreRows, previousPeriod, roasBridge, summarize } from "@/lib/overview-core.mjs";
import { blend, combineStoreDays, convertMetricRows, makeConverter, type CombinedDay } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";
import { todayIn } from "@/lib/sync-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const RANGES = [7, 14, 30, 90] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type OverviewData = Awaited<ReturnType<typeof loadOverview>>;

function shift(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Range from URL params: ?days=7|14|30|90 or ?start=&end=. Defaults to the last 30 complete days. */
export function resolveRange(params: { days?: string; start?: string; end?: string }, today: string) {
  const yesterday = shift(today, -1);
  if (params.start && params.end && DATE.test(params.start) && DATE.test(params.end) && params.start <= params.end && params.end <= today) {
    const span = (Date.parse(params.end) - Date.parse(params.start)) / 86_400_000;
    if (span <= 365) return { startDate: params.start, endDate: params.end, days: null };
  }
  const days = RANGES.find(d => String(d) === params.days) ?? 30;
  return { startDate: shift(yesterday, -(days - 1)), endDate: yesterday, days };
}

async function rowsBetween(startDate: string, endDate: string): Promise<MetricRow[]> {
  const { rows } = await pool.query(
    `SELECT to_char(m.date, 'YYYY-MM-DD') AS date, m.provider, m.account_id AS "accountId", m.campaign_id AS "campaignId",
            m.campaign_name AS "campaignName", m.spend::float8 AS spend, m.revenue::float8 AS revenue,
            m.conversions::float8 AS conversions, m.clicks::float8 AS clicks, m.impressions::float8 AS impressions
     FROM daily_campaign_metrics m
     JOIN ad_accounts a ON a.provider = m.provider AND a.account_id = m.account_id AND a.enabled
     WHERE m.date BETWEEN $1 AND $2`,
    [startDate, endDate],
  );
  return rows;
}

type StoreRow = Parameters<typeof combineStoreDays>[0][number];

async function storeRowsBetween(startDate: string, endDate: string): Promise<StoreRow[]> {
  const { rows } = await pool.query(
    `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, s.kind, s.source_id AS "sourceId", s.orders::float8 AS orders,
            s.revenue::float8 AS revenue, s.sessions::float8 AS sessions, s.currency
     FROM store_daily s JOIN data_sources d ON d.kind = s.kind AND d.source_id = s.source_id AND d.enabled
     WHERE s.date BETWEEN $1 AND $2`,
    [startDate, endDate],
  );
  return rows;
}

const sumStore = (days: CombinedDay[]) => days.reduce((t, d) => ({ revenue: t.revenue + d.revenue, orders: t.orders + d.orders, sessions: t.sessions + d.sessions }), { revenue: 0, orders: 0, sessions: 0 });

export async function loadOverview(params: { days?: string; start?: string; end?: string }, options: { demo?: boolean } = {}) {
  const settings = options.demo ? { currency: "AUD", timeZone: "Australia/Melbourne" } : await instanceSettings();
  if (!settings) return { needsSetup: true as const };
  const today = todayIn(settings.timeZone);
  const range = resolveRange(params, today);
  const prev = previousPeriod(range.startDate, range.endDate);
  let current: MetricRow[];
  let previous: MetricRow[];
  let storeCurrent: StoreRow[];
  let storePrevious: StoreRow[];
  let lastSync: string | null = null;
  let missingRates: Array<{ provider: string; accountId: string; currency: string }> = [];
  let storeMissingRates = 0;
  if (options.demo) {
    const all = demoRows(shift(today, -1), 180);
    const store = demoStoreRows(shift(today, -1), 180);
    const inRange = <T extends { date: string }>(rows: T[], r: { startDate: string; endDate: string }) => rows.filter(x => x.date >= r.startDate && x.date <= r.endDate);
    current = inRange(all, range); previous = inRange(all, prev);
    storeCurrent = inRange(store, range); storePrevious = inRange(store, prev);
  } else {
    const [cur, pre, sc, sp, rates, accounts, sync] = await Promise.all([
      rowsBetween(range.startDate, range.endDate), rowsBetween(prev.startDate, prev.endDate),
      storeRowsBetween(range.startDate, range.endDate), storeRowsBetween(prev.startDate, prev.endDate),
      ratesBetween(pool, prev.startDate, range.endDate),
      pool.query<{ provider: string; account_id: string; currency: string | null }>("SELECT provider, account_id, currency FROM ad_accounts"),
      pool.query<{ t: string | null }>("SELECT max(finished_at)::text AS t FROM sync_runs WHERE status = 'ok'"),
    ]);
    const convert = makeConverter(rates);
    const currencies = Object.fromEntries(accounts.rows.map(a => [`${a.provider}:${a.account_id}`, a.currency]));
    const c1 = convertMetricRows(cur, currencies, settings.currency, convert);
    const c2 = convertMetricRows(pre, currencies, settings.currency, convert);
    current = c1.rows; previous = c2.rows;
    missingRates = [...new Map([...c1.missing, ...c2.missing].map(m => [`${m.provider}:${m.accountId}`, m])).values()];
    storeCurrent = sc; storePrevious = sp;
    lastSync = sync.rows[0]?.t ?? null;
    const sCur = combineStoreDays(sc, settings.currency, convert);
    storeMissingRates = sCur.missingRates;
  }
  const convertStore = options.demo ? makeConverter([]) : makeConverter(await ratesBetween(pool, prev.startDate, range.endDate));
  const storeNow = combineStoreDays(storeCurrent, settings.currency, convertStore).days;
  const storeBefore = combineStoreDays(storePrevious, settings.currency, convertStore).days;
  const totals = summarize(current);
  const prevTotals = summarize(previous);
  const storeTotals = sumStore(storeNow);
  const storeBlend = blend(totals, storeTotals);
  const storeBlendPrev = blend(prevTotals, sumStore(storeBefore));
  const storeByDate = new Map(storeNow.map(d => [d.date, d]));
  return {
    needsSetup: false as const,
    demo: Boolean(options.demo),
    settings,
    range,
    previousRange: prev,
    totals,
    previousTotals: prevTotals,
    change: compare(totals, prevTotals),
    bridge: roasBridge(totals, prevTotals),
    channels: channelMix(current, previous).map(c => ({ ...c, change: compare({ spend: c.spend, cpm: c.cpm, cpc: c.cpc, cpa: c.cpa, roas: c.roas, conversions: c.conversions, ctr: c.ctr, cvr: c.cvr },
      c.previous ? { spend: c.previous.spend, cpm: c.previous.impressions ? (c.previous.spend / c.previous.impressions) * 1000 : null, cpc: c.previous.cpc, cpa: c.previous.cpa, roas: c.previous.roas, conversions: c.previous.conversions, ctr: c.previous.ctr, cvr: c.previous.cvr } : {}) })),
    series: dailySeries(current, range.startDate, range.endDate).map(d => ({ ...d, storeRevenue: storeByDate.get(d.date)?.revenue ?? null })),
    campaigns: campaignTable(current, previous, range.startDate, range.endDate),
    store: storeNow.length ? {
      ...storeBlend,
      sessions: storeTotals.sessions,
      source: storeNow.some(d => d.source === "shopify") ? "Shopify" : "GA4",
      change: compare({ storeRevenue: storeBlend.storeRevenue, orders: storeBlend.orders, mer: storeBlend.mer, claimRatio: storeBlend.claimRatio, costPerOrder: storeBlend.costPerOrder },
        { storeRevenue: storeBlendPrev.storeRevenue, orders: storeBlendPrev.orders, mer: storeBlendPrev.mer, claimRatio: storeBlendPrev.claimRatio, costPerOrder: storeBlendPrev.costPerOrder }),
    } : null,
    missingRates,
    storeMissingRates,
    lastSync,
    hasData: current.length > 0,
  };
}
