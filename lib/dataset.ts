import { pool } from "@/lib/db";
import { DEMO_BUSINESSES, demoOutcomes, demoReportedRows, demoSnapshots, demoStoreRows, type DemoBusiness } from "@/lib/demo-core.mjs";
import { MODELS, type Economics, type OutcomeRow } from "@/lib/economics-core.mjs";
import { judgeThrough, lastCompleteDay, learnCurves, settleRows, type Curves, type SettledRow } from "@/lib/maturity-core.mjs";
import { outcomesBetween, ratesBetween, snapshotsUntil } from "@/lib/metrics-store.mjs";
import { combineStoreDays, convertMetricRows, makeConverter, type CombinedDay } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";
import { todayIn } from "@/lib/sync-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const shift = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const HISTORY_DAYS = 180;

export type Dataset = {
  demo: DemoBusiness | null;
  settings: { currency: string; timeZone: string; monthlyBudget: number | null; minSpend: number | null };
  economics: Economics | null;
  /** What the business calls a result: order, trial, lead, or conversion when it has not been set. */
  noun: string;
  /** Rows with late conversions estimated in; what the platform shows today is in `reported`. */
  rows: SettledRow[];
  store: CombinedDay[];
  outcomes: OutcomeRow[];
  curves: Curves;
  /** The last day a sync saw in full. Pages never judge a day still running. */
  endDate: string;
  /** Per platform, the last day complete enough to compare results on. */
  through: Record<"google" | "meta", string>;
  missingRates: Array<{ provider: string; accountId: string; currency: string }>;
  storeMissingRates: number;
  lastSync: string | null;
  /** Whole days since the last day in the data, beyond the usual one. */
  staleDays: number;
};

export const DEMOS = Object.keys(DEMO_BUSINESSES) as DemoBusiness[];
export const demoFrom = (value: string | undefined): DemoBusiness => DEMOS.find(d => d === value) ?? "store";

/** Everything the pages work from, in the workspace currency, for the last 180 days (or since `from`, if earlier). */
export async function loadDataset(options: { demo?: DemoBusiness | null; from?: (today: string) => string } = {}): Promise<Dataset | null> {
  if (options.demo) {
    const { settings, economics } = DEMO_BUSINESSES[options.demo];
    const asOf = process.env.DEMO_DATE || todayIn(settings.timeZone); // the browser tests pin the date
    const curves = learnCurves(demoSnapshots(options.demo, asOf));
    const endDate = shift(asOf, -1);
    return {
      demo: options.demo, settings, economics, noun: MODELS[economics.model].noun,
      rows: settleRows(demoReportedRows(options.demo, asOf), curves, asOf),
      store: options.demo === "store" ? combineStoreDays(demoStoreRows(endDate, HISTORY_DAYS), settings.currency, makeConverter([])).days : [],
      outcomes: demoOutcomes(options.demo, asOf), curves, endDate, through: judgeThrough(curves, asOf, endDate),
      missingRates: [], storeMissingRates: 0, lastSync: null, staleDays: 0,
    };
  }
  const settings = await instanceSettings();
  if (!settings) return null;
  const today = todayIn(settings.timeZone);
  const usual = shift(today, -HISTORY_DAYS);
  const asked = options.from?.(today) ?? usual;
  const from = asked < usual ? asked : usual;
  const [metrics, storeRows, rates, accounts, snapshots, outcomes, sync] = await Promise.all([
    pool.query<MetricRow & { syncedOn: string }>(
      `SELECT to_char(m.date, 'YYYY-MM-DD') AS date, m.provider, m.account_id AS "accountId", m.campaign_id AS "campaignId",
              m.campaign_name AS "campaignName", m.spend::float8 AS spend, m.revenue::float8 AS revenue,
              m.conversions::float8 AS conversions, m.clicks::float8 AS clicks, m.impressions::float8 AS impressions,
              to_char(m.synced_at AT TIME ZONE $3, 'YYYY-MM-DD') AS "syncedOn"
       FROM daily_campaign_metrics m JOIN ad_accounts a ON a.provider = m.provider AND a.account_id = m.account_id AND a.enabled
       WHERE m.date BETWEEN $1 AND $2 ORDER BY m.date`, [from, today, settings.timeZone]),
    pool.query(
      `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, s.kind, s.source_id AS "sourceId", s.orders::float8 AS orders,
              s.revenue::float8 AS revenue, s.sessions::float8 AS sessions, s.currency
       FROM store_daily s JOIN data_sources d ON d.kind = s.kind AND d.source_id = s.source_id AND d.enabled
       WHERE s.date BETWEEN $1 AND $2`, [from, today]),
    ratesBetween(pool, from, today),
    pool.query<{ provider: string; account_id: string; currency: string | null }>("SELECT provider, account_id, currency FROM ad_accounts"),
    snapshotsUntil(pool, today),
    outcomesBetween(pool, from, today),
    pool.query<{ t: string | null }>("SELECT max(finished_at)::text AS t FROM sync_runs WHERE status = 'ok'"),
  ]);
  const convert = makeConverter(rates);
  const converted = convertMetricRows(metrics.rows, Object.fromEntries(accounts.rows.map(a => [`${a.provider}:${a.account_id}`, a.currency])), settings.currency, convert);
  const store = combineStoreDays(storeRows.rows, settings.currency, convert);
  const endDate = lastCompleteDay(converted.rows, shift(today, -1));
  const curves = learnCurves(snapshots);
  return {
    demo: null,
    settings: { currency: settings.currency, timeZone: settings.timeZone, monthlyBudget: settings.monthlyBudget, minSpend: settings.minSpend },
    economics: settings.economics, noun: settings.economics ? MODELS[settings.economics.model].noun : "conversion",
    rows: settleRows(converted.rows, curves, today), store: store.days, outcomes, curves, endDate,
    through: judgeThrough(curves, shift(endDate, 1), endDate),
    missingRates: converted.missing, storeMissingRates: store.missingRates, lastSync: sync.rows[0]?.t ?? null,
    staleDays: converted.rows.length ? Math.max(0, Math.round((Date.parse(shift(today, -1)) - Date.parse(endDate)) / 86_400_000)) : 0,
  };
}

export const between = <T extends { date: string }>(rows: T[], from: string, to: string) => rows.filter(r => r.date >= from && r.date <= to);

/** The numbers as the platforms show them today, before late conversions are estimated in. */
export const asReported = (rows: SettledRow[]): MetricRow[] => rows.map(r => ({ ...r, conversions: r.reported.conversions, revenue: r.reported.revenue }));
