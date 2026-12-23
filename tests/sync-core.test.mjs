import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listCurrencies, listTimeZones, validateSettings } from "../lib/settings-core.mjs";
import { runSync, syncWindow, todayIn, toMetricRows } from "../lib/sync-core.mjs";

describe("instance settings", () => {
  it("offers every ISO 4217 currency and IANA time zone the runtime knows", () => {
    assert.ok(listCurrencies().length >= 150);
    assert.ok(listCurrencies().some(c => c.code === "AUD" && /Australian/.test(c.label)));
    assert.ok(listTimeZones().length >= 300);
    assert.ok(listTimeZones().some(z => z.id === "Australia/Melbourne"));
  });
  it("accepts a valid pair and rejects unknown values", () => {
    assert.equal(validateSettings({ currency: "GBP", timeZone: "UTC" }).timeZone, "UTC");
    assert.deepEqual(validateSettings({ currency: "krw", timeZone: "Asia/Seoul" }), { currency: "KRW", timeZone: "Asia/Seoul" });
    assert.throws(() => validateSettings({ currency: "XYZ", timeZone: "Asia/Seoul" }), /currency/);
    assert.throws(() => validateSettings({ currency: "USD", timeZone: "Mars/Base" }), /time zone/);
  });
});

describe("sync window", () => {
  it("returns today's date in the instance time zone", () => {
    const now = new Date("2026-12-14T15:30:00Z");
    assert.equal(todayIn("Australia/Melbourne", now), "2026-12-15");
    assert.equal(todayIn("America/Los_Angeles", now), "2026-12-14");
  });
  it("pulls 180 days on the first run, enough for the budget planner", () => {
    assert.deepEqual(syncWindow({ today: "2026-12-14" }), { startDate: "2026-06-18", endDate: "2026-12-14" });
  });
  it("re-pulls the last 7 days before the last successful sync", () => {
    assert.deepEqual(syncWindow({ today: "2026-12-14", lastSuccessDate: "2026-12-13" }), { startDate: "2026-11-13", endDate: "2026-12-14" });
  });
  it("never asks for more than 180 days after a long gap", () => {
    assert.deepEqual(syncWindow({ today: "2026-12-14", lastSuccessDate: "2025-01-01" }), { startDate: "2026-06-18", endDate: "2026-12-14" });
  });
});

describe("metric rows", () => {
  it("adds platform, account and a stable campaign key", () => {
    const rows = toMetricRows([{ date: "2026-12-01", campaign: "Brand", campaignId: "11", platform: "Google Ads", spend: 1.5, impressions: 10, clicks: 2, conversions: 1, revenue: 9 }], { provider: "google", accountId: "123" });
    assert.deepEqual(rows, [{ date: "2026-12-01", provider: "google", accountId: "123", campaignId: "11", campaignName: "Brand", spend: 1.5, impressions: 10, clicks: 2, conversions: 1, revenue: 9 }]);
  });
  it("falls back to the campaign name when the platform gives no id, and merges duplicate keys", () => {
    const rows = toMetricRows([
      { date: "2026-12-01", campaign: "A", platform: "Meta Ads", spend: 1, impressions: 1, clicks: 0, conversions: 0, revenue: 0 },
      { date: "2026-12-01", campaign: "A", platform: "Meta Ads", spend: 2, impressions: 3, clicks: 1, conversions: 1, revenue: 5 },
    ], { provider: "meta", accountId: "9" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].campaignId, "name:A");
    assert.equal(rows[0].spend, 3);
    assert.equal(rows[0].revenue, 5);
  });
});

describe("runSync", () => {
  const accounts = [
    { userId: "u1", provider: "google", accountId: "111" },
    { userId: "u1", provider: "meta", accountId: "222" },
  ];
  function fakeStore(last = {}) {
    const saved = []; const runs = [];
    return {
      saved, runs,
      lastSuccessDate: async a => last[a.accountId] ?? null,
      saveMetrics: async (rows) => { saved.push(...rows); },
      recordRun: async run => { runs.push(run); },
    };
  }
  it("syncs each account and records a run per account", async () => {
    const store = fakeStore({ "111": "2026-12-13" });
    const asked = [];
    const result = await runSync({
      accounts, store, today: "2026-12-14",
      fetchRows: async (account, range) => { asked.push([account.accountId, range.startDate]); return [{ date: "2026-12-14", campaign: "C", campaignId: "1", platform: "x", spend: 1, impressions: 1, clicks: 1, conversions: 0, revenue: 0 }]; },
    });
    assert.deepEqual(asked, [["111", "2026-11-13"], ["222", "2026-06-18"]]);
    assert.equal(store.saved.length, 2);
    assert.deepEqual(result.map(r => r.status), ["ok", "ok"]);
    assert.deepEqual(store.runs.map(r => [r.accountId, r.status, r.rows]), [["111", "ok", 1], ["222", "ok", 1]]);
  });
  it("keeps going when one account fails and records the error without secrets", async () => {
    const store = fakeStore();
    const result = await runSync({
      accounts, store, today: "2026-12-14",
      fetchRows: async (account) => { if (account.provider === "google") throw new Error("token expired: Bearer abc123"); return []; },
    });
    assert.deepEqual(result.map(r => r.status), ["error", "ok"]);
    assert.match(store.runs[0].error, /token expired/);
    assert.doesNotMatch(store.runs[0].error, /abc123/);
  });
});

describe("runSourceSync", () => {
  it("syncs GA4 and Shopify sources with the same window rules and isolates failures", async () => {
    const { runSourceSync } = await import("../lib/sync-core.mjs");
    const saved = []; const runs = [];
    const result = await runSourceSync({
      sources: [{ userId: "u1", kind: "shopify", sourceId: "s.myshopify.com" }, { userId: "u1", kind: "ga4", sourceId: "123" }],
      today: "2026-12-14",
      fetchDays: async (source, range) => { if (source.kind === "ga4") throw new Error("Bearer zzz bad"); assert.equal(range.startDate, "2026-11-13"); return [{ date: "2026-12-14", orders: 1, revenue: 9, sessions: 0, currency: "AUD" }]; },
      store: {
        lastSuccessDate: async s => (s.kind === "shopify" ? "2026-12-13" : null),
        saveDays: async (source, days) => { saved.push([source.kind, days.length]); },
        recordRun: async run => { runs.push(run); },
      },
    });
    assert.deepEqual(saved, [["shopify", 1]]);
    assert.deepEqual(result.map(r => [r.provider, r.status]), [["shopify", "ok"], ["ga4", "error"]]);
    assert.doesNotMatch(runs[1].error, /zzz/);
  });
});
