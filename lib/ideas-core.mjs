// Payback by idea: what new customers earned in their first 60 days, against what the ads that brought them cost.
import { marginOver, targetCost } from "./economics-core.mjs";

const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysApart = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
export const WINDOW_DAYS = 60;
export const TOLERANCE = 0.01; // months that agree within 1% are called matching

/**
 * Spend per day and idea. The campaign totals are the truth; single ads say how to split them. What a campaign
 * spent beyond its listed ads (ads the API no longer returns, formats without ads) goes by the ID in the
 * campaign's own name, or to unknown. `traced` says the link is known to carry the ID, so its customers can be
 * recognised when they pay. The result always adds up to the campaign totals, to the cent.
 */
export function spendByIdea(campaignRows, adRows, ideaOfCampaign) {
  const listed = new Map(), out = [];
  const key = r => `${r.provider}|${r.accountId}|${r.campaignId}|${r.date}`;
  const days = new Set(campaignRows.map(key));
  for (const a of adRows) {
    if (!days.has(key(a))) continue; // no campaign total for that day to split
    listed.set(key(a), (listed.get(key(a)) ?? 0) + a.spend);
    if (a.spend) out.push({ date: a.date, provider: a.provider, ideaId: a.ideaId, spend: a.spend, traced: a.status === "linked" || a.status === "link_only" });
  }
  for (const c of campaignRows) {
    const rest = c.spend - (listed.get(key(c)) ?? 0);
    if (Math.abs(rest) >= 0.005) out.push({ date: c.date, provider: c.provider, ideaId: ideaOfCampaign(c.campaignName), spend: rest, traced: false });
  }
  return out;
}

