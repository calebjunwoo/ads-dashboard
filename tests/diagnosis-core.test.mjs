import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diagnose, DEFAULT_THRESHOLDS } from "../lib/diagnosis-core.mjs";
import { demoRows, demoStoreRows } from "../lib/overview-core.mjs";

const END = "2026-12-14";
function days(n, fn, campaign = {}) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = new Date(Date.parse(`${END}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, provider: "meta", accountId: "a", campaignId: "c1", campaignName: "Campaign", spend: 100, revenue: 300, conversions: 3, clicks: 100, impressions: 10000, ...campaign, ...fn(i) });
  }
  return out;
}
const rules = findings => findings.map(f => f.rule);

describe("diagnose", () => {
  it("flags nothing on steady campaigns", () => {
    assert.deepEqual(diagnose({ rows: days(35, () => ({})), endDate: END }), []);
  });

  it("flags a ROAS drop in the last 7 days against the 28 before, with the money at stake", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { revenue: 150 } : {})), endDate: END });
    assert.deepEqual(rules(f), ["efficiency_drop"]);
    assert.equal(f[0].severity, "high"); // ROAS 3.0 → 1.5
    assert.equal(f[0].campaignId, "c1");
    assert.ok(f[0].impact > 0);
    assert.match(f[0].action, /budget|pause|creative/i);
  });

  it("uses CPA instead of ROAS for campaigns without revenue", () => {
    const f = diagnose({ rows: days(35, i => ({ revenue: 0, conversions: i < 7 ? 1.5 : 3 })), endDate: END });
    assert.deepEqual(rules(f), ["efficiency_drop"]);
    assert.match(f[0].title, /cost per conversion/i);
  });

  it("ignores small campaigns below the minimum spend", () => {
    const f = diagnose({ rows: days(35, i => ({ spend: 5, revenue: i < 7 ? 2 : 15 })), endDate: END });
    assert.deepEqual(f, []);
  });

  it("flags spend with no conversions", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { conversions: 0, revenue: 0 } : {})), endDate: END });
    assert.ok(rules(f).includes("no_conversions"));
  });

  it("flags falling click-through as possible creative fatigue on Meta", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { clicks: 60, revenue: 220 } : {})), endDate: END });
    assert.ok(rules(f).includes("ctr_decline"));
  });

  it("flags a flat-spending campaign that beats the account as possibly budget-limited", () => {
    const rows = [
      ...days(35, i => ({ spend: 50, revenue: 500, conversions: 5 }), { provider: "google", campaignId: "b", campaignName: "Brand" }),
      ...days(35, i => ({ spend: 200 + (i % 3) * 40, revenue: 400 }), { provider: "google", campaignId: "g", campaignName: "Generic" }),
    ];
    const f = diagnose({ rows, endDate: END });
    const hit = f.find(x => x.rule === "budget_limited");
    assert.equal(hit?.campaignId, "b");
  });

  it("flags month-to-date pacing against a monthly budget", () => {
    const f = diagnose({ rows: days(35, () => ({ spend: 500 })), endDate: END, settings: { monthlyBudget: 10000 } });
    const pacing = f.find(x => x.rule === "pacing");
    assert.ok(pacing);
    assert.match(pacing.title, /over/i); // 14 days × 500 = 7000, heading for ~15,500
  });

  it("flags a change in how much revenue the platforms claim against the store", () => {
    const store = days(35, () => ({})).map(d => ({ date: d.date, orders: 3, revenue: 300, sessions: 0, source: "shopify" }));
    const rows = days(35, i => (i < 7 ? { revenue: 700 } : { revenue: 300 }));
    const f = diagnose({ rows, store, endDate: END });
    assert.ok(rules(f).includes("tracking_gap"));
  });

  it("orders findings by severity, then by money at stake", () => {
    const f = diagnose({ rows: [
      ...days(35, i => (i < 7 ? { revenue: 220 } : {}), { campaignId: "small" }),
      ...days(35, i => (i < 7 ? { revenue: 120 } : {}), { campaignId: "big" }),
    ], endDate: END });
    assert.equal(f[0].campaignId, "big");
  });

  it("finds the problems planted in the demo data", () => {
    const f = diagnose({ rows: demoRows(END, 60), store: [], endDate: END });
    const by = r => f.filter(x => x.rule === r).map(x => x.campaignName);
    assert.ok(by("efficiency_drop").some(n => /UGC/.test(n)) || by("ctr_decline").some(n => /UGC/.test(n)));
    assert.ok(by("budget_limited").some(n => /Brand Search/.test(n)));
    assert.equal(DEFAULT_THRESHOLDS.minSpend > 0, true);
  });
});

describe("money in the text", () => {
  it("uses the formatter it is given", () => {
    const money = v => `A$${Math.round(v).toLocaleString("en")}`;
    const f = diagnose({ rows: days(35, () => ({ spend: 500 })), endDate: END, settings: { monthlyBudget: 10000 }, money });
    const pacing = f.find(x => x.rule === "pacing");
    assert.match(pacing.detail, /A\$7,000/);
    assert.match(pacing.action, /A\$/);
  });
});

describe("ROAS drop explanation", () => {
  it("names the part of the funnel that moved and shows CPC, conversion rate and revenue per conversion", () => {
    // Conversion rate halves (3% → 1.5%) while clicks and order value hold.
    const f = diagnose({ rows: days(35, i => (i < 7 ? { revenue: 150, conversions: 1.5 } : {})), endDate: END });
    const drop = f.find(x => x.rule === "efficiency_drop");
    assert.match(drop.detail, /conversion rate/i);
    assert.deepEqual(drop.evidence.map(e => e.label).filter(l => /click|rate|per conversion/i.test(l)), ["Cost per click", "Conversion rate", "Revenue per conversion"]);
  });

  it("blames dearer clicks when the cost per click is what changed", () => {
    // Spend rises with the same clicks, conversions and revenue: CPC 1.00 → 2.00.
    const f = diagnose({ rows: days(35, i => (i < 7 ? { spend: 200 } : {})), endDate: END });
    const drop = f.find(x => x.rule === "efficiency_drop");
    assert.match(drop.detail, /cost per click/i);
  });
});
