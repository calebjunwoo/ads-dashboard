import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { benjaminiHochberg, betaCdf, compareRates, normalCdf, shrinkRates } from "../lib/stats-core.mjs";

const day = (conversions, spend = 100, revenue = conversions * 50) => ({ conversions, spend, revenue });
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

describe("normalCdf", () => {
  it("matches the usual table values", () => {
    assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
    assert.ok(Math.abs(normalCdf(-1.959964) - 0.025) < 1e-5);
    assert.ok(Math.abs(normalCdf(1.281552) - 0.9) < 1e-5);
  });
});

describe("betaCdf", () => {
  it("matches exact binomial tails", () => {
    // P(X ≤ 2) for 10 throws at 0.3 = 0.3827827864; P(X ≤ 0) for 20 at 0.2 = 0.8^20
    assert.ok(Math.abs(betaCdf(0.7, 8, 3) - 0.3827827864) < 1e-9);
    assert.ok(Math.abs(betaCdf(0.8, 20, 1) - 0.8 ** 20) < 1e-12);
    assert.ok(Math.abs(betaCdf(0.5, 300, 300) - 0.5) < 1e-9);
  });
});

describe("compareRates", () => {
  const base = scale => repeat(28, i => day(scale * (i % 2 ? 1.1 : 0.9)));
  it("is sure about a halving on many conversions and unsure about the same halving on few", () => {
    const big = compareRates(repeat(7, () => day(50)), base(100), "conversions", "spend");
    const small = compareRates(repeat(7, () => day(0.25)), base(0.5), "conversions", "spend");
    assert.ok(Math.abs(big.change + 0.5) < 1e-9 && Math.abs(small.change + 0.5) < 1e-9);
    assert.ok(big.pWorse < 1e-4);
    assert.ok(small.pWorse > 0.1);
    assert.ok(big.low < -0.5 && big.high > -0.5 && big.high < -0.4);
    assert.ok(small.high > 0); // the range includes no drop at all
  });
  it("is less sure when the days before were erratic", () => {
    const calm = compareRates(repeat(7, () => day(7)), repeat(28, i => day(i % 2 ? 11 : 9)), "conversions", "spend");
    const wild = compareRates(repeat(7, () => day(7)), repeat(28, i => day(i % 2 ? 20 : 0)), "conversions", "spend");
    assert.ok(wild.pWorse > calm.pWorse);
    assert.ok(wild.dispersion > 5);
  });
  it("handles a week with nothing, and returns null with no baseline", () => {
    const none = compareRates(repeat(7, () => day(0)), base(10), "conversions", "spend");
    assert.equal(none.change, -1);
    assert.ok(none.pWorse < 1e-4);
    assert.equal(compareRates([day(1)], [day(0)], "conversions", "spend"), null);
  });
  it("raises false alarms about as often as it says, even at low volume", () => {
    let seed = 5; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const poisson = m => { const L = Math.exp(-m); let k = 0, p = 1; do { k++; p *= random(); } while (p > L); return k - 1; };
    for (const mean of [0.7, 3, 12]) {
      let hits = 0;
      for (let i = 0; i < 3000; i++) if (compareRates(repeat(7, () => day(poisson(mean))), repeat(28, () => day(poisson(mean))), "conversions", "spend").pWorse < 0.05) hits++;
      assert.ok(hits / 3000 < 0.065, `${mean} a day: ${hits / 3000}`);
      assert.ok(hits / 3000 > 0.015, `${mean} a day: ${hits / 3000}`);
    }
  });
  it("treats revenue as arriving one order at a time, however smooth the days look", () => {
    const smooth = compareRates(repeat(7, () => day(1, 100, 100)), repeat(28, () => day(1, 100, 100)), "revenue", "spend", { unit: 100 });
    assert.equal(smooth.dispersion, 100);
  });
});

describe("benjaminiHochberg", () => {
  it("keeps the findings expected to be at least 90% real", () => {
    assert.deepEqual(benjaminiHochberg([0.001, 0.02, 0.2, 0.9], 0.1), [true, true, false, false]);
    assert.deepEqual(benjaminiHochberg([0.04, 0.5, 0.6, 0.7, 0.9], 0.1), [false, false, false, false, false]);
    assert.deepEqual(benjaminiHochberg([], 0.1), []);
  });
  it("lets a borderline value through when a larger one passes", () => {
    assert.deepEqual(benjaminiHochberg([0.06, 0.07, 0.08], 0.1), [true, true, true]);
  });
});

describe("shrinkRates", () => {
  it("pulls small samples to the overall rate and leaves large ones alone", () => {
    const [big, tiny] = shrinkRates([{ successes: 400, trials: 1000 }, { successes: 2, trials: 2 }, { successes: 50, trials: 1000 }]);
    assert.ok(Math.abs(big.rate - 0.4) < 0.02);
    assert.ok(tiny.rate < 0.6);
    assert.ok(tiny.low < tiny.rate && tiny.rate < tiny.high && tiny.high <= 1 && tiny.low >= 0);
  });
  it("gives every group the overall rate when the groups do not differ more than chance", () => {
    const out = shrinkRates([{ successes: 10, trials: 100 }, { successes: 11, trials: 100 }, { successes: 9, trials: 100 }]);
    for (const r of out) assert.ok(Math.abs(r.rate - 0.1) < 0.005);
  });
  it("gives a group with no trials the overall rate and does not divide by zero", () => {
    const out = shrinkRates([{ successes: 20, trials: 100 }, { successes: 0, trials: 0 }]);
    assert.ok(Math.abs(out[1].rate - 0.2) < 1e-9);
    assert.equal(shrinkRates([{ successes: 0, trials: 0 }])[0].rate, null);
  });
});
