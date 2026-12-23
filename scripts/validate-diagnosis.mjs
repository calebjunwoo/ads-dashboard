#!/usr/bin/env node
// Scores the diagnosis on simulated accounts where the truth is known: which campaigns really got worse,
// which only look like it. Compares judging by size alone, on numbers as reported, with the checks the
// app uses. Prints the tables in docs/diagnosis.md. Usage: node scripts/validate-diagnosis.mjs [accounts] [seed]
import { rng } from "../lib/demo-core.mjs";
import { diagnose } from "../lib/diagnosis-core.mjs";
import { judgeThrough, learnCurves, settleRows } from "../lib/maturity-core.mjs";

const accounts = Number(process.argv[2] ?? 400), random = rng(Number(process.argv[3] ?? 2026));
const END = "2026-12-20", AS_OF = "2026-12-21", DAYS = 120, CAMPAIGNS = 10;
const date = i => new Date(Date.parse(`${END}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
const gauss = () => Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random());
const poisson = mean => {
  if (mean > 50) return Math.max(0, Math.round(mean + Math.sqrt(mean) * gauss()));
  const limit = Math.exp(-mean); let k = 0, p = 1;
  do { k++; p *= random(); } while (p > limit);
  return k - 1;
};
// Google-like delay: 65% in after a day, the rest over about two weeks.
const arrived = age => (age >= 30 ? 1 : 1 - 0.35 * 0.78 ** (age - 1));
const BANDS = [["under 1 a day", 0, 1], ["1 to 5 a day", 1, 5], ["5 to 20 a day", 5, 20], ["over 20 a day", 20, Infinity]];
const band = v => BANDS.findIndex(([, lo, hi]) => v >= lo && v < hi);

function account(a) {
  const rows = [], truth = new Map(), daily = new Map();
  for (let c = 0; c < CAMPAIGNS; c++) {
    const volume = Math.min(60, Math.exp(1.1 + 1.3 * gauss())), aov = 60 + 60 * random(), cpa = 25 + 20 * random();
    const u = random(), kind = u < 0.08 ? "halved" : u < 0.12 ? "stopped" : "steady";
    const since = kind === "halved" ? 14 : 5; // days ago the problem began
    truth.set(`c${c}`, { kind, volume });
    let drift = 0;
    for (let i = DAYS - 1; i >= 0; i--) {
      drift = 0.95 * drift + 0.02 * gauss(); // slow, harmless wandering
      const x = 0.8 + 0.4 * random(), weekend = [0, 6].includes(new Date(`${date(i)}T00:00:00Z`).getUTCDay()) ? 0.85 : 1.06;
      let mean = volume * x * weekend * Math.exp(drift + 0.15 * gauss()); // days differ by more than chance
      if (i < since) mean *= kind === "halved" ? 0.5 : kind === "stopped" ? 0 : 1;
      const final = poisson(mean), age = i + 1;
      let seen = 0; for (let k = 0; k < final; k++) if (random() < arrived(age)) seen++;
      let revenue = 0; for (let k = 0; k < seen; k++) revenue += aov * Math.exp(0.5 * gauss() - 0.125);
      rows.push({ date: date(i), provider: "google", accountId: `${a}`, campaignId: `c${c}`, campaignName: `c${c}`, spend: volume * x * weekend * cpa, conversions: seen, revenue, clicks: Math.round(volume * x * weekend * 30), impressions: Math.round(volume * x * weekend * 900) });
      const t = daily.get(i) ?? { conversions: 0, revenue: 0 }; t.conversions += final; t.revenue += final * aov; daily.set(i, t);
    }
  }
  // What each of the last 40 daily syncs saw of the account's totals.
  const snapshots = [];
  for (let s = 0; s < 40; s++) for (let age = 1; age <= 30; age++) {
    const t = daily.get(s + age - 1);
    snapshots.push({ provider: "google", accountId: `${a}`, date: date(s + age - 1), observedOn: date(s - 1), conversions: t.conversions * arrived(age), revenue: t.revenue * arrived(age) });
  }
  return { rows, truth, snapshots };
}

const METHODS = {
  "Size of the drop only, numbers as reported": ({ rows }) => diagnose({ rows, endDate: END, thresholds: { minSpend: 1, falseAlarmShare: 1, enoughConversions: 0, stoppedChance: 0 } }),
  "Same, with late conversions estimated in": ({ rows, snapshots }) => { const c = learnCurves(snapshots); return diagnose({ rows: settleRows(rows, c, AS_OF), endDate: END, through: judgeThrough(c, AS_OF, END), thresholds: { minSpend: 1, falseAlarmShare: 1, enoughConversions: 0, stoppedChance: 0 } }); },
  "The app: also tested against chance": ({ rows, snapshots }) => { const c = learnCurves(snapshots); return diagnose({ rows: settleRows(rows, c, AS_OF), endDate: END, through: judgeThrough(c, AS_OF, END), thresholds: { minSpend: 1 } }); },
};
const score = Object.fromEntries(Object.keys(METHODS).map(m => [m, { alarms: 0, wrong: 0, steady: 0, found: BANDS.map(() => 0), missedWatching: 0, stopped: BANDS.map(() => 0) }]));
const planted = { halved: BANDS.map(() => 0), stopped: BANDS.map(() => 0) };
for (let a = 0; a < accounts; a++) {
  const sim = account(a);
  for (const { kind, volume } of sim.truth.values()) if (kind !== "steady") planted[kind][band(volume)]++;
  for (const [name, run] of Object.entries(METHODS)) {
    const s = score[name], out = run(sim);
    const flagged = new Set(out.findings.filter(f => ["efficiency_drop", "no_conversions"].includes(f.rule)).map(f => f.campaignId));
    for (const [id, { kind, volume }] of sim.truth) {
      if (kind === "steady") s.steady++;
      if (flagged.has(id)) { s.alarms++; if (kind === "steady") s.wrong++; else s[kind === "halved" ? "found" : "stopped"][band(volume)]++; }
      else if (kind === "halved" && out.watching.some(w => w.campaignId === id)) s.missedWatching++;
    }
  }
}
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "—");
console.log(`${accounts} simulated accounts of ${CAMPAIGNS} campaigns, one weekly check each. ${planted.halved.reduce((a, b) => a + b)} campaigns had their conversion rate halved 14 days ago, ${planted.stopped.reduce((a, b) => a + b)} stopped converting 5 days ago, the rest are steady.\n`);
console.log("| Method | Steady campaigns flagged | Of the drops reported, false |\n|---|---|---|");
for (const [name, s] of Object.entries(score)) console.log(`| ${name} | ${pct(s.wrong, s.steady)} | ${pct(s.wrong, s.alarms)} |`);
for (const [label, kind, key] of [["Halved conversion rate found, by usual conversions", "halved", "found"], ["Stopped conversions found after 5 days", "stopped", "stopped"]]) {
  console.log(`\n| ${label} | ${BANDS.map(b => b[0]).join(" | ")} |\n|---|${BANDS.map(() => "---|").join("")}`);
  for (const [name, s] of Object.entries(score)) console.log(`| ${name} | ${s[key].map((v, i) => pct(v, planted[kind][i])).join(" | ")} |`);
}
const app = score[Object.keys(METHODS)[2]];
console.log(`\nOf the halved campaigns the app did not report, ${pct(app.missedWatching, planted.halved.reduce((a, b) => a + b) - app.found.reduce((a, b) => a + b))} were listed under "Too early to tell".`);
