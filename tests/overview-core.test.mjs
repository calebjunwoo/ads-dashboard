import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { campaignTable, channelMix, compare, dailySeries, demoRows, previousPeriod, roasBridge, summarize } from "../lib/overview-core.mjs";

const row = (date, provider, campaignId, spend, revenue, conversions = 1, clicks = 10, impressions = 100) =>
  ({ date, provider, accountId: "a", campaignId, campaignName: `C${campaignId}`, spend, revenue, conversions, clicks, impressions });

describe("periods", () => {
  it("compares against the same number of days just before", () => {
    assert.deepEqual(previousPeriod("2026-12-08", "2026-12-14"), { startDate: "2026-12-01", endDate: "2026-12-07" });
    assert.deepEqual(previousPeriod("2026-03-01", "2026-03-01"), { startDate: "2026-02-28", endDate: "2026-02-28" });
  });
});

describe("summarize and compare", () => {
  it("derives ROAS, CPA, CTR, CPC and conversion rate, with null where undefined", () => {
    const s = summarize([row("2026-12-01", "google", "1", 100, 400, 4, 50, 1000)]);
    assert.deepEqual(s, { spend: 100, revenue: 400, conversions: 4, clicks: 50, impressions: 1000, roas: 4, cpa: 25, ctr: 0.05, cpc: 2, cvr: 0.08 });
    assert.equal(summarize([]).roas, null);
  });
  it("reports relative change and null when the previous value is zero", () => {
    const d = compare({ spend: 120, roas: 3, cpa: null }, { spend: 100, roas: 4, cpa: 10 });
    assert.equal(d.spend, 0.2);
    assert.equal(d.roas, -0.25);
    assert.equal(d.cpa, null);
    assert.equal(compare({ spend: 5 }, { spend: 0 }).spend, null);
  });
});

describe("daily series", () => {
  it("fills missing days with zeros and splits by provider", () => {
    const s = dailySeries([row("2026-12-01", "google", "1", 10, 20), row("2026-12-03", "meta", "2", 5, 0)], "2026-12-01", "2026-12-03");
    assert.deepEqual(s.map(d => d.date), ["2026-12-01", "2026-12-02", "2026-12-03"]);
    assert.deepEqual(s.map(d => [d.google.spend, d.meta.spend, d.total.spend]), [[10, 0, 10], [0, 0, 0], [0, 5, 5]]);
  });
});

describe("campaign table", () => {
  it("groups by campaign, carries change against the previous period and a daily spend line", () => {
    const current = [row("2026-12-08", "google", "1", 30, 90), row("2026-12-09", "google", "1", 10, 30), row("2026-12-08", "meta", "2", 50, 50)];
    const previous = [row("2026-12-01", "google", "1", 20, 80)];
    const t = campaignTable(current, previous, "2026-12-08", "2026-12-09");
    assert.deepEqual(t.map(r => r.campaignId), ["2", "1"]); // by spend, highest first
    const g = t.find(r => r.campaignId === "1");
    assert.equal(g.spend, 40);
    assert.equal(g.roas, 3);
    assert.equal(g.change.spend, 1);
    assert.equal(g.change.roas, -0.25);
    assert.deepEqual(g.spendByDay, [30, 10]);
    assert.equal(t.find(r => r.campaignId === "2").change.spend, null);
  });
});

describe("demo data", () => {
  it("is deterministic, labelled, and covers both platforms for the requested days", () => {
    const a = demoRows("2026-12-14", 90);
    const b = demoRows("2026-12-14", 90);
    assert.deepEqual(a, b);
    assert.ok(a.every(r => r.accountId.startsWith("demo-")));
    assert.deepEqual([...new Set(a.map(r => r.provider))].sort(), ["google", "meta"]);
    const dates = [...new Set(a.map(r => r.date))].sort();
    assert.equal(dates.length, 90);
    assert.equal(dates.at(-1), "2026-12-14");
    assert.ok(a.every(r => r.spend >= 0 && r.revenue >= 0 && r.clicks <= r.impressions));
  });
});