/** Groups payments into customers. A customer belongs to the idea on their first payment and never moves. */
export function customersFrom(payments, windowDays = WINDOW_DAYS) {
  const groups = new Map();
  for (const p of payments) {
    const k = `${p.source}|${p.customer}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const out = [];
  for (const list of groups.values()) {
    const paid = list.filter(p => p.amount > 0).sort((a, b) => a.date.localeCompare(b.date) || (a.ideaId ? 0 : 1) - (b.ideaId ? 0 : 1));
    if (!paid.length) continue;
    const first = paid[0];
    out.push({ firstPaid: first.date, ideaId: first.ideaId, returning: first.isNew === false, revenue: sum(list.filter(p => p.date >= first.date && daysApart(first.date, p.date) < windowDays), p => p.amount) });
  }
  return out;
}

/**
 * What payback a healthy idea shows after the window. A store has to have its money back: 1. A subscription earns
 * over months, so the bar is what a customer who pays back exactly on target would have returned by then.
 */
export function paybackGoal(inputs, windowDays = WINDOW_DAYS) {
  if (inputs.model === "store") return 1;
  return Math.min(1, marginOver(inputs, Math.min(inputs.paybackMonths, Math.ceil(windowDays / 30.5))) / targetCost(inputs));
}

/**
 * One row per idea.
 *
 * Spend and customers are matched over the same days, and only days old enough for every customer to have had the
 * full window. A lead takes a while to pay, so a customer is dated back by `lag` days: half the longest wait set
 * under Connections, none for a store.
 */
export function ideaPayback({ spend, payments, names = {}, endDate, inputs, windowDays = WINDOW_DAYS }) {
  const lag = inputs.model === "store" ? 0 : Math.round((inputs.customerDays ?? 0) / 2);
  const goal = paybackGoal(inputs, windowDays);
  const inRange = spend.filter(s => s.date <= endDate), paid = payments.filter(p => p.date <= endDate);
  const min = list => list.reduce((m, x) => (!m || x.date < m ? x.date : m), null);
  const firstSpend = min(inRange), firstPayment = min(paid);
  // Before payments were recorded, spend has no customers to show for it; counting it would only make ideas look worse.
  const start = firstSpend && firstPayment ? [firstSpend, shift(firstPayment, -lag)].sort().at(-1) : firstSpend;
  const matureEnd = shift(endDate, -(windowDays - 1) - lag);
  const customers = customersFrom(paid, windowDays).map(c => ({ ...c, day: shift(c.firstPaid, -lag), margin: c.revenue * inputs.grossMargin }));
  const fresh = customers.filter(c => !c.returning && start && c.day >= start);
  const typical = fresh.length ? sum(fresh, c => c.margin) / fresh.length : 0;

  const row = ideaId => {
    const s = inRange.filter(x => x.ideaId === ideaId && start && x.date >= start), c = fresh.filter(x => x.ideaId === ideaId);
    const oldSpend = sum(s.filter(x => x.date <= matureEnd), x => x.spend), old = c.filter(x => x.day <= matureEnd);
    const untraced = oldSpend > 0 ? sum(s.filter(x => x.date <= matureEnd && !x.traced), x => x.spend) / oldSpend : 0;
    const margin = sum(old, x => x.margin), all = sum(s, x => x.spend), marginSoFar = sum(c, x => x.margin);
    const known = ideaId !== null && oldSpend > 0;
    const payback = known ? margin / oldSpend : null;
    // Customers arrive by chance and differ in size; for such a sum the relative error is √Σm² ÷ Σm.
    const error = margin > 0 ? Math.sqrt(sum(old, x => x.margin ** 2)) / margin : null;
    const low = known ? (error == null ? 0 : payback * Math.exp(-1.96 * error)) : null;
    // With no customers at all, up to three could still be bad luck (the rule of three).
    const high = known ? (error == null ? (typical ? (3 * typical) / oldSpend : null) : payback * Math.exp(1.96 * error)) : null;
    return {
      ideaId, name: ideaId ? names[ideaId] ?? null : null, totalSpend: all, spend: oldSpend, customers: old.length, margin, payback, low, high,
      untraced, costPerCustomer: known && old.length ? oldSpend / old.length : null, customersSoFar: c.length, paybackSoFar: ideaId !== null && all > 0 ? marginSoFar / all : null,
      // Spend whose link lost the ID brings customers nobody can credit, so payback is a floor. An idea is only called
      // behind if it would be even with that spend taken out; otherwise the link has to be fixed first.
      verdict: ideaId === null ? "unknown" : !known ? "early" : low > goal ? "within" : high == null || high >= goal ? "unclear" : untraced < 1 && high / (1 - untraced) < goal ? "above" : "untraced",
    };
  };
  const ids = new Set([...inRange.map(s => s.ideaId), ...fresh.map(c => c.ideaId)].filter(Boolean));
  const ideas = [...ids].map(row).filter(r => r.totalSpend > 0 || r.customersSoFar > 0)
    .sort((a, b) => (b.payback ?? -1) - (a.payback ?? -1) || b.totalSpend - a.totalSpend);
  const unknown = row(null);
  const everything = [...ideas, unknown];
  return {
    start, matureEnd, windowDays, lag, goal, ideas, unknown, returning: customers.length - customers.filter(c => !c.returning).length,
    totals: { totalSpend: sum(everything, r => r.totalSpend), spend: sum(everything, r => r.spend), customers: sum(everything, r => r.customers), customersSoFar: sum(everything, r => r.customersSoFar), margin: sum(everything, r => r.margin) },
    // Shares over the whole period, for judging how far the table can be trusted.
    spendWithId: sum(everything, r => r.totalSpend) ? 1 - unknown.totalSpend / sum(everything, r => r.totalSpend) : null,
    customersWithId: fresh.length ? 1 - unknown.customersSoFar / fresh.length : null,
  };
}

/** Difference of `ours` from `theirs`; null when there is nothing to compare with. */
function compare(ours, theirs) {
  if (theirs == null) return { theirs: null, difference: null, share: null, matches: null };
  const difference = ours - theirs, share = theirs ? difference / theirs : ours ? Infinity : 0;
  return { theirs, difference, share, matches: Math.abs(share) <= TOLERANCE };
}

/**
 * Month by month, in each account's own currency: this app's totals against what someone read off the platform or
 * the payment provider, and payments against the store. Nothing is converted, so exchange rates cannot hide or
 * cause a difference. Only months that have ended and that the data covers in full are listed.
 */
export function reconcile({ campaignRows, adRows, payments, storeRows = [], typed = [], endDate, months = 3 }) {
  const month = d => d.slice(0, 7);
  const typedAt = (m, kind, account) => typed.find(t => month(t.month) === m && t.kind === kind && t.accountId === account)?.amount ?? null;
  const list = [];
  let end = `${endDate.slice(0, 8)}01`;
  if (month(shift(endDate, 1)) !== month(endDate)) end = shift(endDate, 1); // the last day of a month: that month has ended
  for (let i = 0; i < months; i++) { const last = shift(end, -1); list.push(month(last)); end = `${month(last)}-01`; }
  const first = rows => rows.reduce((m, r) => (!m || r.date < m ? r.date : m), null);
  const covered = (rows, m) => { const f = first(rows); return f && f <= `${m}-01`; };
  const by = (rows, k) => { const out = new Map(); for (const r of rows) { if (!out.has(k(r))) out.set(k(r), []); out.get(k(r)).push(r); } return out; };
  const total = (rows, m, field) => sum(rows.filter(r => month(r.date) === m), r => r[field]);

  const ads = [...by(campaignRows, r => `${r.provider}|${r.accountId}`)].flatMap(([k, rows]) => {
    const [kind, accountId] = k.split("|");
    const single = adRows.filter(a => a.provider === kind && a.accountId === accountId);
    return list.filter(m => covered(rows, m)).map(m => {
      const ours = total(rows, m, "spend");
      return { month: m, kind, accountId, currency: rows[0].currency, ours, byAd: total(single, m, "spend"), ...compare(ours, typedAt(m, kind, accountId)) };
    });
  });
  const money = [...by(payments, p => p.currency)].flatMap(([currency, rows]) => {
    const shop = storeRows.filter(s => s.currency === currency);
    return list.filter(m => covered(rows, m)).map(m => {
      const ours = total(rows, m, "amount");
      return { month: m, kind: "payments", accountId: currency, currency, ours, store: compare(ours, shop.length && covered(shop, m) ? total(shop, m, "revenue") : null), ...compare(ours, typedAt(m, "payments", currency)) };
    });
  });
  const order = (a, b) => b.month.localeCompare(a.month) || a.kind.localeCompare(b.kind) || a.accountId.localeCompare(b.accountId);
  return { ads: ads.sort(order), payments: money.sort(order) };
}
