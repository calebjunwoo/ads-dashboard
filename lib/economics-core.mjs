// From ad results to money: what a customer is worth, what one may cost, and which campaigns pay.
import { campaignKey } from "./bridge-core.mjs";
import { shrinkRates } from "./stats-core.mjs";

const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const n = v => Number(v) || 0;
const unitOf = r => `${r.provider}:${r.accountId}:${r.campaignId}`;

export const MODELS = {
  store: { label: "D2C online store", noun: "order" },
  subscription: { label: "B2C subscription (app or service)", noun: "trial" },
  b2b: { label: "B2B SaaS", noun: "lead" },
};
const DEFAULTS = {
  store: {},
  subscription: { horizonMonths: 24, paybackMonths: 12, qualifyDays: 7, customerDays: 14 },
  b2b: { horizonMonths: 36, paybackMonths: 12, qualifyDays: 21, customerDays: 90 },
};

/** Checks the owner's inputs. Margin and churn are typed as percentages. */
export function validateEconomics(input) {
  const model = input.model;
  if (!Object.hasOwn(MODELS, model ?? "")) throw new Error("Choose a business type");
  const number = (key, label, lo, hi, fallback) => {
    const raw = input[key];
    if (raw === "" || raw == null) {
      if (fallback === undefined) throw new Error(`Enter ${label}`);
      return fallback;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`Enter ${label} between ${lo} and ${hi}`);
    return v;
  };
  const d = DEFAULTS[model];
  const out = { model, grossMargin: number("grossMargin", "the gross margin in percent", 1, 100) / 100, monthlyRevenue: null, monthlyChurn: null, horizonMonths: null, paybackMonths: null, qualifyDays: null, customerDays: null };
  if (model === "store") return out;
  out.monthlyRevenue = number("monthlyRevenue", "the monthly revenue per customer", 0.01, 1e9);
  out.monthlyChurn = number("monthlyChurn", "the monthly churn in percent", 0, 100) / 100;
  out.horizonMonths = Math.round(number("horizonMonths", "the months to count", 1, 120, d.horizonMonths));
  out.paybackMonths = number("paybackMonths", "the payback target in months", 1, 120, d.paybackMonths);
  out.qualifyDays = Math.round(number("qualifyDays", "the days to qualify", 0, 365, d.qualifyDays));
  out.customerDays = Math.round(number("customerDays", "the days to become a customer", 0, 365, d.customerDays));
  return out;
}

/** Gross margin from one customer over `months`, with a share `monthlyChurn` leaving each month. */
export function marginOver({ grossMargin, monthlyRevenue, monthlyChurn }, months) {
  const m = grossMargin * monthlyRevenue;
  return monthlyChurn > 0 ? (m * (1 - (1 - monthlyChurn) ** months)) / monthlyChurn : m * months;
}
export const customerValue = inputs => marginOver(inputs, inputs.horizonMonths);
/** The most a customer may cost if it has to pay back within the target. */
export const targetCost = inputs => marginOver(inputs, inputs.paybackMonths);

export function monthsToPayBack(cost, { grossMargin, monthlyRevenue, monthlyChurn }) {
  const m = grossMargin * monthlyRevenue;
  if (!(monthlyChurn > 0)) return cost / m;
  const left = 1 - (cost * monthlyChurn) / m;
  return left <= 0 ? Infinity : Math.log(left) / Math.log(1 - monthlyChurn);
}

const sumBy = (rows, key) => rows.reduce((t, r) => t + n(r[key]), 0);

/**
 * Cost per customer by campaign, for businesses whose ads bring trials or leads.
 *
 * `outcomes` are leads by the day they came in: { date, campaign, conversions, qualified, customers }.
 * Only leads old enough to have decided are counted. Rates are pulled toward the account's when a
 * campaign has few leads (see shrinkRates). For B2B the rate is qualified-per-lead times
 * customers-per-qualified, because the first step has far more data than the second.
 */
