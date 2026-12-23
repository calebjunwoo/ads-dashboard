import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diagnose as run, DEFAULT_THRESHOLDS } from "../lib/diagnosis-core.mjs";
import { demoRows } from "../lib/demo-core.mjs";
import { learnCurves, settleRows, judgeThrough } from "../lib/maturity-core.mjs";

const diagnose = input => run(input).findings;

const END = "2026-12-14";
function days(n, fn, campaign = {}) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = new Date(Date.parse(`${END}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, provider: "meta", accountId: "a", campaignId: "c1", campaignName: "Campaign", spend: 100, revenue: 300, conversions: 3, clicks: 100, impressions: 10000, ...campaign, ...fn(i) });
  }
  return out;
}
const rules = findings => findings.map(f => f.rule);

describe("diagnose", () => {
  it("flags nothing on steady campaigns", () => {
    assert.deepEqual(diagnose({ rows: days(35, () => ({})), endDate: END }), []);
  });

  it("flags a ROAS drop in the last 7 days against the 28 before, with the money at stake", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { revenue: 150 } : {})), endDate: END });
    assert.deepEqual(rules(f), ["efficiency_drop"]);
    assert.equal(f[0].severity, "high"); // ROAS 3.0 → 1.5
    assert.equal(f[0].campaignId, "c1");
    assert.ok(f[0].impact > 0);
    assert.match(f[0].action, /budget|pause|creative/i);
  });

  it("uses CPA instead of ROAS for campaigns without revenue", () => {
    const f = diagnose({ rows: days(35, i => ({ revenue: 0, conversions: i < 7 ? 1.5 : 3 })), endDate: END });
    assert.deepEqual(rules(f), ["efficiency_drop"]);
    assert.match(f[0].title, /cost per conversion/i);
  });

  it("ignores small campaigns below the minimum spend", () => {
    const f = diagnose({ rows: days(35, i => ({ spend: 5, revenue: i < 7 ? 2 : 15 })), endDate: END });
    assert.deepEqual(f, []);
  });

  it("flags spend with no conversions", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { conversions: 0, revenue: 0 } : {})), endDate: END });
    assert.ok(rules(f).includes("no_conversions"));
  });

  it("flags falling click-through as possible creative fatigue on Meta", () => {
    const f = diagnose({ rows: days(35, i => (i < 7 ? { clicks: 60, revenue: 220 } : {})), endDate: END });
    assert.ok(rules(f).includes("ctr_decline"));
  });

  it("flags a flat-spending campaign that beats the account as possibly budget-limited", () => {
    const rows = [
      ...days(35, i => ({ spend: 50, revenue: 500, conversions: 5 }), { provider: "google", campaignId: "b", campaignName: "Brand" }),
      ...days(35, i => ({ spend: 200 + (i % 3) * 40, revenue: 400 }), { provider: "google", campaignId: "g", campaignName: "Generic" }),
    ];
    const f = diagnose({ rows, endDate: END });
    const hit = f.find(x => x.rule === "budget_limited");
    assert.equal(hit?.campaignId, "b");
  });

  it("flags month-to-date pacing against a monthly budget", () => {
    const f = diagnose({ rows: days(35, () => ({ spend: 500 })), endDate: END, settings: { monthlyBudget: 10000 } });
    const pacing = f.find(x => x.rule === "pacing");
    assert.ok(pacing);
    assert.match(pacing.title, /over/i); // 14 days × 500 = 7000, heading for ~15,500
  });

  it("flags a change in how much revenue the platforms claim against the store", () => {
    const store = days(35, () => ({})).map(d => ({ date: d.date, orders: 3, revenue: 300, sessions: 0, source: "shopify" }));
    const rows = days(35, i => (i < 7 ? { revenue: 700 } : { revenue: 300 }));
    const f = diagnose({ rows, store, endDate: END });
    assert.ok(rules(f).includes("tracking_gap"));
  });

  it("orders findings by severity, then by money at stake", () => {
    const f = diagnose({ rows: [
      ...days(35, i => (i < 7 ? { revenue: 220 } : {}), { campaignId: "small" }),
      ...days(35, i => (i < 7 ? { revenue: 120 } : {}), { campaignId: "big" }),
    ], endDate: END });
    assert.equal(f[0].campaignId, "big");
  });

  it("finds the problems planted in the demo data", () => {
    const f = diagnose({ rows: demoRows(END, 60), store: [], endDate: END });
    const by = r => f.filter(x => x.rule === r).map(x => x.campaignName);
    assert.ok(by("efficiency_drop").some(n => /UGC/.test(n)) || by("ctr_decline").some(n => /UGC/.test(n)));
    assert.ok(by("budget_limited").some(n => /Brand Search/.test(n)));
    assert.equal(DEFAULT_THRESHOLDS.minSpend > 0, true);
  });
});

describe("money in the text", () => {
  it("uses the formatter it is given", () => {
    const money = v => `A$${Math.round(v).toLocaleString("en")}`;
    const f = diagnose({ rows: days(35, () => ({ spend: 500 })), endDate: END, settings: { monthlyBudget: 10000 }, money });
    const pacing = f.find(x => x.rule === "pacing");
    assert.match(pacing.detail, /A\$7,000/);
    assert.match(pacing.action, /A\$/);
  });
});

describe("ROAS drop explanation", () => {
  it("names the part of the funnel that moved and shows CPC, conversion rate and revenue per conversion", () => {
    // Conversion rate halves (3% → 1.5%) while clicks and order value hold.
    const f = diagnose({ rows: days(35, i => (i < 7 ? { revenue: 150, conversions: 1.5 } : {})), endDate: END });
    const drop = f.find(x => x.rule === "efficiency_drop");
    assert.match(drop.detail, /conversion rate/i);
    assert.deepEqual(drop.evidence.map(e => e.label).filter(l => /click|rate|per conversion/i.test(l)), ["Cost per click", "Conversion rate", "Revenue per conversion"]);
  });

  it("blames dearer clicks when the cost per click is what changed", () => {
    // Spend rises with the same clicks, conversions and revenue: CPC 1.00 → 2.00.
    const f = diagnose({ rows: days(35, i => (i < 7 ? { spend: 200 } : {})), endDate: END });
    const drop = f.find(x => x.rule === "efficiency_drop");
    assert.match(drop.detail, /cost per click/i);
  });
});

describe("telling a drop from bad luck", () => {
  const half = scale => days(35, i => ({ conversions: (i < 7 ? 0.5 : 1) * scale, revenue: (i < 7 ? 50 : 100) * scale }));
  it("reports the same drop as a finding on many conversions and as something to watch on few", () => {
    const many = run({ rows: half(10), endDate: END });
    assert.equal(many.findings[0].rule, "efficiency_drop");
    assert.match(many.findings[0].detail, /between \d+% and \d+%/);
    const few = run({ rows: half(0.3), endDate: END });
    assert.deepEqual(few.findings, []);
    assert.equal(few.watching.length, 1);
    assert.match(few.watching[0].text, /by chance/);
    assert.equal(few.watching[0].campaignName, "Campaign");
  });
  it("asks for more evidence when many campaigns are checked at once", () => {
    const slump = days(35, i => ({ conversions: i < 7 ? 1.6 : 2.6, revenue: i < 7 ? 160 : 260 }), { campaignId: "x", campaignName: "X" });
    const alone = run({ rows: slump, endDate: END });
    const steady = Array.from({ length: 60 }, (_, k) => days(35, () => ({ conversions: 2.6, revenue: 260 }), { campaignId: `s${k}` })).flat();
    const crowd = run({ rows: [...slump, ...steady], endDate: END });
    assert.equal(alone.findings.length, 1);
    assert.equal(crowd.findings.length, 0);
    assert.deepEqual(crowd.watching.map(w => w.campaignId), ["x"]);
  });
});

describe("conversions still arriving", () => {
  const curves = learnCurves([]);
  const asOf = new Date(Date.parse(`${END}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const reported = days(35, i => { const c = curves.google.conversions[i + 1]; return { conversions: 20 * c, revenue: 2000 * c }; }, { provider: "google" });
  it("does not mistake them for a drop", () => {
    const slow = { ...curves, google: { ...curves.google, conversions: curves.google.conversions.map((c, a) => (a >= 14 ? 1 : 0.3 + 0.05 * a)) } };
    slow.google.revenue = slow.google.conversions;
    const rows = days(35, i => { const c = slow.google.conversions[i + 1] ?? 1; return { conversions: 20 * c, revenue: 2000 * c }; }, { provider: "google" });
    assert.ok(diagnose({ rows, endDate: END }).some(f => f.rule === "efficiency_drop")); // taken at face value, it looks like one
    const out = run({ rows: settleRows(rows, slow, asOf), endDate: END, through: judgeThrough(slow, asOf, END) });
    assert.deepEqual(out.findings, []);
    assert.deepEqual(out.watching, []);
  });
  it("still notices within days when conversions stop altogether", () => {
    const broken = reported.map((r, k) => (k >= reported.length - 3 ? { ...r, conversions: 0, revenue: 0 } : r));
    const f = diagnose({ rows: settleRows(broken, curves, asOf), endDate: END, through: judgeThrough(curves, asOf, END) });
    const hit = f.find(x => x.rule === "no_conversions");
    assert.match(hit.title, /3 days/);
    assert.equal(hit.severity, "high");
  });
});

