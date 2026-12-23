import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { allocate, checkAmounts, fitCurves, nnls, planBudget, rebalance, scoreSplit, steadyResponse } from "../lib/planner-core.mjs";

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = r => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

/** Daily spend that changes level every 14 days, revenue from known saturating curves with carry-over. */
function simulate({ days = 168, seed = 1, units = [{ id: "a", weight: 900, half: 120, decay: 0.3, mean: 100 }, { id: "b", weight: 600, half: 60, decay: 0.5, mean: 70 }], noise = 25 }) {
  const r = rng(seed);
  const spend = units.map(() => []);
  units.forEach((u, j) => { let level = u.mean; for (let t = 0; t < days; t++) { if (t % 14 === 0) level = u.mean * (0.55 + 0.9 * r()); spend[j].push(level * (0.92 + 0.16 * r())); } });
  const revenue = [];
  const unitRevenue = units.map(() => []);
  const stock = units.map(() => 0);
  for (let t = 0; t < days; t++) {
    let y = 400 + 30 * ((t % 7) === 5 || (t % 7) === 6 ? -1 : 0) + noise * gauss(r);
    units.forEach((u, j) => {
      stock[j] = spend[j][t] + u.decay * stock[j];
      const v = u.weight * stock[j] / (stock[j] + u.half / (1 - u.decay));
      y += v;
      unitRevenue[j].push(Math.max(0, v + (noise / 2) * gauss(r)));
    });
    revenue.push(y);
  }
  return { spend, revenue, unitRevenue, units };
}

describe("nnls", () => {
  it("solves a small problem with an active bound", () => {
    // minimise |Ax - b| with x >= 0: unconstrained answer has x2 < 0
    const x = nnls([[1, 0], [0, 1], [1, 1]], [2, -1, 1]);
    assert.ok(Math.abs(x[0] - 1.5) < 1e-6 && x[1] === 0);
  });
});

describe("fitCurves", () => {
  it("recovers each unit's marginal return at its usual spend to within 35%", () => {
    const sim = simulate({});
    const fit = fitCurves({ spend: sim.spend, revenue: sim.revenue, startWeekday: 0 });
    sim.units.forEach((u, j) => {
      const h = 1;
      const truth = s => u.weight * (s / (1 - u.decay)) / (s / (1 - u.decay) + u.half / (1 - u.decay));
      const trueMarginal = (truth(u.mean + h) - truth(u.mean - h)) / (2 * h);
      const fitMarginal = (steadyResponse(fit.curves[j], u.mean + h) - steadyResponse(fit.curves[j], u.mean - h)) / (2 * h);
      assert.ok(Math.abs(fitMarginal / trueMarginal - 1) < 0.35, `unit ${u.id}: fitted ${fitMarginal.toFixed(3)} vs true ${trueMarginal.toFixed(3)}`);
    });
  });
});

describe("allocate", () => {
  const curves = [{ weight: 1000, half: 100, decay: 0 }, { weight: 1000, half: 100, decay: 0 }];
  it("splits evenly between identical curves and spends exactly the budget", () => {
    const x = allocate([curves], 300, [{ min: 0, max: 1e9 }, { min: 0, max: 1e9 }]);
    assert.ok(Math.abs(x[0] - 150) < 0.5 && Math.abs(x[0] + x[1] - 300) < 1e-6);
  });
  it("respects bounds", () => {
    const x = allocate([curves], 300, [{ min: 0, max: 100 }, { min: 0, max: 1e9 }]);
    assert.ok(Math.abs(x[0] - 100) < 1e-6 && Math.abs(x[1] - 200) < 1e-6);
  });
});

