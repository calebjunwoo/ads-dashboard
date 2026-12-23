#!/usr/bin/env node
// Runs the budget planner on the three sample businesses at many end dates and scores it against the
// curves the samples were generated from. Usage: node scripts/validate-planner.mjs [plans] [first date] [days apart]
import { DEMO_BUSINESSES, DEMO_FUNNELS, demoFinalRows, demoOutcomes, demoReportedRows, demoSnapshots, demoStoreRows } from "../lib/demo-core.mjs";
import { customerEconomics, customerValue } from "../lib/economics-core.mjs";
import { learnCurves, settleRows } from "../lib/maturity-core.mjs";
import { allocate, planBudget } from "../lib/planner-core.mjs";
import { plannerInput } from "../lib/planner-input.mjs";

const STORE_SHARE = 0.7; // demoStoreRows records about 70% of platform revenue
// base daily spend, value per unit of spend at that spend, saturation h, share still working after wear-out
const TRUTH = {
  store: { "Brand Search": [60, 9.5, 6, 1], "Generic Search · Running shoes": [180, 2.6, 2.5, 1], "Performance Max · All products": [260, 3.1, 2.5, 1], "Display Remarketing": [45, 1.4, 2.5, 1],
    "Advantage+ Shopping · Prospecting": [320, 2.4, 2.5, 1], "Retargeting · 30-day visitors": [90, 4.2, 2.5, 1], "UGC creative test · Q4": [210, 2.2, 2.5, 0.45] },
};
for (const b of ["app", "saas"]) {
  const worth = customerValue(DEMO_BUSINESSES[b].economics);
  TRUTH[b] = Object.fromEntries(DEMO_FUNNELS[b].map(([, , name, base, cost, , , shape, q, c]) => [name, [base, (worth * (b === "saas" ? q * c : c)) / cost, shape === "capped" ? 6 : 2.5, shape === "fatigue" ? 0.5 : shape === "broken" ? 0 : 1]]));
}

const runs = Number(process.argv[2] ?? 24), first = process.argv[3] ?? "2027-01-01", step = Number(process.argv[4] ?? 11);
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
console.log(`${runs} plans per business on 180 days of sample data, end dates ${step} days apart from ${first}\n`);
console.log("| Business | plans that moved budget | of those, lost money | true weekly gain, median | share of the best possible gain | true gain inside the range | predicted ÷ true, median | next-unit return, estimated ÷ true (middle half) |\n|---|---|---|---|---|---|---|---|");
for (const business of ["store", "app", "saas"]) {
  const plans = [], ratios = [];
  for (let i = 0; i < runs; i++) {
    const end = shift(first, i * step), asOf = shift(end, 1), start = shift(end, -179);
    const rows = settleRows(demoReportedRows(business, asOf), learnCurves(demoSnapshots(business, asOf)), asOf);
    const value = business === "store" ? null : customerEconomics({ rows, outcomes: demoOutcomes(business, asOf), endDate: end, inputs: DEMO_BUSINESSES[business].economics }).valuePerConversion;
    const input = plannerInput({ rows, store: business === "store" ? demoStoreRows(end, 180).filter(r => r.kind === "shopify") : [], startDate: start, endDate: end, valuePerConversion: value });
    const plan = planBudget({ units: input.units, calibration: input.calibration, startWeekday: input.startWeekday });
    if (!plan.ok) continue;
    const share = business === "store" ? STORE_SHARE : 1;
    const curves = plan.units.map(u => { const [base, r, h, left] = TRUTH[business][u.name]; return { weight: r * (1 + h) * base * share * left, half: h * base, decay: 0 }; });
    const f = (c, s) => (c.weight * s) / (s + c.half);
    const gain = xs => 7 * plan.units.reduce((s, u, j) => s + f(curves[j], xs[j]) - f(curves[j], u.current), 0);
    plan.units.forEach((u, j) => { if (!u.locked && curves[j].weight > 0) ratios.push(u.marginalNow / ((curves[j].weight * curves[j].half) / (u.current + curves[j].half) ** 2)); });
    const best = allocate([curves], plan.budget, plan.units.map(u => (u.locked ? { min: u.current, max: u.current } : { min: u.current * 0.7, max: u.current * 1.3 })));
    plans.push({ moved: plan.confident, gain: plan.gain, truth: gain(plan.units.map(u => u.recommended)), best: gain(best) });
  }
  const m = plans.filter(p => p.moved), q = p => [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length * p)].toFixed(2);
  console.log(`| ${DEMO_BUSINESSES[business].label} | ${m.length} of ${plans.length} | ${m.filter(p => p.truth < 0).length} | ${median(m.map(p => p.truth)).toFixed(0)} ${DEMO_BUSINESSES[business].settings.currency} | ${(100 * median(m.map(p => p.truth / p.best))).toFixed(0)}% | ${m.filter(p => p.truth >= p.gain.low && p.truth <= p.gain.high).length} of ${m.length} | ${median(m.map(p => p.gain.mid / p.truth)).toFixed(1)} | ${q(0.5)} (${q(0.25)} to ${q(0.75)}) |`);
}