describe("campaigns without revenue", () => {
  it("explain a dearer conversion by click cost and conversion rate, and never mention ROAS", () => {
    const f = diagnose({ rows: days(35, i => ({ revenue: 0, conversions: i < 7 ? 1.5 : 3 })), endDate: END });
    assert.match(f[0].detail, /Main cause: a lower conversion rate/);
    assert.ok(!/ROAS|\u00d7/.test(JSON.stringify(f)));
    assert.deepEqual(f[0].evidence.map(e => e.label), ["Cost per conversion", "Spend per day", "Conversions per day", "Cost per click", "Conversion rate"]);
  });
});

describe("budget shift", () => {
  it("is named as the cause when the campaigns themselves held up", () => {
    const strong = days(35, i => { const s = i < 7 ? 100 : 400; return { spend: s, revenue: s * 5, conversions: s / 20, clicks: s, impressions: s * 100 }; }, { campaignId: "strong", campaignName: "Strong" });
    const weak = days(35, i => { const s = i < 7 ? 400 : 100; return { spend: s, revenue: s * 1.5, conversions: s / 40, clicks: s, impressions: s * 100 }; }, { campaignId: "weak", campaignName: "Weak" });
    const f = diagnose({ rows: [...strong, ...weak], endDate: END });
    assert.deepEqual(rules(f).filter(r => r !== "budget_limited"), ["budget_shift"]);
    assert.match(f[0].detail, /Weak/);
    assert.match(f[0].detail, /20% to 80%/);
  });
});