describe("zero against zero", () => {
  it("is no change, not a new value", () => {
    assert.equal(compare({ revenue: 0 }, { revenue: 0 }).revenue, 0);
  });
});

describe("demo store data", () => {
  it("records less revenue than the platforms claim, every day", async () => {
    const { demoStoreRows } = await import("../lib/overview-core.mjs");
    const ads = demoRows("2026-12-14", 30);
    const store = demoStoreRows("2026-12-14", 30);
    assert.equal(store.length, 60); // Shopify and GA4 per day
    for (const day of store.filter(r => r.kind === "shopify")) {
      const claimed = ads.filter(r => r.date === day.date).reduce((s, r) => s + r.revenue, 0);
      assert.ok(day.revenue < claimed && day.revenue > 0);
    }
  });
});

describe("roasBridge", () => {
  const s = (spend, revenue, conversions, clicks) => summarize([row("2026-12-01", "google", "1", spend, revenue, conversions, clicks, 1000)]);

  it("splits the ROAS change into cost per click, conversion rate and revenue per conversion, adding up to the total", () => {
    const b = roasBridge(s(120, 300, 3, 100), s(100, 400, 4, 100));
    assert.equal(b.from, 4);
    assert.equal(b.to, 2.5);
    assert.deepEqual(b.steps.map(x => x.key), ["cpc", "cvr", "rpc"]);
    const total = b.steps.reduce((t, x) => t + x.effect, 0);
    assert.ok(Math.abs(total - (b.to - b.from)) < 1e-9);
    // Clicks got dearer (1.00 → 1.20): ROAS 4 → 3.333, then conversion rate 4% → 3%: → 2.5, revenue per conversion unchanged.
    assert.ok(Math.abs(b.steps[0].effect - (10 / 3 - 4)) < 1e-9);
    assert.ok(Math.abs(b.steps[1].effect - (2.5 - 10 / 3)) < 1e-9);
    assert.equal(b.steps[2].effect, 0);
    assert.deepEqual([b.steps[0].from, b.steps[0].to], [1, 1.2]);
  });

  it("returns null when either period lacks clicks, conversions or revenue", () => {
    assert.equal(roasBridge(s(100, 300, 3, 100), s(100, 0, 0, 100)), null);
    assert.equal(roasBridge(s(100, 300, 3, 0), s(100, 400, 4, 100)), null);
    assert.equal(roasBridge(s(100, 0, 3, 100), s(100, 400, 4, 100)), null);
  });
});

describe("channelMix", () => {
  it("gives each platform its share of spend, the change in share in points, and last period's figures", () => {
    const cur = [row("2026-12-08", "google", "1", 300, 900, 9, 300, 30000), row("2026-12-08", "meta", "2", 100, 200, 4, 200, 10000)];
    const prev = [row("2026-12-01", "google", "1", 200, 700, 7, 200, 20000), row("2026-12-01", "meta", "2", 200, 500, 5, 250, 25000)];
    const mix = channelMix(cur, prev);
    assert.deepEqual(mix.map(m => m.provider), ["google", "meta"]);
    assert.equal(mix[0].share, 0.75);
    assert.equal(mix[0].shareChange, 0.25);
    assert.equal(mix[1].shareChange, -0.25);
    assert.equal(mix[0].cpm, 10);
    assert.equal(mix[0].previous.roas, 3.5);
    assert.equal(mix[1].roas, 2);
  });

  it("leaves last period empty for a platform that did not run then, and skips platforms with no spend in either", () => {
    const mix = channelMix([row("2026-12-08", "meta", "2", 100, 200)], []);
    assert.deepEqual(mix.map(m => m.provider), ["meta"]);
    assert.equal(mix[0].previous, null);
    assert.equal(mix[0].shareChange, null);
  });
});
