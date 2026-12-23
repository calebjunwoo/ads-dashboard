import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { customerEconomics, customerValue, monthsToPayBack, storeEconomics, targetCost, validateEconomics } from "../lib/economics-core.mjs";

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const sub = { model: "subscription", grossMargin: 0.8, monthlyRevenue: 10, monthlyChurn: 0.1, horizonMonths: 24, paybackMonths: 12, qualifyDays: 7, customerDays: 14 };

describe("what a customer is worth", () => {
  it("adds up margin month by month as customers leave, up to the horizon", () => {
    let sum = 0; for (let m = 0; m < 24; m++) sum += 8 * 0.9 ** m;
    near(customerValue(sub), sum);
    near(customerValue({ ...sub, monthlyChurn: 0 }), 8 * 24);
  });
  it("sets the most to pay from the payback target, and inverts it", () => {
    const target = targetCost(sub);
    near(monthsToPayBack(target, sub), 12);
    assert.equal(monthsToPayBack(80, sub), Infinity); // 8 / 0.1 is all the margin there will ever be
    near(monthsToPayBack(16, { ...sub, monthlyChurn: 0 }), 2);
  });
});

const D = i => new Date(Date.parse("2026-12-20T00:00:00Z") - i * 86_400_000).toISOString().slice(0, 10);
const range = n => Array.from({ length: n }, (_, i) => i);
const row = (id, i, spend, conversions) => ({ date: D(i), provider: "meta", accountId: "a", campaignId: id, campaignName: id, spend, conversions, revenue: 0, clicks: 10, impressions: 100 });

describe("customerEconomics", () => {
  // "cheap" pays 5 a trial and 2% stay; "dear" pays 20 a trial and 50% stay.
  const rows = range(100).flatMap(i => [row("cheap", i, 100, 20), row("dear", i, 100, 5)]);
  const outcomes = range(100).flatMap(i => [
    { date: D(i), campaign: "cheap", conversions: 20, qualified: 0, customers: i < 14 ? 0 : 0.4 },
    { date: D(i), campaign: "dear", conversions: 5, qualified: 0, customers: i < 14 ? 0 : 2.5 },
  ]);
  const e = customerEconomics({ rows, outcomes, endDate: D(0), inputs: sub });
  const by = id => e.campaigns.find(c => c.campaignId === id);
  it("ranks campaigns by what a customer costs, not a trial", () => {
    assert.ok(by("cheap").costPerConversion < by("dear").costPerConversion);
    assert.ok(by("cheap").cac > 4 * by("dear").cac);
    assert.equal(e.campaigns[0].campaignId, "dear");
    near(by("dear").cac, 40, 0.05);
  });
  it("only counts trials old enough to have decided", () => {
    assert.equal(e.cohortEnd, D(14));
    near(by("dear").customerRate, 0.5, 0.05); // the 14 newest days, still at zero, would pull this to 0.43
  });
  it("says which are above target, and which cannot be told yet", () => {
    assert.equal(by("cheap").verdict, "above");
    assert.equal(by("dear").verdict, "within");
    const few = customerEconomics({ rows: rows.map(r => ({ ...r, spend: r.spend / 100, conversions: r.conversions / 100 })), outcomes: outcomes.map(o => ({ ...o, conversions: o.conversions / 100, customers: o.customers / 100 })), endDate: D(0), inputs: sub });
    assert.ok(few.campaigns.every(c => c.verdict !== "above" || c.cacLow > few.target));
    assert.ok(few.campaigns.some(c => c.verdict === "unclear"));
  });
  it("flags the cheap campaign that does not bring customers, with a plan", () => {
    assert.deepEqual(e.findings.map(f => [f.rule, f.campaignId, f.plan.change]), [["weak_customers", "cheap", -0.3]]);
  });
  it("gives the planner a value per conversion as the platform counts them", () => {
    near(e.valuePerConversion["meta:a:dear"], by("dear").customerRate * customerValue(sub));
  });
  it("multiplies the two B2B steps and keeps the range around the product", () => {
    const b2b = { ...sub, model: "b2b", customerDays: 60, qualifyDays: 14 };
    const o = range(100).map(i => ({ date: D(i), campaign: "dear", conversions: 5, qualified: i < 14 ? 0 : 2.5, customers: i < 60 ? 0 : 1 }));
    const c = customerEconomics({ rows, outcomes: o, endDate: D(0), inputs: b2b }).campaigns.find(x => x.campaignId === "dear");
    near(c.qualifiedRate, 0.5, 0.05);
    near(c.customerRate, 0.2, 0.08);
    assert.ok(c.rateLow < c.customerRate && c.customerRate < c.rateHigh);
  });
  it("matches by campaign id or name, and lists names it cannot place", () => {
    const o = [{ date: D(30), campaign: "DEAR ", conversions: 5, qualified: 0, customers: 1 }, { date: D(30), campaign: "gone", conversions: 5, qualified: 0, customers: 1 }];
    const out = customerEconomics({ rows, outcomes: o, endDate: D(0), inputs: sub });
    assert.deepEqual(out.unmatched, ["gone"]);
    assert.ok(out.campaigns.find(c => c.campaignId === "dear").leads === 5);
    const twins = customerEconomics({ rows: [...rows, { ...row("dear", 30, 5, 1), provider: "google" }], outcomes: o, endDate: D(0), inputs: sub });
    assert.deepEqual(twins.unmatched.sort(), ["DEAR ", "gone"]); // the same name on two platforms is not guessed at
  });
});

describe("storeEconomics", () => {
  const sales = (id, spend, revenue, conversions) => ({ date: D(1), provider: "google", accountId: "a", campaignId: id, campaignName: id, spend, revenue, conversions, clicks: 1, impressions: 1 });
  it("counts margin, not revenue, and scales platform claims to the store", () => {
    const s = storeEconomics({ rows: [sales("good", 100, 600, 200), sales("bad", 100, 200, 200)], storeRevenue: 400, inputs: { model: "store", grossMargin: 0.5 } });
    assert.equal(s.breakEven, 2);
    assert.equal(s.contribution, 0); // 400 × 0.5 − 200
    assert.equal(s.calibration, 0.5);
    assert.deepEqual(s.campaigns.map(c => [c.campaignId, c.realRoas, c.contribution, c.verdict]), [["good", 3, 50, "within"], ["bad", 1, -50, "above"]]);
  });
  it("does not judge a campaign on a handful of orders", () => {
    const s = storeEconomics({ rows: [sales("tiny", 100, 210, 3)], storeRevenue: 210, inputs: { model: "store", grossMargin: 0.4 } });
    assert.equal(s.campaigns[0].verdict, "unclear");
  });
});

describe("validateEconomics", () => {
  it("accepts percentages and refuses impossible inputs", () => {
    const v = validateEconomics({ model: "subscription", grossMargin: "80", monthlyRevenue: "10", monthlyChurn: "9", paybackMonths: "12" });
    near(v.grossMargin, 0.8); near(v.monthlyChurn, 0.09);
    assert.equal(v.horizonMonths, 24);
    assert.throws(() => validateEconomics({ model: "store", grossMargin: "120" }), /margin/i);
    assert.throws(() => validateEconomics({ model: "b2b", grossMargin: "80", monthlyRevenue: "", monthlyChurn: "1" }), /revenue/i);
    assert.throws(() => validateEconomics({ model: "casino" }), /business/i);
  });
});
