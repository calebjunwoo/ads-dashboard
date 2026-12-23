// Sample data for the demo: three invented businesses. Deterministic, clearly labelled, never mixed
// with real accounts. The true values behind it are known, which is what lets the checks in scripts/
// score the diagnosis and the planner.
const DAY = 86_400_000;
const toMs = d => Date.parse(`${d}T00:00:00Z`);
const shift = (d, days) => new Date(toMs(d) + days * DAY).toISOString().slice(0, 10);
const round = (x, places = 6) => Math.round(x * 10 ** places) / 10 ** places;
const seedOf = (text, k = 31, h0 = 7) => [...text].reduce((h, c) => h * k + c.charCodeAt(0), h0);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The online store's campaigns. */
const DEMO_CAMPAIGNS = [
  // provider, id, name, daily spend, ROAS, average order, CPC, CTR, shape
  ["google", "g1", "Brand Search", 60, 9.5, 85, 0.9, 0.12, "capped"],
  ["google", "g2", "Generic Search · Running shoes", 180, 2.6, 92, 1.8, 0.045, "flat"],
  ["google", "g3", "Performance Max · All products", 260, 3.1, 88, 0.7, 0.012, "growing"],
  ["google", "g4", "Display Remarketing", 45, 1.4, 80, 0.4, 0.004, "flat"],
  ["meta", "m1", "Advantage+ Shopping · Prospecting", 320, 2.4, 78, 1.1, 0.011, "flat"],
  ["meta", "m2", "Retargeting · 30-day visitors", 90, 4.2, 82, 0.9, 0.016, "flat"],
  ["meta", "m3", "UGC creative test · Q4", 210, 2.2, 75, 1.3, 0.010, "fatigue"],
  ["meta", "m4", "Lead form · Wholesale enquiries", 35, 0, 0, 1.6, 0.008, "leads"],
];

export function demoRows(endDate, days = 90) {
  const out = [];
  const epoch = Date.parse("2026-01-05T00:00:00Z"); // budget changes land on fixed fortnights, whatever the range
  for (const [provider, id, name, base, roas, aov, cpc, ctr, shape] of DEMO_CAMPAIGNS) {
    const random = rng([...id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7));
    const level = rng([...id].reduce((h, c) => h * 17 + c.charCodeAt(0), 3));
    const levels = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const date = shift(endDate, -i);
      const progress = (days - 1 - i) / Math.max(days - 1, 1);
      const fortnight = Math.floor((toMs(date) - epoch) / (14 * DAY));
      if (!levels.has(fortnight)) levels.set(fortnight, 0.65 + 0.7 * level());
      const weekday = new Date(toMs(date)).getUTCDay();
      const weekly = weekday === 0 || weekday === 6 ? 0.85 : 1.05;
      // Marketers change budgets every couple of weeks; that variation is what lets the planner learn the curves.
      let x = levels.get(fortnight) * weekly * (0.9 + 0.2 * random());
      if (shape === "capped") x = 0.97 + 0.03 * random(); // budget-limited: the daily cap is reached every day
      if (shape === "growing") x *= 0.75 + 0.5 * progress;
      let spend = round(base * x, 2);
      // Diminishing returns: revenue = roas × base × x(1+h)/(x+h), so ROAS at the usual budget is `roas`.
      const h = shape === "capped" ? 6 : 2.5;
      let dayRoas = roas * ((1 + h) / (x + h)) * (0.85 + 0.3 * random());
      if (shape === "fatigue" && progress > 0.8) dayRoas *= 1 - (progress - 0.8) * 3;
      const clicks = Math.max(1, Math.round(spend / (cpc * (0.9 + 0.2 * random()))));
      const impressions = Math.max(clicks, Math.round(clicks / (ctr * (shape === "fatigue" && progress > 0.8 ? 0.7 : 1))));
      const revenue = shape === "leads" ? 0 : round(spend * dayRoas, 2);
      const conversions = shape === "leads" ? Math.round(clicks * 0.06) : Math.round(revenue / aov);
      out.push({ date, provider, accountId: `demo-${provider}`, campaignId: id, campaignName: name, spend, revenue, conversions, clicks, impressions });
    }
  }
  return out;
}

/** Sample Shopify and GA4 days that match demoRows: the store records about 70% of what the platforms claim. */
export function demoStoreRows(endDate, days = 90) {
  const ads = demoRows(endDate, days);
  const byDate = new Map();
  for (const r of ads) {
    const d = byDate.get(r.date) ?? { revenue: 0, clicks: 0 };
    d.revenue += r.revenue; d.clicks += r.clicks;
    byDate.set(r.date, d);
  }
  const random = rng(4242);
  const out = [];
  for (const [date, d] of [...byDate].sort()) {
    const revenue = round(d.revenue * (0.64 + 0.12 * random()), 2);
    const orders = Math.max(1, Math.round(revenue / 86));
    out.push({ date, kind: "shopify", sourceId: "demo-store.myshopify.com", orders, revenue, sessions: 0, currency: "AUD" });
    out.push({ date, kind: "ga4", sourceId: "demo-ga4", orders: Math.round(orders * 0.9), revenue: round(revenue * 0.9, 2), sessions: Math.round(d.clicks * 1.35), currency: "AUD" });
  }
  return out;
}

