const DAY = 86_400_000;
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Today's calendar date in the instance time zone. */
export function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Dates to pull: 180 days on the first run (the budget planner needs at least 56), otherwise from
 * 30 days before the last successful sync, never more than 180. Conversions are added to earlier days for
 * as long as the conversion window, 30 days by default on Google Ads; a shorter re-pull would lose the late ones.
 */
export function syncWindow({ today, lastSuccessDate = null, initialDays = 180, lookbackDays = 30, maxDays = 180 }) {
  const earliest = shift(today, -(maxDays - 1));
  let start = lastSuccessDate ? shift(lastSuccessDate, -lookbackDays) : shift(today, -(initialDays - 1));
  if (start < earliest) start = earliest;
  if (start > today) start = today;
  return { startDate: start, endDate: today };
}

/** Normalized platform rows to database rows, merged per (date, campaign). */
export function toMetricRows(rows, { provider, accountId }) {
  const merged = new Map();
  for (const row of rows) {
    const campaignId = row.campaignId ? String(row.campaignId) : `name:${row.campaign}`;
    const key = `${row.date}|${campaignId}`;
    const existing = merged.get(key);
    if (existing) {
      for (const field of ["spend", "impressions", "clicks", "conversions", "revenue"]) existing[field] += row[field];
      continue;
    }
    merged.set(key, {
      date: row.date, provider, accountId: String(accountId), campaignId, campaignName: row.campaign,
      spend: row.spend, impressions: row.impressions, clicks: row.clicks, conversions: row.conversions, revenue: row.revenue,
    });
  }
  return [...merged.values()];
}

/** Remove anything that looks like a credential before an error is stored or shown. */
export function redact(message) {
  return String(message)
    .replace(/Bearer\s+[\w.\-~+/]+=*/gi, "Bearer [redacted]")
    .replace(/(access_token|refresh_token|appsecret_proof|client_secret)=[^&\s]+/gi, "$1=[redacted]")
    .slice(0, 500);
}

/**
 * Sync each account in turn. One account failing does not stop the others.
 * `store` supplies lastSuccessDate(account), saveMetrics(rows) and recordRun(run).
 */
export async function runSync({ accounts, fetchRows, store, today }) {
  const results = [];
  for (const account of accounts) {
    const range = syncWindow({ today, lastSuccessDate: await store.lastSuccessDate(account) });
    const base = { userId: account.userId, provider: account.provider, accountId: account.accountId, ...range };
    try {
      const rows = toMetricRows(await fetchRows(account, range), account);
      await store.saveMetrics(rows);
      await store.saveSnapshots?.(rows, account, today);
      const run = { ...base, status: "ok", rows: rows.length, error: null };
      await store.recordRun(run);
      results.push(run);
    } catch (error) {
      const run = { ...base, status: "error", rows: 0, error: redact(error instanceof Error ? error.message : error) };
      await store.recordRun(run);
      results.push(run);
    }
  }
  return results;
}

/** Same rules as runSync, for GA4 properties and Shopify stores. */
export async function runSourceSync({ sources, fetchDays, store, today }) {
  const results = [];
  for (const source of sources) {
    const range = syncWindow({ today, lastSuccessDate: await store.lastSuccessDate(source) });
    const base = { userId: source.userId, provider: source.kind, accountId: source.sourceId, ...range };
    try {
      const days = await fetchDays(source, range);
      await store.saveDays(source, days);
      const run = { ...base, status: "ok", rows: days.length, error: null };
      await store.recordRun(run);
      results.push(run);
    } catch (error) {
      const run = { ...base, status: "error", rows: 0, error: redact(error instanceof Error ? error.message : error) };
      await store.recordRun(run);
      results.push(run);
    }
  }
  return results;
}
