import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aggregateShopifyOrders, blend, makeConverter, normalizeGa4Report, parseFrankfurter } from "../lib/store-core.mjs";

describe("GA4 report", () => {
  it("turns a Data API runReport response into daily rows", () => {
    const rows = normalizeGa4Report({
      dimensionHeaders: [{ name: "date" }],
      metricHeaders: [{ name: "sessions" }, { name: "ecommercePurchases" }, { name: "purchaseRevenue" }],
      rows: [{ dimensionValues: [{ value: "20261201" }], metricValues: [{ value: "120" }, { value: "4" }, { value: "310.5" }] }],
    });
    assert.deepEqual(rows, [{ date: "2026-12-01", sessions: 120, orders: 4, revenue: 310.5 }]);
  });
  it("reads metrics by header name, not position", () => {
    const rows = normalizeGa4Report({
      dimensionHeaders: [{ name: "date" }],
      metricHeaders: [{ name: "purchaseRevenue" }, { name: "sessions" }, { name: "ecommercePurchases" }],
      rows: [{ dimensionValues: [{ value: "20261202" }], metricValues: [{ value: "50" }, { value: "9" }, { value: "1" }] }],
    });
    assert.deepEqual(rows[0], { date: "2026-12-02", sessions: 9, orders: 1, revenue: 50 });
  });
  it("handles an empty report", () => assert.deepEqual(normalizeGa4Report({}), []));
});

describe("Shopify orders", () => {
  const order = (createdAt, amount, extra = {}) => ({ createdAt, test: false, cancelledAt: null, currentTotalPriceSet: { shopMoney: { amount: String(amount), currencyCode: "AUD" } }, ...extra });
  it("groups by local day in the instance time zone, after refunds, skipping test and cancelled orders", () => {
    const days = aggregateShopifyOrders([
      order("2026-12-01T13:30:00Z", 100), // 00:30 on 2 Dec in Melbourne
      order("2026-12-01T12:00:00Z", 50), // 23:00 on 1 Dec
      order("2026-12-01T12:10:00Z", 70, { test: true }),
      order("2026-12-01T12:20:00Z", 80, { cancelledAt: "2026-12-01T14:00:00Z" }),
    ], "Australia/Melbourne");
    assert.deepEqual(days, [
      { date: "2026-12-01", orders: 1, revenue: 50, currency: "AUD" },
      { date: "2026-12-02", orders: 1, revenue: 100, currency: "AUD" },
    ]);
  });
});

describe("exchange rates", () => {
  const ecb = parseFrankfurter({ base: "EUR", rates: { "2026-12-01": { AUD: 1.6, USD: 1.05, KRW: 1500 }, "2026-12-03": { AUD: 1.62, USD: 1.06, KRW: 1510 } } });
  it("parses ECB rates into rows", () => {
    assert.equal(ecb.length, 6);
    assert.deepEqual(ecb[0], { date: "2026-12-01", base: "EUR", quote: "AUD", rate: 1.6, source: "ecb" });
  });
  it("converts across two quotes, uses the last earlier rate for weekends, and returns null when unknown", () => {
    const convert = makeConverter(ecb);
    assert.equal(convert(105, "USD", "AUD", "2026-12-01"), 160);
    assert.equal(convert(105, "USD", "AUD", "2026-12-02"), 160); // no rate on the 2nd: use the 1st
    assert.equal(convert(10, "AUD", "AUD", "2026-12-02"), 10);
    assert.equal(convert(1, "USD", "AUD", "2026-11-01"), null); // nothing within 7 days before
    assert.equal(convert(1, "USD", "JPY", "2026-12-01"), null);
  });
  it("lets a manual rate win over the ECB rate", () => {
    const convert = makeConverter([...ecb, { date: "2026-12-01", base: "USD", quote: "AUD", rate: 2, source: "manual" }]);
    assert.equal(convert(10, "USD", "AUD", "2026-12-01"), 20);
    assert.equal(convert(20, "AUD", "USD", "2026-12-01"), 10);
  });
});

describe("blend", () => {
  it("reports MER and how much more revenue the platforms claim than the store recorded", () => {
    assert.deepEqual(blend({ spend: 1000, revenue: 4500 }, { revenue: 3000, orders: 60 }), { storeRevenue: 3000, orders: 60, mer: 3, claimRatio: 1.5, costPerOrder: 1000 / 60 });
    assert.deepEqual(blend({ spend: 0, revenue: 0 }, { revenue: 0, orders: 0 }), { storeRevenue: 0, orders: 0, mer: null, claimRatio: null, costPerOrder: null });
  });
});

describe("manual rates", () => {
  it("stay in force from their date until a newer manual rate", () => {
    const convert = makeConverter([
      { date: "2026-06-01", base: "VND", quote: "AUD", rate: 0.00006, source: "manual" },
      { date: "2026-12-01", base: "VND", quote: "AUD", rate: 0.00007, source: "manual" },
    ]);
    assert.equal(convert(1_000_000, "VND", "AUD", "2026-11-30"), 60);
    assert.equal(convert(1_000_000, "VND", "AUD", "2026-12-14"), 70);
    assert.equal(convert(1_000_000, "VND", "AUD", "2026-05-31"), null);
  });
});

describe("combining sources", () => {
  it("prefers Shopify for orders and revenue, takes sessions from GA4, and converts currencies", async () => {
    const { combineStoreDays, convertMetricRows } = await import("../lib/store-core.mjs");
    const convert = makeConverter([{ date: "2026-12-01", base: "USD", quote: "AUD", rate: 1.5, source: "manual" }]);
    const days = combineStoreDays([
      { date: "2026-12-01", kind: "ga4", sourceId: "1", orders: 9, revenue: 900, sessions: 300, currency: "USD" },
      { date: "2026-12-01", kind: "shopify", sourceId: "s", orders: 10, revenue: 1000, sessions: 0, currency: "AUD" },
      { date: "2026-12-02", kind: "ga4", sourceId: "1", orders: 2, revenue: 100, sessions: 200, currency: "USD" },
    ], "AUD", convert);
    assert.deepEqual(days.days, [
      { date: "2026-12-01", orders: 10, revenue: 1000, sessions: 300, source: "shopify" },
      { date: "2026-12-02", orders: 2, revenue: 150, sessions: 200, source: "ga4" },
    ]);
    assert.equal(days.missingRates, 0);

    const converted = convertMetricRows(
      [{ date: "2026-12-01", provider: "google", accountId: "a", campaignId: "1", campaignName: "x", spend: 10, revenue: 40, conversions: 1, clicks: 1, impressions: 1 },
       { date: "2026-12-01", provider: "meta", accountId: "b", campaignId: "2", campaignName: "y", spend: 10, revenue: 40, conversions: 1, clicks: 1, impressions: 1 }],
      { "google:a": "USD", "meta:b": "JPY" }, "AUD", convert);
    assert.deepEqual(converted.rows.map(r => [r.spend, r.revenue]), [[15, 60]]);
    assert.deepEqual(converted.missing, [{ provider: "meta", accountId: "b", currency: "JPY" }]);
  });
});