export const DEMO_BUSINESSES = {
  store: {
    label: "D2C online store", about: "a running-shoe shop on Shopify",
    settings: { currency: "AUD", timeZone: "Australia/Melbourne", monthlyBudget: 32000, minSpend: null },
    economics: { model: "store", grossMargin: 0.62, monthlyRevenue: null, monthlyChurn: null, horizonMonths: null, paybackMonths: null, qualifyDays: null, customerDays: null },
  },
  app: {
    label: "B2C subscription app", about: "a language-learning app with a 7-day free trial",
    settings: { currency: "USD", timeZone: "America/New_York", monthlyBudget: 35000, minSpend: null },
    economics: { model: "subscription", grossMargin: 0.78, monthlyRevenue: 9.99, monthlyChurn: 0.09, horizonMonths: 24, paybackMonths: 12, qualifyDays: 7, customerDays: 14 },
  },
  saas: {
    label: "B2B SaaS", about: "payroll software sold after a demo call",
    settings: { currency: "GBP", timeZone: "Europe/London", monthlyBudget: 36000, minSpend: null },
    economics: { model: "b2b", grossMargin: 0.82, monthlyRevenue: 420, monthlyChurn: 0.015, horizonMonths: 36, paybackMonths: 12, qualifyDays: 21, customerDays: 60 },
  },
};

// provider, id, name, daily spend, cost per trial or lead at that spend, CPC, CTR, shape,
// share qualified, share of trials (or of qualified leads) that become customers
export const DEMO_FUNNELS = {
  app: [
    ["google", "a1", "Brand Search", 70, 7, 0.6, 0.14, "capped", 0, 0.46],
    ["google", "a2", "Search · Learn Spanish", 230, 19, 1.4, 0.05, "flat", 0, 0.42],
    ["google", "a3", "App campaign · Trial starts", 310, 13, 0.55, 0.011, "flat", 0, 0.27],
    ["meta", "b1", "Advantage+ App · Broad", 290, 12, 0.7, 0.012, "flat", 0, 0.24],
    ["meta", "b2", "Short-form video · Giveaway", 180, 5.5, 0.28, 0.021, "flat", 0, 0.045],
    ["meta", "b3", "Creator ads · Travel", 160, 14, 0.9, 0.013, "fatigue", 0, 0.33],
    ["meta", "b4", "Lapsed users", 45, 10, 0.8, 0.016, "flat", 0, 0.3],
  ],
  saas: [
    ["google", "s1", "Brand Search", 55, 38, 3.2, 0.11, "capped", 0.62, 0.3],
    ["google", "s2", "Search · Payroll software", 330, 118, 7.5, 0.042, "flat", 0.44, 0.17],
    ["google", "s3", "Search · Competitor names", 130, 165, 9, 0.03, "flat", 0.35, 0.14],
    ["google", "s4", "Performance Max · Leads", 190, 62, 2.1, 0.009, "rising", 0.12, 0.09],
    ["meta", "t1", "Lead form · Payroll guide", 150, 21, 1.6, 0.012, "flat", 0.025, 0.06],
    ["meta", "t2", "Demo request · Finance leads", 170, 96, 3.4, 0.008, "broken", 0.38, 0.15],
    ["meta", "t3", "Retargeting · Pricing page", 60, 54, 2.6, 0.014, "flat", 0.4, 0.2],
  ],
};

/** Knuth's Poisson draw: whole conversions arriving by chance around an average. */
function poisson(mean, random) {
  if (mean > 60) return Math.max(0, Math.round(mean + Math.sqrt(mean) * Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random())));
  const limit = Math.exp(-mean);
  let k = 0, p = 1;
  do { k++; p *= random(); } while (p > limit);
  return k - 1;
}
const binomial = (trials, p, random) => { let k = 0; for (let i = 0; i < trials; i++) if (random() < p) k++; return k; };