export function customerEconomics({ rows, outcomes, endDate, inputs, noun = MODELS[inputs.model].noun, money = v => v.toFixed(0) }) {
  const cohortEnd = shift(endDate, -inputs.customerDays);
  const qualifyEnd = shift(endDate, -inputs.qualifyDays);
  const campaigns = new Map();
  for (const r of rows) {
    if (r.date > endDate) continue;
    const k = campaignKey(r);
    if (!campaigns.has(k)) campaigns.set(k, { provider: r.provider, accountId: r.accountId, campaignId: r.campaignId, campaignName: r.campaignName, rows: [], leads: 0, customers: 0, qualified: 0, early: { leads: 0, qualified: 0 } });
    const c = campaigns.get(k);
    c.rows.push(r); c.campaignName = r.campaignName;
  }
  // Match on campaign ID first, then on a name that belongs to exactly one campaign.
  const clean = s => String(s).trim().toLowerCase();
  const byId = new Map(), byName = new Map();
  for (const c of campaigns.values()) {
    byId.set(clean(c.campaignId), c);
    byName.set(clean(c.campaignName), byName.has(clean(c.campaignName)) ? null : c);
  }
  const unmatched = new Set();
  let firstOutcome = null;
  for (const o of outcomes) {
    const idHits = [...campaigns.values()].filter(c => clean(c.campaignId) === clean(o.campaign)).length;
    const c = idHits === 1 ? byId.get(clean(o.campaign)) : byName.get(clean(o.campaign));
    if (!c) { unmatched.add(o.campaign); continue; }
    if (!firstOutcome || o.date < firstOutcome) firstOutcome = o.date;
    if (o.date <= cohortEnd) { c.leads += n(o.conversions); c.customers += n(o.customers); c.qualified += n(o.qualified); }
    if (o.date <= qualifyEnd) { c.early.leads += n(o.conversions); c.early.qualified += n(o.qualified); }
  }
  const all = [...campaigns.values()];
  const twoSteps = inputs.model === "b2b" && all.some(c => c.early.qualified > 0);
  const relative = r => (r.rate > 0 ? (r.high - r.rate) / 1.96 / r.rate : 0);
  let rates;
  if (twoSteps) {
    const q = shrinkRates(all.map(c => ({ successes: c.early.qualified, trials: c.early.leads })));
    const w = shrinkRates(all.map(c => ({ successes: Math.min(c.customers, c.qualified), trials: c.qualified })));
    rates = all.map((_, i) => {
      if (q[i].rate == null || w[i].rate == null) return { rate: null };
      const rate = q[i].rate * w[i].rate, spread = Math.hypot(relative(q[i]), relative(w[i]));
      return { rate, qualified: q[i].rate, low: rate * Math.exp(-1.96 * spread), high: Math.min(1, rate * Math.exp(1.96 * spread)) };
    });
  } else rates = shrinkRates(all.map(c => ({ successes: c.customers, trials: c.leads })));

  const value = customerValue(inputs), target = targetCost(inputs);
  const out = all.map((c, i) => {
    const cohort = c.rows.filter(r => r.date <= cohortEnd && (!firstOutcome || r.date >= firstOutcome));
    const spend = sumBy(cohort, "spend"), platform = sumBy(cohort, "conversions");
    const { rate, low, high, qualified = null } = rates[i];
    const known = c.leads > 0 && rate > 0 && spend > 0;
    const cac = known ? spend / (c.leads * rate) : null;
    const cacLow = known ? spend / (c.leads * high) : null, cacHigh = known && low > 0 ? spend / (c.leads * low) : null;
    return {
      provider: c.provider, accountId: c.accountId, campaignId: c.campaignId, campaignName: c.campaignName, unitId: unitOf(c),
      spend, leads: c.leads, platformConversions: platform, customers: c.customers,
      costPerConversion: c.leads ? spend / c.leads : null,
      qualifiedRate: qualified, costPerQualified: qualified && c.leads ? spend / (c.leads * qualified) : null,
      customerRate: c.leads ? rate : null, rateLow: low ?? null, rateHigh: high ?? null,
      cac, cacLow, cacHigh, payback: cac == null ? null : monthsToPayBack(cac, inputs), valueToCost: cac ? value / cac : null,
      verdict: cac == null ? "unknown" : cacLow > target ? "above" : cacHigh != null && cacHigh <= target ? "within" : "unclear",
    };
  }).filter(c => c.spend > 0).sort((a, b) => (a.cac ?? Infinity) - (b.cac ?? Infinity));

  const spend = sumBy(out.filter(c => c.leads), "spend"), leads = sumBy(out, "leads"), customers = sumBy(out, "customers");
  const blended = customers ? spend / customers : null;
  const average = leads ? spend / leads : null;
  const spanDays = new Set(rows.filter(r => r.date <= cohortEnd && (!firstOutcome || r.date >= firstOutcome)).map(r => r.date)).size;
  const findings = out.filter(c => c.verdict === "above" && average && c.costPerConversion < average).map(c => ({
    id: `weak_customers:${c.unitId}`, rule: "weak_customers", severity: "high", provider: c.provider, accountId: c.accountId, campaignId: c.campaignId, campaignName: c.campaignName, goal: "conversions",
    title: `Cheap ${noun}s that rarely become customers`,
    detail: `A ${noun} here costs ${money(c.costPerConversion)}, less than the account's ${money(average)}, but ${c.customers < 1
      ? `none of the ${Math.round(c.leads)} old enough to have decided became a customer. Even allowing for bad luck, a customer costs at least ${money(c.cacLow)}, above`
      : `only ${(c.customerRate * 100).toFixed(1)}% become customers. That makes ${money(c.cac)} per customer, and even the optimistic end of the range (${money(c.cacLow)}) is above`} the ${money(target)} that pays back in ${inputs.paybackMonths} months.`,
    evidence: [
      { label: `Cost per ${noun}`, recent: c.costPerConversion, baseline: average, format: "money2", baselineLabel: "account" },
      { label: `Share of ${noun}s that become customers`, recent: c.customerRate, baseline: leads ? customers / leads : null, format: "pct", baselineLabel: "account" },
      { label: c.customers < 1 ? "Cost per customer, at least" : "Cost per customer", recent: c.customers < 1 ? c.cacLow : c.cac, baseline: target, format: "money", baselineLabel: "target" },
    ],
    action: `Do not scale it on cost per ${noun}. Send the platform a deeper event to optimise for (a paid subscription, a qualified lead), or move its budget to the campaigns whose customers pay back.`,
    impact: Math.max(0, Math.round((c.spend - (c.leads * c.customerRate) * target) / Math.max(1, spanDays) * 7)),
    plan: { unitId: c.unitId, change: -0.3 }, days: Math.max(1, spanDays),
  }));

  return {
    cohortStart: firstOutcome, cohortEnd, value, target, twoSteps,
    totals: { spend, leads, customers, costPerConversion: average, customerRate: leads ? customers / leads : null, cac: blended, payback: blended == null ? null : monthsToPayBack(blended, inputs), valueToCost: blended ? value / blended : null },
    campaigns: out, unmatched: [...unmatched], findings,
    // What one platform-counted conversion is worth in gross margin; lets the planner compare campaigns on customers.
    valuePerConversion: Object.fromEntries(out.filter(c => c.leads && c.platformConversions).map(c => [c.unitId, (c.leads / c.platformConversions) * c.customerRate * value])),
  };
}

