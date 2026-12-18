#!/usr/bin/env node
// Runs the budget planner on the sample data at many end dates and scores each recommendation
// against the curves the sample was generated from. Sample data only; see README.
import { demoRows, demoStoreRows } from "../lib/overview-core.mjs";
import { allocate, planBudget } from "../lib/planner-core.mjs";
import { plannerInput } from "../lib/planner-input.mjs";

// base daily spend, ROAS at that spend, saturation h — the values demoRows uses
const TRUTH = {
  "Brand Search": [60, 9.5, 6], "Generic Search · Running shoes": [180, 2.6, 2.5], "Performance Max · All products": [260, 3.1, 2.5],
  "Advantage+ Shopping · Prospecting": [320, 2.4, 2.5], "Retargeting · 30-day visitors": [90, 4.2, 2.5], "UGC creative test · Q4": [140, 2.2, 2.5],
};
const STORE_SHARE = 0.7; // demoStoreRows records about 70% of platform revenue

const runs = Number(process.argv[2] ?? 24);
const first = process.argv[3] ?? "2027-01-01"; // the 3 for INFLATE was chosen on the default dates; pass another start to check it elsewhere
const step = Number(process.argv[4] ?? 11);
const rows = [];
for (let i = 0; i < runs; i++) {
  const end = new Date(Date.parse(`${first}T00:00:00Z`) + i * step * 86_400_000).toISOString().slice(0, 10);
  const start = new Date(Date.parse(`${end}T00:00:00Z`) - 179 * 86_400_000).toISOString().slice(0, 10);
  const input = plannerInput({ rows: demoRows(end, 180), store: demoStoreRows(end, 180).filter(r => r.kind === "shopify"), startDate: start, endDate: end });
  const plan = planBudget({ units: input.units, calibration: input.calibration, startWeekday: input.startWeekday, nBoot: 20 });
  if (!plan.ok) continue;
  const trueGain = which => plan.units.reduce((sum, u) => {
    const [base, roas, h] = TRUTH[u.name];
    const fatigue = u.name.startsWith("UGC") ? 0.45 : 1; // the sample's creative has worn out by the end of each window
    const f = s => roas * base * (s / base) * (1 + h) / (s / base + h) * fatigue;
    return sum + 7 * STORE_SHARE * (f(u[which]) - f(u.current));
  }, 0);
  // Best achievable with the true curves under the same limits (locked units fixed, others within ±30%).
  const trueCurves = plan.units.map(u => {
    const [base, roas, h] = TRUTH[u.name];
    const fatigue = u.name.startsWith("UGC") ? 0.45 : 1;
    return { weight: roas * (1 + h) * base * STORE_SHARE * fatigue, half: h * base, decay: 0 };
  });
  const best = allocate([trueCurves], plan.budget, plan.units.map(u => (u.locked ? { min: u.current, max: u.current } : { min: u.current * 0.7, max: u.current * 1.3 })));
  const oracle = plan.units.reduce((s, u, j) => s + 7 * (trueCurves[j].weight * (best[j] / (best[j] + trueCurves[j].half) - u.current / (u.current + trueCurves[j].half))), 0);
  rows.push({ end, oracle, confident: plan.confident, predicted: plan.gain.mid, low: plan.gain.low, high: plan.gain.high, wouldBe: trueGain("wouldBe"), actual: trueGain("recommended") });
}
const moved = rows.filter(r => r.confident);
const held = rows.filter(r => !r.confident);
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
console.log(`${rows.length} plans on 180 days of sample data, end dates ${step} days apart from ${first}\n`);
console.log("| | plans | true weekly gain, median | share of the best possible gain, median | plans that lost money | true gain inside the predicted range | predicted ÷ true, median |");
console.log("|---|---|---|---|---|---|---|");
console.log(`| budget moved | ${moved.length} | ${median(moved.map(r => r.actual)).toFixed(0)} | ${(100 * median(moved.map(r => r.actual / r.oracle))).toFixed(0)}% | ${moved.filter(r => r.actual < 0).length} | ${moved.filter(r => r.actual >= r.low && r.actual <= r.high).length} of ${moved.length} | ${median(moved.map(r => r.predicted / r.actual)).toFixed(1)} |`);
if (held.length) console.log(`| held (range included a loss) | ${held.length} | ${median(held.map(r => r.wouldBe)).toFixed(0)} if moved anyway | — | ${held.filter(r => r.wouldBe < 0).length} would have | — | — |`);
