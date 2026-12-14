import { timingSafeEqual } from "node:crypto";
import { fetchReport } from "@/lib/ad-platforms";
import { pool } from "@/lib/db";
import { lastSuccessDate, recordRun, saveMetrics } from "@/lib/metrics-store.mjs";
import { runSync, todayIn, type SyncAccount } from "@/lib/sync-core.mjs";

export async function instanceSettings() {
  const { rows } = await pool.query<{ currency: string; time_zone: string }>("SELECT currency, time_zone FROM instance_settings WHERE id");
  return rows[0] ? { currency: rows[0].currency, timeZone: rows[0].time_zone } : null;
}

export async function enabledAccounts(): Promise<SyncAccount[]> {
  const { rows } = await pool.query<{ user_id: string; provider: "google" | "meta"; account_id: string; manager_id: string | null }>(
    "SELECT user_id, provider, account_id, manager_id FROM ad_accounts WHERE enabled ORDER BY provider, account_id",
  );
  return rows.map(r => ({ userId: r.user_id, provider: r.provider, accountId: r.account_id, managerId: r.manager_id }));
}

/** Pull every enabled account into Postgres. Safe to run repeatedly. */
export async function syncAll(now = new Date()) {
  const settings = await instanceSettings();
  if (!settings) throw new Error("Choose the currency and time zone in Settings before the first sync.");
  return runSync({
    accounts: await enabledAccounts(),
    today: todayIn(settings.timeZone, now),
    fetchRows: (account, range) => fetchReport(account.userId, account.provider, { accountId: account.accountId, managerId: account.managerId ?? undefined, ...range }),
    store: {
      lastSuccessDate: account => lastSuccessDate(pool, account),
      saveMetrics: rows => saveMetrics(pool, rows),
      recordRun: run => recordRun(pool, run),
    },
  });
}

/** Scheduled callers send `Authorization: Bearer <CRON_SECRET>` (Vercel Cron does this). */
export function isCronRequest(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !header) return false;
  const given = Buffer.from(header.replace(/^Bearer /, ""));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}
