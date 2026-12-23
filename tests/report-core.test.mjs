import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildReport, isoWeek, shouldSend } from "../lib/report-core.mjs";

const input = {
  workspace: "Acme Running", currency: "AUD", appUrl: "https://ads.acme.example",
  range: { startDate: "2026-12-07", endDate: "2026-12-13" },
  totals: { spend: 7000, revenue: 21000, roas: 3, conversions: 240, cpa: 29.17 },
  change: { spend: 0.05, revenue: -0.1, roas: -0.143, conversions: -0.02, cpa: 0.07 },
  store: { storeRevenue: 15000, mer: 2.14, claimRatio: 1.4, change: { storeRevenue: -0.04, mer: -0.08 } },
  findings: [
    { severity: "high", title: "ROAS down 47%", campaignName: "UGC creative test", action: "Refresh the creative." },
    { severity: "medium", title: "Possibly held back by its budget", campaignName: "Brand Search", action: "Raise the budget 20%." },
  ],
  plan: { ok: true, confident: true, gain: { low: 187, mid: 352, high: 489 }, moves: [{ name: "Retargeting", from: 86, to: 112 }, { name: "UGC creative test", from: 143, to: 100 }] },
};

describe("weekly report", () => {
  it("leads with the week's numbers, then findings, then the plan", () => {
    const r = buildReport(input);
    assert.equal(r.subject, "Acme Running ads, 7–13 Dec: spend A$7,000, revenue down 10%");
    const order = ["Spend", "Store revenue", "To look at", "Budget planner"].map(s => r.text.indexOf(s));
    assert.ok(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])), r.text);
    assert.match(r.text, /ROAS down 47% · UGC creative test/);
    assert.match(r.text, /Retargeting: A\$86 → A\$112 a day/);
    assert.match(r.text, /\+A\$352 revenue a week \(A\$187 to A\$489\)/);
    assert.match(r.text, /https:\/\/ads\.acme\.example\/diagnosis/);
  });
  it("leaves ROAS out for a business that counts leads, and mentions what is still unclear", () => {
    const r = buildReport({ ...input, goal: "conversions", noun: "lead", store: null, watching: 2, planUnit: "margin", totals: { ...input.totals, revenue: 0, roas: 0 } });
    assert.equal(r.subject, "Acme Running ads, 7–13 Dec: spend A$7,000, leads down 2%");
    assert.doesNotMatch(r.text, /ROAS \(|ROAS:|Revenue/);
    assert.match(r.text, /Cost per lead: A\$29/);
    assert.match(r.text, /2 more changed a lot on too few leads/);
    assert.match(r.text, /A\$352 margin a week/);
  });
  it("escapes HTML and builds Slack blocks", () => {
    const r = buildReport({ ...input, findings: [{ severity: "high", title: "<script>", campaignName: "A & B", action: "x" }] });
    assert.doesNotMatch(r.html, /<script>/);
    assert.match(r.html, /&lt;script&gt;/);
    assert.ok(Array.isArray(r.slack.blocks) && r.slack.blocks.length >= 3);
  });
  it("says plainly when there is nothing to report", () => {
    const r = buildReport({ ...input, findings: [], plan: { ok: false, reason: "too little history" }, store: null });
    assert.match(r.text, /Nothing stands out this week/);
    assert.match(r.text, /too little history/);
  });
});

describe("schedule", () => {
  it("sends on Monday in the workspace's time zone, once per week", () => {
    const sunUtc = new Date("2026-12-13T22:00:00Z"); // Monday 09:00 in Melbourne
    assert.equal(shouldSend({ now: sunUtc, timeZone: "Australia/Melbourne", lastSentWeek: null }), true);
    assert.equal(shouldSend({ now: sunUtc, timeZone: "America/New_York", lastSentWeek: null }), false); // still Sunday there
    assert.equal(shouldSend({ now: sunUtc, timeZone: "Australia/Melbourne", lastSentWeek: isoWeek("2026-12-14") }), false);
  });
  it("numbers ISO weeks across a year boundary", () => {
    assert.equal(isoWeek("2027-01-01"), "2026-W53");
    assert.equal(isoWeek("2026-12-14"), "2026-W51");
  });
});