/** Margin after ads for a store: in total from what the store took, by campaign from platform claims scaled to it. */
export function storeEconomics({ rows, storeRevenue, inputs }) {
  const spend = sumBy(rows, "spend"), claimed = sumBy(rows, "revenue");
  const calibration = storeRevenue > 0 && claimed > 0 ? storeRevenue / claimed : 1;
  const breakEven = 1 / inputs.grossMargin;
  const taken = storeRevenue > 0 ? storeRevenue : claimed;
  const groups = new Map();
  for (const r of rows) {
    const k = campaignKey(r);
    const c = groups.get(k) ?? { provider: r.provider, accountId: r.accountId, campaignId: r.campaignId, campaignName: r.campaignName, unitId: unitOf(r), spend: 0, revenue: 0, conversions: 0 };
    c.spend += n(r.spend); c.revenue += n(r.revenue); c.conversions += n(r.conversions); c.campaignName = r.campaignName;
    groups.set(k, c);
  }
  const campaigns = [...groups.values()].filter(c => c.spend > 0 && c.revenue > 0).map(c => {
    const realRoas = (c.revenue / c.spend) * calibration;
    // Orders vary in size as well as number; assuming the two vary about equally, the relative error is √(2 ÷ orders).
    const spread = Math.exp(1.96 * Math.sqrt(2 / Math.max(c.conversions, 0.5)));
    return { ...c, platformRoas: c.revenue / c.spend, realRoas, contribution: c.revenue * calibration * inputs.grossMargin - c.spend, verdict: realRoas / spread > breakEven ? "within" : realRoas * spread < breakEven ? "above" : "unclear" };
  }).sort((a, b) => b.contribution - a.contribution);
  return { breakEven, calibration, spend, revenue: taken, mer: spend ? taken / spend : null, contribution: taken * inputs.grossMargin - spend, campaigns, withoutRevenue: [...groups.values()].filter(c => c.spend > 0 && !c.revenue).map(c => ({ campaignName: c.campaignName, provider: c.provider, spend: c.spend })) };
}
