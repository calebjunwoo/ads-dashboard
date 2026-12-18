import { pool } from "@/lib/db";
import { diagnose } from "@/lib/diagnosis-core.mjs";
import { ratesBetween } from "@/lib/metrics-store.mjs";
import { demoRows, demoStoreRows } from "@/lib/overview-core.mjs";
import { combineStoreDays, convertMetricRows, makeConverter } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";
import { todayIn } from "@/lib/sync-core.mjs";
import { instanceSettings } from "@/lib/sync";

const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Findings for the 7 days to yesterday against the 28 before, in the workspace currency. */
export async function loadDiagnosis(options: { demo?: boolean } = {}) {
  const settings = options.demo
    ? { currency: "AUD", timeZone: "Australia/Melbourne", monthlyBudget: 32000, minSpend: null as number | null }
    : await instanceSettings();
  if (!settings) return { needsSetup: true as const };
  const endDate = shift(todayIn(settings.timeZone), -1);
  const startDate = shift(endDate, -34);
  const monthStart = `${endDate.slice(0, 7)}-01`;
  const from = monthStart < startDate ? monthStart : startDate;
  let rows: MetricRow[];
  let store: Array<{ date: string; revenue: number; orders: number }>;
  let excluded: Array<{ provider: string; accountId: string; currency: string }> = [];
  if (options.demo) {
    rows = demoRows(endDate, 60).filter(r => r.date >= from);
    store = combineStoreDays(demoStoreRows(endDate, 60).filter(r => r.date >= from), "AUD", makeConverter([])).days;
  } else {
    const [metrics, storeRows, rates, accounts] = await Promise.all([
      pool.query(
        `SELECT to_char(m.date, 'YYYY-MM-DD') AS date, m.provider, m.account_id AS "accountId", m.campaign_id AS "campaignId",
                m.campaign_name AS "campaignName", m.spend::float8 AS spend, m.revenue::float8 AS revenue,
                m.conversions::float8 AS conversions, m.clicks::float8 AS clicks, m.impressions::float8 AS impressions
         FROM daily_campaign_metrics m JOIN ad_accounts a ON a.provider = m.provider AND a.account_id = m.account_id AND a.enabled
         WHERE m.date BETWEEN $1 AND $2`, [from, endDate]),
      pool.query(
        `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, s.kind, s.source_id AS "sourceId", s.orders::float8 AS orders,
                s.revenue::float8 AS revenue, s.sessions::float8 AS sessions, s.currency
         FROM store_daily s JOIN data_sources d ON d.kind = s.kind AND d.source_id = s.source_id AND d.enabled
         WHERE s.date BETWEEN $1 AND $2`, [from, endDate]),
      ratesBetween(pool, from, endDate),
      pool.query<{ provider: string; account_id: string; currency: string | null }>("SELECT provider, account_id, currency FROM ad_accounts"),
    ]);
    const convert = makeConverter(rates);
    const converted = convertMetricRows(metrics.rows as MetricRow[], Object.fromEntries(accounts.rows.map(a => [`${a.provider}:${a.account_id}`, a.currency])), settings.currency, convert);
    rows = converted.rows;
    excluded = converted.missing;
    store = combineStoreDays(storeRows.rows, settings.currency, convert).days;
  }
  const recentSpend = rows.filter(r => r.date > shift(endDate, -7)).reduce((s, r) => s + r.spend, 0);
  // Without a set minimum, a campaign must carry at least 2% of the last week's spend to be judged.
  const minSpend = settings.minSpend ?? Math.max(recentSpend * 0.02, 1);
  const findings = diagnose({ rows, store, endDate, settings: { monthlyBudget: settings.monthlyBudget }, thresholds: { minSpend }, money: v => new Intl.NumberFormat("en", { style: "currency", currency: settings.currency, maximumFractionDigits: 0 }).format(v) });
  return { needsSetup: false as const, demo: Boolean(options.demo), settings, endDate, startDate: shift(endDate, -6), findings, minSpend, excluded, hasData: rows.length > 0 };
}

export type DiagnosisData = Extract<Awaited<ReturnType<typeof loadDiagnosis>>, { needsSetup: false }>;
