import { timingSafeEqual } from "node:crypto";
import { fetchReport } from "@/lib/ad-platforms";
import { pool } from "@/lib/db";
import { lastSuccessDate, recordRun, saveMetrics, saveRates, saveStoreDays } from "@/lib/metrics-store.mjs";
import { fetchEcbRates, fetchGa4Days, fetchShopifyDays } from "@/lib/store-sources";
import { redact, runSourceSync, runSync, syncWindow, todayIn, type Source, type SyncAccount } from "@/lib/sync-core.mjs";

export async function instanceSettings() {
  const { rows } = await pool.query<{ currency: string; time_zone: string; monthly_budget: string | null; min_spend: string | null }>(
    "SELECT currency, time_zone, monthly_budget, min_spend FROM instance_settings WHERE id",
  );
  const r = rows[0];
  return r ? { currency: r.currency, timeZone: r.time_zone, monthlyBudget: r.monthly_budget == null ? null : Number(r.monthly_budget), minSpend: r.min_spend == null ? null : Number(r.min_spend) } : null;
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
  return { runs: [...ads, ...sources], fx: await syncRates(settings.currency, today) };
}

/** Fetch ECB rates when any account or store reports in a currency other than the instance's. */
async function syncRates(currency: string, today: string) {
  const { rows } = await pool.query<{ c: string }>(
    `SELECT DISTINCT c FROM (SELECT currency AS c FROM ad_accounts UNION SELECT currency FROM store_daily) x WHERE c IS NOT NULL AND c <> $1`,
    [currency],
  );
  if (!rows.length) return { status: "not needed" };
  const range = syncWindow({ today, lastSuccessDate: null, initialDays: 120, maxDays: 120 });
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
