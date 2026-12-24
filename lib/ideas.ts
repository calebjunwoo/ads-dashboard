import { demoIdeas } from "@/lib/demo-ideas.mjs";
import type { DemoBusiness } from "@/lib/demo-core.mjs";
import { pool } from "@/lib/db";
import { loadDataset, shift } from "@/lib/dataset";
import type { Economics } from "@/lib/economics-core.mjs";
import { ideaIn, type LinkStatus } from "@/lib/idea-id-core.mjs";
import { ideaPayback, reconcile, spendByIdea, type AdCheck, type ControlTotal, type IdeaTable, type Payment, type PaymentCheck } from "@/lib/ideas-core.mjs";
import { adsBetween, controlTotals, listIdeas, paymentsUntil, type AdSpendRow } from "@/lib/ideas-store.mjs";
import { ratesBetween } from "@/lib/metrics-store.mjs";
import { makeConverter } from "@/lib/store-core.mjs";
import type { MetricRow } from "@/lib/sync-core.mjs";

export type BrokenLink = { provider: "google" | "meta"; name: string; campaignName: string; ideaId: string | null; status: LinkStatus; spend: number };
export type IdeasData =
  | { state: "setup"; demo: null }
  | { state: "inputs"; demo: DemoBusiness | null }
  | {
      state: "ready"; demo: DemoBusiness | null; currency: string; inputs: Economics; endDate: string; table: IdeaTable; checks: { ads: AdCheck[]; payments: PaymentCheck[] };
      /** Ads of the last 30 days whose name and link do not both carry one ID. */
      broken: BrokenLink[]; names: Record<string, string>; hasPayments: boolean; hasAds: boolean; warnings: string[];
    };

type Native = {
  campaignRows: Array<MetricRow & { currency: string }>; adRows: Array<Omit<AdSpendRow, "nameId" | "linkId">>; payments: Array<Payment & { currency: string }>;
  storeRows: Array<{ date: string; revenue: number; currency: string | null }>; typed: ControlTotal[]; names: Record<string, string>;
};

/** The stored rows, each still in its own currency. */
async function stored(endDate: string, currency: string): Promise<Native & { warnings: string[] }> {
  const from = shift(endDate, -179);
  const [campaigns, adRows, payments, store, typed, ideas, failed] = await Promise.all([
    pool.query<MetricRow & { currency: string | null }>(
      `SELECT to_char(m.date, 'YYYY-MM-DD') AS date, m.provider, m.account_id AS "accountId", m.campaign_id AS "campaignId", m.campaign_name AS "campaignName", m.spend::float8 AS spend, a.currency
       FROM daily_campaign_metrics m JOIN ad_accounts a ON a.provider = m.provider AND a.account_id = m.account_id AND a.enabled WHERE m.date BETWEEN $1 AND $2`, [from, endDate]),
    adsBetween(pool, from, endDate), paymentsUntil(pool, endDate),
    pool.query<{ date: string; kind: string; revenue: number; currency: string | null }>(
      `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, s.kind, s.revenue::float8 AS revenue, s.currency FROM store_daily s JOIN data_sources d ON d.kind = s.kind AND d.source_id = s.source_id AND d.enabled
       WHERE s.date BETWEEN $1 AND $2 AND s.kind = 'shopify'`, [from, endDate]),
    controlTotals(pool), listIdeas(pool),
    pool.query<{ provider: string; account_id: string; error: string | null; status: string }>(
      `SELECT DISTINCT ON (provider, account_id) provider, account_id, status, error FROM sync_runs WHERE provider IN ('google:ads', 'meta:ads', 'tracking') ORDER BY provider, account_id, finished_at DESC`),
  ]);
  const label: Record<string, string> = { "google:ads": "Google Ads, spend by ad", "meta:ads": "Meta Ads, spend by ad", tracking: "Payments from the tracking server" };
  const warnings = failed.rows.filter(r => r.status === "error").map(r => `${label[r.provider]}: the last sync failed. ${r.error}`);
  const months = (source: string) => new Set(payments.filter(p => p.source === source).map(p => p.date.slice(0, 7)));
  const uploaded = months("upload"), twice = [...months("tracking")].filter(m => uploaded.has(m));
  if (twice.length) warnings.push(`Payments for ${twice.join(", ")} came both from the tracking server and from an upload. If they are the same payments, they are counted twice: delete the upload.`);
  return { campaignRows: campaigns.rows.map(r => ({ ...r, currency: r.currency ?? currency })), adRows, payments, storeRows: store.rows, typed, names: Object.fromEntries(ideas.map(i => [i.id, i.name])), warnings };
}

export async function loadIdeas(options: { demo?: DemoBusiness } = {}): Promise<IdeasData> {
  const data = await loadDataset(options);
  if (!data) return { state: "setup", demo: null };
  if (!data.economics) return { state: "inputs", demo: data.demo };
  const { endDate, economics: inputs } = data, currency = data.settings.currency;
  const raw = data.demo ? { ...demoIdeas(data.demo, shift(endDate, 1)), warnings: [] as string[] } : await stored(endDate, currency);
  const firstDay = raw.payments[0]?.date && raw.payments[0].date < shift(endDate, -179) ? raw.payments[0].date : shift(endDate, -179);
  const convert = makeConverter(data.demo ? [] : await ratesBetween(pool, firstDay, endDate));

  const missing = new Set<string>();
  const inCurrency = <R extends { date: string }>(rows: R[], from: (r: R) => string, field: keyof R) => rows.flatMap(r => {
    const value = convert(Number(r[field]), from(r), currency, r.date);
    if (value == null) { missing.add(from(r)); return []; }
    return [{ ...r, [field]: value }];
  });
  const accountCurrency = new Map(raw.campaignRows.map(r => [`${r.provider}|${r.accountId}`, r.currency]));
  const campaigns = inCurrency(raw.campaignRows, r => r.currency, "spend");
  const ads = inCurrency(raw.adRows, r => accountCurrency.get(`${r.provider}|${r.accountId}`) ?? currency, "spend");
  const payments = inCurrency(raw.payments, r => r.currency, "amount");
  const warnings = [...raw.warnings];
  if (missing.size) warnings.push(`Left out for want of an exchange rate: ${[...missing].join(", ")}. Set one under Connections.`);

  const recent = new Map<string, BrokenLink>();
  for (const a of ads) {
    if (a.date <= shift(endDate, -30) || a.status === "linked") continue;
    const k = `${a.provider}|${a.accountId}|${a.adId}`;
    const b = recent.get(k) ?? { provider: a.provider, name: a.name, campaignName: a.campaignName, ideaId: a.ideaId, status: a.status, spend: 0 };
    b.spend += a.spend;
    recent.set(k, b);
  }
  return {
    state: "ready", demo: data.demo, currency, inputs, endDate, names: raw.names, warnings, hasPayments: raw.payments.length > 0, hasAds: raw.adRows.length > 0,
    table: ideaPayback({ spend: spendByIdea(campaigns, ads, ideaIn), payments, names: raw.names, endDate, inputs }),
    checks: reconcile({ campaignRows: raw.campaignRows, adRows: raw.adRows, payments: raw.payments, storeRows: raw.storeRows, typed: raw.typed, endDate }),
    broken: [...recent.values()].sort((a, b) => b.spend - a.spend),
  };
}
