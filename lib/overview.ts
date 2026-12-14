import { pool } from "@/lib/db";
import { campaignTable, compare, dailySeries, demoRows, previousPeriod, summarize } from "@/lib/overview-core.mjs";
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

export async function loadOverview(params: { days?: string; start?: string; end?: string }, options: { demo?: boolean } = {}) {
  const settings = options.demo ? { currency: "AUD", timeZone: "Australia/Melbourne" } : await instanceSettings();
  if (!settings) return { needsSetup: true as const };
  const today = todayIn(settings.timeZone);
  const range = resolveRange(params, today);
  const prev = previousPeriod(range.startDate, range.endDate);
  let current: MetricRow[];
  let previous: MetricRow[];
  let lastSync: string | null = null;
  if (options.demo) {
    const all = demoRows(shift(today, -1), 180);
    current = all.filter(r => r.date >= range.startDate && r.date <= range.endDate);
    previous = all.filter(r => r.date >= prev.startDate && r.date <= prev.endDate);
  } else {
    [current, previous] = await Promise.all([rowsBetween(range.startDate, range.endDate), rowsBetween(prev.startDate, prev.endDate)]);
    const { rows } = await pool.query<{ t: string | null }>("SELECT max(finished_at)::text AS t FROM sync_runs WHERE status = 'ok'");
    lastSync = rows[0]?.t ?? null;
  }
  const totals = summarize(current);
  const byProvider = (p: string, rows: MetricRow[]) => summarize(rows.filter(r => r.provider === p));
  return {
    needsSetup: false as const,
    demo: Boolean(options.demo),
    settings,
    range,
    previousRange: prev,
    totals,
    change: compare(totals, summarize(previous)),
    channels: (["google", "meta"] as const).map(p => ({ provider: p, ...byProvider(p, current), change: compare(byProvider(p, current), byProvider(p, previous)) })),
    series: dailySeries(current, range.startDate, range.endDate),
    campaigns: campaignTable(current, previous, range.startDate, range.endDate),
    lastSync,
    hasData: current.length > 0,
  };
}
