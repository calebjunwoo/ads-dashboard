import { pool } from "@/lib/db";
import { ratesBetween } from "@/lib/metrics-store.mjs";
import { demoRows, demoStoreRows } from "@/lib/overview-core.mjs";
import { planBudget, type Plan } from "@/lib/planner-core.mjs";
import { plannerInput } from "@/lib/planner-input.mjs";
import { combineStoreDays, convertMetricRows, makeConverter } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";
import { todayIn } from "@/lib/sync-core.mjs";
import { instanceSettings } from "@/lib/sync";

const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const cache = new Map<string, unknown>(); // plans take about a second; recompute after each sync

export type PlannerData = {
  needsSetup: false; demo: boolean; currency: string; startDate: string; endDate: string;
  target: "store" | "platform"; calibration: number; plan: Plan;
  units: Array<{ id: string; name: string; provider: "google" | "meta"; campaignId: string; accountId: string }>;
  fixed: Array<{ id: string; name: string; provider: "google" | "meta"; reason: string }>;
};

export async function loadPlanner(options: { demo?: boolean } = {}): Promise<PlannerData | { needsSetup: true }> {
  const settings = options.demo ? { currency: "AUD", timeZone: "Australia/Melbourne" } : await instanceSettings();
  if (!settings) return { needsSetup: true };
  const endDate = shift(todayIn(settings.timeZone), -1);
  const startDate = shift(endDate, -179);
  let key = `demo:${endDate}`;
  if (!options.demo) {
    const { rows } = await pool.query<{ t: string | null }>("SELECT max(finished_at)::text AS t FROM sync_runs WHERE status = 'ok'");
    key = `live:${endDate}:${rows[0]?.t}:${settings.currency}`;
  }
  if (cache.has(key)) return cache.get(key) as PlannerData;

  let rows: MetricRow[];
  let store: Array<{ date: string; revenue: number }>;
  if (options.demo) {
    rows = demoRows(endDate, 180);
    store = combineStoreDays(demoStoreRows(endDate, 180), "AUD", makeConverter([])).days;
  } else {
    const [metrics, storeRows, rates, accounts] = await Promise.all([
      pool.query(
        `SELECT to_char(m.date, 'YYYY-MM-DD') AS date, m.provider, m.account_id AS "accountId", m.campaign_id AS "campaignId",
                m.campaign_name AS "campaignName", m.spend::float8 AS spend, m.revenue::float8 AS revenue,
                m.conversions::float8 AS conversions, m.clicks::float8 AS clicks, m.impressions::float8 AS impressions
         FROM daily_campaign_metrics m JOIN ad_accounts a ON a.provider = m.provider AND a.account_id = m.account_id AND a.enabled
         WHERE m.date BETWEEN $1 AND $2`, [startDate, endDate]),
      pool.query(
        `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, s.kind, s.source_id AS "sourceId", s.orders::float8 AS orders,
                s.revenue::float8 AS revenue, s.sessions::float8 AS sessions, s.currency
         FROM store_daily s JOIN data_sources d ON d.kind = s.kind AND d.source_id = s.source_id AND d.enabled
         WHERE s.date BETWEEN $1 AND $2`, [startDate, endDate]),
      ratesBetween(pool, startDate, endDate),
      pool.query<{ provider: string; account_id: string; currency: string | null }>("SELECT provider, account_id, currency FROM ad_accounts"),
    ]);
    const convert = makeConverter(rates);
    rows = convertMetricRows(metrics.rows as MetricRow[], Object.fromEntries(accounts.rows.map(a => [`${a.provider}:${a.account_id}`, a.currency])), settings.currency, convert).rows;
    store = combineStoreDays(storeRows.rows, settings.currency, convert).days;
  }
  const input = plannerInput({ rows, store, startDate, endDate });
  const days = new Set(rows.map(r => r.date)).size;
  const plan: Plan = days < 56
    ? { ok: false, reason: `The planner needs at least 56 days of synced history; there are ${days}. The first sync pulls 180 days, so this usually means accounts were added recently or the sync has not run yet.` }
    : planBudget({ units: input.units, calibration: input.calibration, startWeekday: input.startWeekday });
  const accountOf = new Map(rows.map(r => [`${r.provider}:${r.accountId}:${r.campaignId}`, r.accountId]));
  const data: PlannerData = {
    needsSetup: false, demo: Boolean(options.demo), currency: settings.currency, startDate, endDate,
    target: input.target, calibration: input.calibration, plan,
    units: input.units.map(u => ({ id: u.id, name: u.name, provider: u.provider, campaignId: u.campaignId, accountId: accountOf.get(u.id) ?? "" })),
    fixed: input.fixed,
  };
  if (cache.size > 20) cache.clear();
  cache.set(key, data);
  return data;
}
