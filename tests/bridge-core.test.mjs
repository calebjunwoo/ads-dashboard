import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountBridge, goalsOf } from "../lib/bridge-core.mjs";

const row = (campaignId, spend, revenue, conversions, clicks) => ({ provider: "google", accountId: "a", campaignId, campaignName: campaignId, spend, revenue, conversions, clicks, impressions: clicks * 20 });
const total = b => b.steps.reduce((t, s) => t + s.effect, 0);
const step = (b, key) => b.steps.find(s => s.key === key);

describe("accountBridge", () => {
  it("puts a pure budget shift under mix, with nothing blamed on the campaigns", () => {
    // A returns 5×, B returns 1×, before and after. Money moves from A to B.
    const before = [row("A", 100, 500, 10, 100), row("B", 100, 100, 2, 100)];
    const after = [row("A", 50, 250, 5, 50), row("B", 150, 150, 3, 150)];
    const b = accountBridge(after, before);
    assert.deepEqual([b.from, b.to], [3, 2]);
    assert.ok(Math.abs(step(b, "mix").effect + 1) < 1e-9);
    for (const k of ["cpc", "cvr", "rpc"]) assert.ok(Math.abs(step(b, k).effect) < 1e-9, k);
  });
  it("finds the paradox: every campaign improves while the account falls", () => {
    const before = [row("A", 180, 900, 18, 180), row("B", 20, 20, 1, 20)];
    const after = [row("A", 40, 220, 4, 40), row("B", 160, 192, 8, 160)];
    const b = accountBridge(after, before);
    assert.ok(b.to < b.from);
    assert.ok(step(b, "mix").effect < 0);
    assert.ok(b.campaigns.every(c => c.own > 0));
    assert.ok(Math.abs(total(b) - (b.to - b.from)) < 1e-9);
  });
  it("splits a campaign's own change the same way whichever part is named first", () => {
    const b = accountBridge([row("A", 120, 300, 3, 100)], [row("A", 100, 400, 4, 100)]);
    // ROAS 4 → 2.5 from two equal-looking moves: CPC ×1.2 and conversion rate ×0.75, order value unchanged.
    const L = (2.5 - 4) / Math.log(2.5 / 4);
    assert.ok(Math.abs(step(b, "cpc").effect + L * Math.log(1.2)) < 1e-9);
    assert.ok(Math.abs(step(b, "cvr").effect - L * Math.log(0.75)) < 1e-9);
    assert.ok(Math.abs(step(b, "rpc").effect) < 1e-9);
    assert.ok(Math.abs(step(b, "cpc").change - 0.2) < 1e-9);
    assert.ok(Math.abs(step(b, "cvr").change + 0.25) < 1e-9);
    assert.ok(Math.abs(total(b) + 1.5) < 1e-9);
  });
  it("counts started and stopped campaigns as budget shift", () => {
    const b = accountBridge([row("A", 100, 300, 3, 100), row("New", 100, 100, 1, 100)], [row("A", 100, 300, 3, 100), row("Old", 50, 200, 2, 50)]);
    assert.ok(Math.abs(step(b, "mix").effect - (b.to - b.from)) < 1e-9);
    assert.deepEqual(b.campaigns.map(c => [c.campaignId, c.status]).sort(), [["A", "ran"], ["New", "started"], ["Old", "stopped"]]);
  });
  it("adds up when a campaign loses all its conversions", () => {
    const b = accountBridge([row("A", 100, 300, 3, 100), row("B", 100, 0, 0, 90)], [row("A", 100, 300, 3, 100), row("B", 100, 200, 2, 100)]);
    assert.ok(Math.abs(total(b) - (b.to - b.from)) < 1e-9);
    assert.ok(step(b, "cvr").effect < 0);
  });
  it("explains cost per conversion for campaigns without revenue", () => {
    const before = [row("L", 100, 0, 10, 100), row("M", 100, 0, 5, 50)];
    const after = [row("L", 100, 0, 5, 100), row("M", 100, 0, 5, 50)];
    const b = accountBridge(after, before, "conversions");
    assert.ok(Math.abs(b.from - 200 / 15) < 1e-9 && Math.abs(b.to - 20) < 1e-9);
    assert.deepEqual(b.steps.map(s => s.key), ["mix", "cpc", "cvr"]);
    assert.ok(step(b, "cvr").effect > 0); // a worse conversion rate raises the cost
    assert.ok(Math.abs(total(b) - (b.to - b.from)) < 1e-9);
  });
  it("returns null without results in either period", () => {
    assert.equal(accountBridge([row("A", 100, 0, 0, 10)], [row("A", 100, 100, 1, 10)]), null);
    assert.equal(accountBridge([], []), null);
  });
});

describe("goalsOf", () => {
  it("judges a campaign on revenue if it ever reported any, on conversions otherwise", () => {
    const g = goalsOf([row("shop", 10, 0, 0, 5), row("shop", 10, 30, 1, 5), row("leads", 10, 0, 4, 5)]);
    assert.deepEqual([g.get("google|a|shop"), g.get("google|a|leads")], ["revenue", "conversions"]);
  });
});
