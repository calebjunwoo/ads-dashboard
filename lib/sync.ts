import { timingSafeEqual } from "node:crypto";
import { fetchAdDetail, fetchReport } from "@/lib/ad-platforms";
import { pool } from "@/lib/db";
import type { Economics } from "@/lib/economics-core.mjs";
import { pullPayments, saveAdDetail } from "@/lib/ideas-store.mjs";
import { lastSuccessDate, recordRun, saveMetrics, saveRates, saveSnapshots, saveStoreDays } from "@/lib/metrics-store.mjs";
import { fetchEcbRates, fetchGa4Days, fetchShopifyDays } from "@/lib/store-sources";
import { redact, runSourceSync, runSync, syncWindow, todayIn, type Source, type SyncAccount } from "@/lib/sync-core.mjs";
import { paymentLedger } from "@/lib/tracking";

export async function instanceSettings() {
  const { rows } = await pool.query<Record<string, string | null> & { currency: string; time_zone: string }>("SELECT * FROM instance_settings WHERE id");
  const r = rows[0];
  const number = (v: string | null) => (v == null ? null : Number(v));
  const economics: Economics | null = r?.business_model && r.gross_margin ? {
    model: r.business_model as Economics["model"], grossMargin: Number(r.gross_margin), monthlyRevenue: number(r.monthly_revenue), monthlyChurn: number(r.monthly_churn),
    horizonMonths: number(r.horizon_months), paybackMonths: number(r.payback_months), qualifyDays: number(r.qualify_days), customerDays: number(r.customer_days),
  } : null;
  return r ? { economics, currency: r.currency, timeZone: r.time_zone, monthlyBudget: r.monthly_budget == null ? null : Number(r.monthly_budget), minSpend: r.min_spend == null ? null : Number(r.min_spend) } : null;
}

export async function enabledAccounts(): Promise<SyncAccount[]> {
  const { rows } = await pool.query<{ user_id: string; provider: "google" | "meta"; account_id: string; manager_id: string | null }>(
    "SELECT user_id, provider, account_id, manager_id FROM ad_accounts WHERE enabled ORDER BY provider, account_id",
  );
  return rows.map(r => ({ userId: r.user_id, provider: r.provider, accountId: r.account_id, managerId: r.manager_id }));
}

export async function enabledSources(): Promise<Source[]> {
  const { rows } = await pool.query<{ user_id: string; kind: "ga4" | "shopify"; source_id: string }>(
    "SELECT user_id, kind, source_id FROM data_sources WHERE enabled ORDER BY kind, source_id",
  );
  return rows.map(r => ({ userId: r.user_id, kind: r.kind, sourceId: r.source_id }));
}

/** Pull every enabled ad account, GA4 property and store into Postgres, then the exchange rates they need. Safe to run repeatedly. */
export async function syncAll(now = new Date()) {
  const settings = await instanceSettings();
  if (!settings) throw new Error("Choose the currency and time zone in Settings before the first sync.");
  const today = todayIn(settings.timeZone, now);
  const ads = await runSync({
    accounts: await enabledAccounts(),
    today,
    fetchRows: async (account, range) => {
      const rows = await fetchReport(account.userId, account.provider, { accountId: account.accountId, managerId: account.managerId ?? undefined, ...range });
      const currency = rows.find(r => r.currency)?.currency;
      if (currency) await pool.query("UPDATE ad_accounts SET currency = $1 WHERE provider = $2 AND account_id = $3", [currency, account.provider, account.accountId]);
      return rows;
    },
    store: {
      lastSuccessDate: account => lastSuccessDate(pool, account),
      saveMetrics: rows => saveMetrics(pool, rows),
      saveSnapshots: (rows, account, observedOn) => saveSnapshots(pool, rows, account, observedOn),
      recordRun: run => recordRun(pool, run),
    },
  });
  const sources = await runSourceSync({
    sources: await enabledSources(),
    today,
    fetchDays: (source, range) => (source.kind === "ga4" ? fetchGa4Days(source.userId, source.sourceId, range) : fetchShopifyDays(source.userId, range, settings.timeZone)),
    store: {
      lastSuccessDate: source => lastSuccessDate(pool, { userId: source.userId, provider: source.kind as never, accountId: source.sourceId }),
      saveDays: (source, days) => saveStoreDays(pool, source.kind, source.sourceId, days),
      recordRun: run => recordRun(pool, run as never),
    },
  });
  const ideas = await syncIdeas(today, settings.timeZone);
  return { runs: [...ads, ...sources, ...ideas], fx: await syncRates(settings.currency, today) };
}

/**
 * What the Ideas page needs on top: spend by single ad, and payments from the tracking server. Runs after the
 * campaign totals and keeps its own record, so a failure here never costs the overview its data.
 */
async function syncIdeas(today: string, timeZone: string) {
  const runs: unknown[] = [];
  const attempt = async (run: { userId: string; provider: string; accountId: string }, work: (range: { startDate: string; endDate: string }) => Promise<number>) => {
    const range = syncWindow({ today, lastSuccessDate: await lastSuccessDate(pool, run as never) });
    let done;
    try { done = { ...run, ...range, status: "ok" as const, rows: await work(range), error: null }; }
    catch (error) { done = { ...run, ...range, status: "error" as const, rows: 0, error: redact(error instanceof Error ? error.message : error) }; }
    await recordRun(pool, done as never);
    runs.push(done);
  };
  for (const a of await enabledAccounts()) {
    await attempt({ userId: a.userId, provider: `${a.provider}:ads`, accountId: a.accountId }, async range => {
      const rows = await fetchAdDetail(a.userId, a.provider, { accountId: a.accountId, managerId: a.managerId ?? undefined, ...range });
      await saveAdDetail(pool, a, range, rows);
      return rows.length;
    });
  }
  const ledger = paymentLedger();
  if (ledger) await attempt({ userId: "system", provider: "tracking", accountId: "payments" }, () => pullPayments(pool, ledger, ms => todayIn(timeZone, new Date(ms))));
  return runs;
}

/** Fetch ECB rates when any account or store reports in a currency other than the instance's. */
async function syncRates(currency: string, today: string) {
  const { rows } = await pool.query<{ c: string }>(
    `SELECT DISTINCT c FROM (SELECT currency AS c FROM ad_accounts UNION SELECT currency FROM store_daily) x WHERE c IS NOT NULL AND c <> $1`,
    [currency],
  );
  if (!rows.length) return { status: "not needed" };
  const range = syncWindow({ today, lastSuccessDate: null, initialDays: 190, maxDays: 190 });
  try {
    const rates = await fetchEcbRates(range.startDate, range.endDate);
    await saveRates(pool, rates);
    return { status: "ok", currencies: rows.map(r => r.c), rates: rates.length };
  } catch (error) {
    return { status: "error", error: redact(error instanceof Error ? error.message : error) };
  }
}

/** Scheduled callers send `Authorization: Bearer <CRON_SECRET>` (Vercel Cron does this). */
export function isCronRequest(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !header) return false;
  const given = Buffer.from(header.replace(/^Bearer /, ""));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}
