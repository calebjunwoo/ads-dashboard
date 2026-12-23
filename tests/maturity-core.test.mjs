import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COMPLETENESS, completenessAt, judgeThrough, lastCompleteDay, learnCurves, settleRows } from "../lib/maturity-core.mjs";

const DAY = 86_400_000;
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** What a sync on each of `syncs` days would have seen, with a known share arrived by each age. */
function snapshots({ syncs = 40, arrived, perDay = 100, end = "2026-12-20", skip = () => false, provider = "google" }) {
  const out = [];
  for (let s = 0; s < syncs; s++) {
    if (skip(s)) continue;
    const observedOn = shift(end, -s);
    for (let age = 0; age <= 30; age++) out.push({ provider, accountId: "1", date: shift(observedOn, -age), observedOn, conversions: perDay * arrived(age), revenue: perDay * 40 * arrived(age) });
  }
  return out;
}
const slow = age => (age === 0 ? 0.2 : Math.min(1, 0.5 + 0.05 * age)); // done by day 10

describe("learnCurves", () => {
  it("recovers how much has arrived by each age", () => {
    const c = learnCurves(snapshots({ arrived: slow }));
    assert.equal(c.google.learned, true);
    for (const age of [1, 2, 3, 5, 8]) assert.ok(Math.abs(completenessAt(c.google.conversions, age) - slow(age)) < 0.03, `age ${age}: ${completenessAt(c.google.conversions, age)}`);
    assert.ok(Math.abs(completenessAt(c.google.revenue, 3) - slow(3)) < 0.03);
    assert.ok(completenessAt(c.google.conversions, 15) > 0.99);
  });
  it("still recovers it when some daily syncs were missed", () => {
    const c = learnCurves(snapshots({ arrived: slow, skip: s => s % 3 === 1 }));
    for (const age of [1, 3, 5]) assert.ok(Math.abs(completenessAt(c.google.conversions, age) - slow(age)) < 0.05);
  });
  it("uses the stated assumption until there is history, and says so", () => {
    const c = learnCurves([]);
    assert.equal(c.google.learned, false);
    assert.equal(c.meta.learned, false);
    assert.ok(Math.abs(completenessAt(c.google.conversions, 1) - DEFAULT_COMPLETENESS.google[1]) < 1e-9);
    assert.equal(completenessAt(c.meta.conversions, 30), 1);
  });
  it("leans on the assumption while conversions are few", () => {
    const c = learnCurves(snapshots({ arrived: slow, syncs: 6, perDay: 0.4 }));
    assert.equal(c.google.learned, false);
    const got = completenessAt(c.google.conversions, 1);
    assert.ok(got > slow(1) && got <= DEFAULT_COMPLETENESS.google[1] + 1e-9);
  });
});

describe("settleRows", () => {
  const curves = learnCurves([]);
  const row = (date, over = {}) => ({ date, provider: "google", accountId: "1", campaignId: "c", campaignName: "C", spend: 100, clicks: 50, impressions: 1000, conversions: 10, revenue: 400, ...over });
  it("scales recent conversions and revenue up to where they should settle, and never spend or clicks", () => {
    const [r] = settleRows([row("2026-12-19")], curves, "2026-12-20");
    const c = DEFAULT_COMPLETENESS.google[1];
    assert.ok(Math.abs(r.conversions - 10 / c) < 1e-9 && Math.abs(r.revenue - 400 / c) < 1e-9);
    assert.deepEqual([r.spend, r.clicks, r.reported.conversions], [100, 50, 10]);
    assert.ok(Math.abs(r.completeness - c) < 1e-9);
  });
  it("leaves old days alone and drops days synced before they ended", () => {
    const out = settleRows([row("2026-11-01"), row("2026-12-20")], curves, "2026-12-20");
    assert.deepEqual(out.map(r => [r.date, r.conversions, r.completeness]), [["2026-11-01", 10, 1]]);
  });
  it("uses the day each row was last synced when it is known", () => {
    const [r] = settleRows([row("2026-12-10", { syncedOn: "2026-12-11" })], curves, "2026-12-20");
    assert.ok(Math.abs(r.completeness - DEFAULT_COMPLETENESS.google[1]) < 1e-9);
  });
});

describe("dates to judge", () => {
  it("ends at the last day whose conversions are at least 80% in, per platform", () => {
    const curves = learnCurves([]);
    const asOf = "2026-12-20";
    const j = judgeThrough(curves, asOf, "2026-12-19");
    const first = [1, 2, 3, 4, 5, 6, 7].find(a => completenessAt(curves.google.conversions, a) >= 0.8);
    assert.equal(j.google, shift(asOf, -first));
    assert.equal(j.meta, "2026-12-19");
  });
  it("is the last day synced after it ended", () => {
    assert.equal(lastCompleteDay([{ date: "2026-12-18", syncedOn: "2026-12-19" }, { date: "2026-12-19", syncedOn: "2026-12-19" }], "2026-12-19"), "2026-12-18");
    assert.equal(lastCompleteDay([], "2026-12-19"), "2026-12-19");
  });
});