describe("from finding to plan", () => {
  it("carries the campaign and a starting change for the planner", () => {
    const drop = diagnose({ rows: days(35, i => (i < 7 ? { revenue: 150 } : {})), endDate: END })[0];
    assert.deepEqual(drop.plan, { unitId: "meta:a:c1", change: -0.3 });
  });
});

describe("campaigns with few conversions", () => {
  const leads = (n, fn) => days(n, fn, { revenue: 0, clicks: 40 });
  it("are compared over more days, and say so", () => {
    // One lead a day falls to 0.4: seven days could never settle it, four weeks can.
    const f = diagnose({ rows: leads(120, i => ({ conversions: i < 28 ? 0.4 : 1 })), endDate: END });
    assert.equal(f[0].rule, "efficiency_drop");
    assert.equal(f[0].days, 28);
    assert.match(f[0].detail, /last 28 days/);
  });
  it("use a week when a week is enough, or when there is no longer history", () => {
    assert.equal(diagnose({ rows: days(120, i => (i < 7 ? { revenue: 120, conversions: 1.2 } : {})), endDate: END })[0].days, 7);
    const short = run({ rows: leads(36, i => ({ conversions: i < 7 ? 0.2 : 1 })), endDate: END });
    assert.equal((short.findings[0] ?? short.watching[0]).days, 7);
  });
  it("still show a form that broke nine days ago", () => {
    const f = diagnose({ rows: leads(120, i => ({ conversions: i < 9 ? 0 : 1 })), endDate: END });
    const hit = f.find(x => x.rule === "no_conversions");
    assert.match(hit.title, /9 days/);
    assert.ok(!f.some(x => x.rule === "efficiency_drop"));
  });
});