function funnelRows(business, endDate, days) {
  const out = [];
  const epoch = toMs("2026-01-05");
  for (const [provider, id, name, base, cost, cpc, ctr, shape] of DEMO_FUNNELS[business]) {
    const random = rng(seedOf(id)), level = rng(seedOf(id, 17, 3));
    const levels = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const date = shift(endDate, -i);
      const fortnight = Math.floor((toMs(date) - epoch) / (14 * DAY));
      if (!levels.has(fortnight)) levels.set(fortnight, 0.65 + 0.7 * level());
      const weekday = new Date(toMs(date)).getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      let x = levels.get(fortnight) * (weekend ? (business === "saas" ? 0.45 : 1.08) : business === "saas" ? 1.2 : 0.97) * (0.9 + 0.2 * random());
      if (shape === "capped") x = 0.97 + 0.03 * random();
      if (shape === "rising") x *= i < 10 ? 2.1 : 0.8; // someone tripled this budget ten days ago
      const h = shape === "capped" ? 6 : 2.5;
      const spend = round(base * x, 2);
      const tired = shape === "fatigue" && i < 18;
      const clicks = Math.max(1, Math.round(spend / (cpc * (0.9 + 0.2 * random()))));
      const impressions = Math.max(clicks, Math.round(clicks / (ctr * (tired ? 0.66 : 1))));
      let mean = (spend / cost) * ((1 + h) / (x + h)) * (tired ? 0.5 : 1);
      if (shape === "broken" && i < 9) mean = 0; // the demo form stopped sending its event
      out.push({ date, provider, accountId: `demo-${provider}`, campaignId: id, campaignName: name, spend, revenue: 0, conversions: poisson(mean, random), clicks, impressions });
    }
  }
  return out;
}

/** Final numbers, as they will stand once every conversion has arrived. */
export function demoFinalRows(business, endDate, days = 180) {
  return business === "store" ? demoRows(endDate, days) : funnelRows(business, endDate, days);
}

/** True share of a day's conversions reported by each age. The dashboard has to learn it from the snapshots. */
export function demoArrived(business, provider, age) {
  const [first, daily] = business === "saas" ? [0.58, 0.8] : provider === "google" ? [0.7, 0.72] : [0.8, 0.6];
  return age < 1 ? 0.35 : age >= 28 ? 1 : 1 - (1 - first) * daily ** (age - 1);
}

/** What the platforms report on `asOf`: recent days are still short of some conversions. */
export function demoReportedRows(business, asOf, days = 180) {
  return demoFinalRows(business, shift(asOf, -1), days).map(r => {
    const age = Math.round((toMs(asOf) - toMs(r.date)) / DAY);
    const share = demoArrived(business, r.provider, age);
    if (share === 1) return { ...r, syncedOn: asOf };
    const conversions = binomial(Math.round(r.conversions), share, rng(seedOf(`${r.campaignId}${r.date}`)));
    return { ...r, conversions, revenue: r.conversions ? round((r.revenue * conversions) / r.conversions, 2) : 0, syncedOn: asOf };
  });
}

/** Account totals as each of the last 45 daily syncs saw them. */
export function demoSnapshots(business, asOf, days = 180, syncs = 45) {
  const totals = new Map();
  for (const r of demoFinalRows(business, shift(asOf, -1), days)) {
    const k = `${r.provider}|${r.date}`;
    const t = totals.get(k) ?? { conversions: 0, revenue: 0 };
    t.conversions += r.conversions; t.revenue += r.revenue;
    totals.set(k, t);
  }
  const out = [];
  for (let s = 0; s < syncs; s++) {
    const observedOn = shift(asOf, -s);
    for (const provider of ["google", "meta"]) for (let age = 1; age <= 30; age++) {
      const date = shift(observedOn, -age), t = totals.get(`${provider}|${date}`);
      if (!t) continue;
      const share = demoArrived(business, provider, age);
      out.push({ provider, accountId: `demo-${provider}`, date, observedOn, conversions: t.conversions * share, revenue: t.revenue * share });
    }
  }
  return out;
}

/** What the CRM or billing system says became of each day's trials or leads by `asOf`. */
export function demoOutcomes(business, asOf, days = 180) {
  if (business === "store") return [];
  const { qualifyDays, customerDays } = DEMO_BUSINESSES[business].economics;
  const rates = new Map(DEMO_FUNNELS[business].map(c => [c[1], [c[8], c[9]]]));
  return demoFinalRows(business, shift(asOf, -1), days).filter(r => r.conversions > 0).map(r => {
    const random = rng(seedOf(`${r.campaignId}/${r.date}`));
    const age = (toMs(asOf) - toMs(r.date)) / DAY;
    const [q, c] = rates.get(r.campaignId);
    const good = business === "saas" ? binomial(r.conversions, q, random) : r.conversions;
    const customers = binomial(good, c, random);
    const by = (count, wait) => binomial(count, Math.min(1, age / Math.max(wait, 1)), random);
    return { date: r.date, campaign: r.campaignName, conversions: r.conversions, qualified: business === "saas" ? by(good, qualifyDays) : 0, customers: by(customers, customerDays) };
  });
}
