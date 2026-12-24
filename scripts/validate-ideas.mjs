// Does the payback table find the truth? The samples are generated from known costs per customer, so the answer is known.
import { DEMO_BUSINESSES } from "../lib/demo-core.mjs";
import { SAMPLES, demoIdeas } from "../lib/demo-ideas.mjs";
import { ideaIn } from "../lib/idea-id-core.mjs";
import { ideaPayback, spendByIdea } from "../lib/ideas-core.mjs";

const RUNS = Number(process.argv[2] ?? 200), asOf = "2026-12-23", endDate = "2026-12-22";
const median = l => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
console.log("| Business | idea-runs | cost per customer, estimated ÷ true (all runs together) | true payback inside the range | verdicts given | of those, wrong side of the bar | spend adds up, worst error |\n|---|---|---|---|---|---|---|");
for (const business of Object.keys(DEMO_BUSINESSES)) {
  const inputs = DEMO_BUSINESSES[business].economics, { ideas, ads } = SAMPLES[business];
  // Ideas with an ad whose link lost its ID are left out: their customers arrive as unknown, which the page reports.
  const whole = Object.keys(ideas).filter(id => !Object.values(ads).flat().some(a => a[0] === id && a[2] !== "linked"));
  const cases = [], perCustomer = []; let worst = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const d = demoIdeas(business, asOf, { seed: seed * 7919 });
    const t = ideaPayback({ spend: spendByIdea(d.campaignRows, d.adRows, ideaIn), payments: d.payments, endDate, inputs });
    worst = Math.max(worst, Math.abs(t.totals.totalSpend - d.campaignRows.filter(r => r.date >= t.start).reduce((s, r) => s + r.spend, 0)));
    for (const r of t.ideas) if (whole.includes(r.ideaId) && r.payback != null) { cases.push({ ...r, cost: ideas[r.ideaId][1] }); if (r.customers) perCustomer.push(r.margin, r.customers); }
  }
  const margin = perCustomer.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0) / perCustomer.filter((_, i) => i % 2).reduce((a, b) => a + b, 0);
  const goal = ideaPayback({ spend: [], payments: [], endDate, inputs }).goal;
  const inside = cases.filter(c => { const truth = margin / c.cost; return truth >= c.low && (c.high == null || truth <= c.high); }).length;
  const told = cases.filter(c => c.verdict === "within" || c.verdict === "above");
  const wrong = told.filter(c => (margin / c.cost > goal) !== (c.verdict === "within")).length;
  const customers = cases.reduce((s, c) => s + c.customers, 0), expected = cases.reduce((s, c) => s + c.spend / c.cost, 0);
  console.log(`| ${DEMO_BUSINESSES[business].label} | ${cases.length} | ${(expected / customers).toFixed(2)} | ${((100 * inside) / cases.length).toFixed(0)}% | ${((100 * told.length) / cases.length).toFixed(0)}% | ${((100 * wrong) / Math.max(1, told.length)).toFixed(1)}% | ${worst.toFixed(2)} |`);
}