describe("planBudget", () => {
  it("refuses with fewer than 56 days and says why", () => {
    const sim = simulate({ days: 40 });
    const plan = planBudget({ units: sim.units.map((u, j) => ({ id: u.id, name: u.id, spend: sim.spend[j], revenue: sim.unitRevenue[j] })), startWeekday: 0 });
    assert.equal(plan.ok, false);
    assert.match(plan.reason, /56 days/);
  });

  it("moves money toward the unit with the higher marginal return, within the step limit, with a range", () => {
    const sim = simulate({ units: [{ id: "strong", weight: 1400, half: 200, decay: 0.2, mean: 80 }, { id: "weak", weight: 300, half: 40, decay: 0.2, mean: 120 }], seed: 3 });
    const plan = planBudget({ units: sim.units.map((u, j) => ({ id: u.id, name: u.id, spend: sim.spend[j], revenue: sim.unitRevenue[j] })), startWeekday: 0, nBoot: 12 });
    assert.equal(plan.ok, true);
    const strong = plan.units.find(u => u.id === "strong");
    const weak = plan.units.find(u => u.id === "weak");
    assert.ok(strong.recommended > strong.current);
    assert.ok(weak.recommended < weak.current);
    assert.ok(strong.recommended <= strong.current * 1.3 + 1e-6);
    assert.ok(Math.abs(plan.units.reduce((s, u) => s + u.recommended, 0) - plan.units.reduce((s, u) => s + u.current, 0)) < 1e-6);
    assert.ok(plan.gain.low <= plan.gain.mid && plan.gain.mid <= plan.gain.high);
  });

  it("scales a curve down when the last two weeks fall short of it", () => {
    const sim = simulate({ seed: 6 });
    const worn = sim.unitRevenue[0].map((v, t) => (t >= sim.unitRevenue[0].length - 14 ? v * 0.4 : v));
    const plan = planBudget({ units: [{ id: "a", name: "Worn", spend: sim.spend[0], revenue: worn }, { id: "b", name: "b", spend: sim.spend[1], revenue: sim.unitRevenue[1] }], startWeekday: 0, nBoot: 4 });
    assert.ok(plan.warnings.some(w => /Worn: the last two weeks returned/.test(w)));
  });

  it("scales every curve by the store calibration", () => {
    const sim = simulate({ seed: 8 });
    const units = sim.units.map((u, j) => ({ id: u.id, name: u.id, spend: sim.spend[j], revenue: sim.unitRevenue[j] }));
    const full = planBudget({ units, startWeekday: 0, nBoot: 4 });
    const half = planBudget({ units, startWeekday: 0, nBoot: 4, calibration: 0.5 });
    assert.ok(Math.abs(half.units[0].marginalNow / full.units[0].marginalNow - 0.5) < 1e-6);
  });
});

describe("plannerInput", () => {
  it("keeps lead-gen campaigns out, fills missing days, and prefers store revenue when it covers the period", async () => {
    const { plannerInput } = await import("../lib/planner-input.mjs");
    const row = (date, campaignId, spend, revenue) => ({ date, provider: "meta", accountId: "a", campaignId, campaignName: campaignId, spend, revenue });
    const input = plannerInput({
      rows: [row("2026-12-01", "shop", 10, 40), row("2026-12-03", "shop", 12, 50), row("2026-12-01", "leads", 20, 0)],
      store: [{ date: "2026-12-01", revenue: 30 }, { date: "2026-12-02", revenue: 5 }, { date: "2026-12-03", revenue: 35 }],
      startDate: "2026-12-01", endDate: "2026-12-03",
    });
    assert.deepEqual(input.units.map(u => [u.campaignId, u.spend]), [["shop", [10, 0, 12]]]);
    assert.deepEqual(input.fixed.map(f => f.reason), ["no revenue (lead generation), kept as is"]);
    assert.equal(input.target, "store");
    assert.deepEqual(input.units[0].revenue, [40, 0, 50]);
    assert.equal(input.calibration, 70 / 90); // store 70 against 90 claimed by the platforms
    assert.equal(input.startWeekday, 2); // 1 Dec 2026 is a Tuesday
  });
});

describe("units the data cannot identify", () => {
  it("stay at their current spend", () => {
    const sim = simulate({ seed: 7 });
    const flat = sim.spend[0].map((_, t) => 50 * (0.98 + 0.04 * ((t * 7919) % 13) / 13));
    const plan = planBudget({ units: [{ id: "a", name: "a", spend: sim.spend[0], revenue: sim.unitRevenue[0] }, { id: "b", name: "b", spend: sim.spend[1], revenue: sim.unitRevenue[1] }, { id: "flat", name: "Flat", spend: flat, revenue: flat.map((x, t) => x * (t >= flat.length - 14 ? 0.9 : 3)) }], startWeekday: 0, nBoot: 4 });
    const u = plan.units.find(x => x.id === "flat");
    assert.equal(u.recommended, u.current);
    assert.ok(plan.warnings.some(w => /Flat: spend barely varies.*kept at its current spend/.test(w)));
    assert.ok(!plan.warnings.some(w => /Flat: the last two weeks/.test(w))); // its curve is a guess, so no recency note
  });
});

