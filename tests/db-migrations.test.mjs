import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { setupDatabase } from "../lib/db-setup.mjs";
import { addUser } from "./db-helpers.mjs";
import { lastSuccessDate, recordRun, saveMetrics } from "../lib/metrics-store.mjs";

const url = process.env.TEST_DATABASE_URL;

describe("database", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  });
  after(async () => { await pool?.end(); });

  it("sets up an empty database (sign-in tables, then migrations) and is safe to run again", async () => {
    const first = await setupDatabase(pool);
    assert.deepEqual(first.authTables.sort(), ["account", "rateLimit", "session", "user", "verification"]);
    assert.ok(first.applied.length >= 7);
    const second = await setupDatabase(pool);
    assert.deepEqual(second, { authTables: [], applied: [] });
    await addUser(pool, "u1");
    const { rows } = await pool.query("SELECT to_regclass('daily_campaign_metrics') AS t, to_regclass('instance_settings') AS s");
    assert.ok(rows[0].t && rows[0].s);
  });

  it("upserts metrics so a re-pulled day replaces, not adds", async () => {
    const row = { date: "2026-12-01", provider: "google", accountId: "111", campaignId: "1", campaignName: "Brand", spend: 10, impressions: 100, clicks: 5, conversions: 1, revenue: 30 };
    await saveMetrics(pool, [row]);
    await saveMetrics(pool, [{ ...row, spend: 12, conversions: 2 }]);
    const { rows } = await pool.query("SELECT spend, conversions FROM daily_campaign_metrics");
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].spend), 12);
    assert.equal(Number(rows[0].conversions), 2);
  });

  it("remembers the last successful sync per account", async () => {
    const account = { userId: "u1", provider: "google", accountId: "111" };
    assert.equal(await lastSuccessDate(pool, account), null);
    await recordRun(pool, { ...account, status: "ok", startDate: "2026-11-15", endDate: "2026-12-14", rows: 3, error: null });
    await recordRun(pool, { ...account, status: "error", startDate: "2026-12-06", endDate: "2026-12-15", rows: 0, error: "x" });
    assert.equal(await lastSuccessDate(pool, account), "2026-12-14");
  });
});

describe("store and exchange-rate tables", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  before(async () => { pool = new pg.Pool({ connectionString: url, max: 2 }); await setupDatabase(pool); });
  after(async () => { await pool?.end(); });

  it("upserts store days and reads rates back in the shape the converter expects", async () => {
    const { saveStoreDays, saveRates, ratesBetween } = await import("../lib/metrics-store.mjs");
    await saveStoreDays(pool, "shopify", "shop1", [{ date: "2026-12-01", orders: 2, revenue: 100, sessions: 0, currency: "AUD" }]);
    await saveStoreDays(pool, "shopify", "shop1", [{ date: "2026-12-01", orders: 3, revenue: 140, sessions: 0, currency: "AUD" }]);
    const { rows } = await pool.query("SELECT orders, revenue FROM store_daily");
    assert.deepEqual(rows.map(r => [Number(r.orders), Number(r.revenue)]), [[3, 140]]);
    await saveRates(pool, [{ date: "2026-12-01", base: "EUR", quote: "AUD", rate: 1.6, source: "ecb" }, { date: "2026-12-01", base: "USD", quote: "AUD", rate: 1.5, source: "manual" }]);
    const rates = await ratesBetween(pool, "2026-11-20", "2026-12-02");
    assert.deepEqual(rates.map(r => [r.date, r.base, r.quote, r.rate, r.source]), [["2026-12-01", "EUR", "AUD", 1.6, "ecb"], ["2026-12-01", "USD", "AUD", 1.5, "manual"]]);
  });

  it("accepts ga4 and shopify connections", async () => {
    await pool.query(`INSERT INTO ad_connections (user_id, provider, token_ciphertext) VALUES ('u1', 'shopify', 'x')`);
    await assert.rejects(pool.query(`INSERT INTO ad_connections (user_id, provider, token_ciphertext) VALUES ('u1', 'tiktok', 'x')`));
  });
});

describe("conversion history and customer outcomes", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  before(async () => { pool = new pg.Pool({ connectionString: url, max: 2 }); await setupDatabase(pool); await addUser(pool, "u1"); });
  after(async () => { await pool?.end(); });
  const account = { userId: "u1", provider: "google", accountId: "snap" };
  const row = (date, campaignId, conversions) => ({ date, provider: "google", accountId: "snap", campaignId, campaignName: campaignId, spend: 1, impressions: 1, clicks: 1, conversions, revenue: conversions * 10 });

  it("keeps what each sync saw, per account and day, once per sync day", async () => {
    const { saveSnapshots, snapshotsUntil } = await import("../lib/metrics-store.mjs");
    await pool.query(`INSERT INTO ad_accounts (user_id, provider, account_id, name) VALUES ('u1', 'google', 'snap', 'Snap') ON CONFLICT DO NOTHING`);
    await saveSnapshots(pool, [row("2026-12-01", "1", 2), row("2026-12-01", "2", 3), row("2026-12-02", "1", 1), row("2026-10-01", "1", 9)], account, "2026-12-02");
    await saveSnapshots(pool, [row("2026-12-01", "1", 7)], account, "2026-12-03");
    await saveSnapshots(pool, [row("2026-12-01", "1", 8)], account, "2026-12-03");
    const seen = (await snapshotsUntil(pool, "2026-12-03")).map(s => [s.date, s.observedOn, s.conversions, s.revenue]).sort();
    assert.deepEqual(seen, [["2026-12-01", "2026-12-02", 5, 50], ["2026-12-01", "2026-12-03", 8, 80]]); // the running day and days over 30 back are left out
  });

  it("replaces a date and campaign that is uploaded again", async () => {
    const { outcomesBetween, saveOutcomes } = await import("../lib/metrics-store.mjs");
    const o = { date: "2026-12-01", campaign: "Brand", conversions: 5, qualified: 2, customers: 0 };
    await saveOutcomes(pool, [o, { ...o, campaign: "Other" }], "u1");
    await saveOutcomes(pool, [{ ...o, customers: 1 }], "u1");
    assert.deepEqual((await outcomesBetween(pool, "2026-11-01", "2026-12-31")).map(r => [r.campaign, r.customers]), [["Brand", 1], ["Other", 0]]);
  });
});