describe("no confident move", () => {
  it("keeps every unit at its current spend when the range includes a loss", () => {
    const sim = simulate({ seed: 11, noise: 400 }); // so much noise that nothing can be learned
    const plan = planBudget({ units: sim.units.map((u, j) => ({ id: u.id, name: u.id, spend: sim.spend[j], revenue: sim.unitRevenue[j] })), startWeekday: 0, nBoot: 8 });
    assert.equal(plan.ok, true);
    assert.ok(plan.gain.low <= 0); // this seed and noise level do produce a range that includes a loss
    assert.equal(plan.confident, false);
    for (const u of plan.units) assert.equal(u.recommended, u.current);
    assert.ok(plan.warnings.some(w => /No move/.test(w)));
  });
});

describe("trying your own split", () => {
  const sim = simulate({ seed: 3, units: [{ id: "a", weight: 1400, half: 200, decay: 0.2, mean: 80 }, { id: "b", weight: 300, half: 40, decay: 0.2, mean: 120 }, { id: "c", weight: 700, half: 90, decay: 0.2, mean: 60 }] });
  const flat = sim.spend[0].map((_, t) => 50 * (0.98 + 0.04 * ((t * 7919) % 13) / 13));
  const plan = planBudget({ units: [...sim.units.map((u, j) => ({ id: u.id, name: u.id, spend: sim.spend[j], revenue: sim.unitRevenue[j] })), { id: "flat", name: "Flat", spend: flat, revenue: flat.map(x => 3 * x) }], startWeekday: 0, nBoot: 8 });
  const current = Object.fromEntries(plan.units.map(u => [u.id, u.current]));
  it("scores the recommended split exactly as the plan does, and no change as zero", () => {
    const s = scoreSplit(plan.units, Object.fromEntries(plan.units.map(u => [u.id, u.wouldBe])));
    for (const k of ["low", "mid", "high"]) assert.ok(Math.abs(s[k] - plan.gain[k]) < 1e-6, k);
    assert.deepEqual([scoreSplit(plan.units, {}).low, scoreSplit(plan.units, current).high], [0, 0]);
  });
  it("does not guess for a campaign whose spend never varied", () => {
    const s = scoreSplit(plan.units, { flat: 100 });
    assert.deepEqual([s.mid, s.unscored], [0, ["flat"]]);
    assert.ok(Math.abs(s.total - s.before - (100 - current.flat)) < 1e-9);
  });
  it("shares what a cut frees among the others within 30%, and never cuts them", () => {
    const amounts = rebalance(plan.units, "b", current.b * 0.85);
    assert.equal(amounts.b, current.b * 0.85);
    for (const id of ["a", "c"]) assert.ok(amounts[id] >= current[id] - 1e-9 && amounts[id] <= current[id] * 1.3 + 1e-9);
    assert.equal(amounts.flat, undefined);
    const s = scoreSplit(plan.units, amounts);
    assert.ok(Math.abs(s.total - s.before) < 1e-6);
  });
  it("leaves money unspent when the others cannot take it all", () => {
    const s = scoreSplit(plan.units, rebalance(plan.units, "b", 0));
    assert.ok(s.total < s.before);
  });
});

describe("checkAmounts", () => {
  const units = [{ id: "a", name: "A", current: 100 }];
  it("accepts budgets for known campaigns and refuses anything else", () => {
    assert.deepEqual(checkAmounts(units, { a: 0 }), { a: 0 });
    for (const bad of [{ a: -1 }, { a: "50" }, { a: null }, { a: 1000 }, { other: 5 }, { a: Infinity }]) assert.throws(() => checkAmounts(units, bad));
  });
});

describe("planner input by customers", () => {
  it("weighs conversions by what they turn into, and keeps the campaign asked for", async () => {
    const { plannerInput } = await import("../lib/planner-input.mjs");
    const row = (campaignId, spend, conversions) => ({ date: "2026-12-01", provider: "meta", accountId: "a", campaignId, campaignName: campaignId, spend, conversions, revenue: 0 });
    const args = { rows: [row("x", 30, 10), row("y", 20, 2), row("z", 5, 1), row("new", 9, 1)], startDate: "2026-12-01", endDate: "2026-12-01", valuePerConversion: { "meta:a:x": 1, "meta:a:y": 50, "meta:a:z": 9 } };
    const input = plannerInput(args);
    assert.deepEqual(input.units.map(u => [u.campaignId, u.revenue[0]]), [["x", 10], ["y", 100], ["z", 9]]);
    assert.equal(input.target, "customers");
    assert.match(input.fixed[0].reason, /no known customers/);
    assert.deepEqual(plannerInput({ ...args, maxUnits: 2, include: "meta:a:z" }).units.map(u => u.campaignId), ["x", "z"]);
  });
});
