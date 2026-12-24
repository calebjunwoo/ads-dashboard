// Sample ideas, ads and payments for the demo, built on the campaigns in demo-core.mjs. Invented throughout.
import { DEMO_BUSINESSES, demoFinalRows, demoStoreRows, rng } from "./demo-core.mjs";

const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const cents = x => Math.round(x * 100) / 100;

// `cost` is what a new customer costs through the idea. `ads` is campaign -> [idea, share of its spend, status, name];
// an idea of null spends without an ID.
export const SAMPLES = {
  store: {
    ideas: { RS011: ["Your first 5K", 62], RS014: ["Run on tired knees", 43], RS017: ["Wear them for 30 days", 52], RS021: ["20% off", 118], RS023: ["Watch how you land", 55] },
    ads: {
      g2: [["RS014", 0.6, "linked", "RS014 · tired knees"], ["RS011", 0.4, "linked", "RS011 · first 5K"]],
      g3: [["RS011", 0.5, "linked", "RS011 asset group"], ["RS017", 0.5, "linked", "RS017 asset group"]],
      g4: [[null, 1, "none", "Banner set B"]],
      m1: [["RS014", 0.35, "linked", "RS014_knees_video_v3"], ["RS021", 0.4, "linked", "RS021_20off_static"], ["RS017", 0.25, "name_only", "RS017_30days_ugc_v1"]],
      m2: [["RS021", 0.7, "linked", "RS021_20off_carousel"], [null, 0.3, "conflict", "RS017_reminder_copy"]],
      m3: [["RS023", 1, "linked", "RS023_landing_ugc_v2", 48], ["RS011", 1, "linked", "RS011_5k_ugc_v1", -48]],
    },
  },
  app: {
    ideas: { LL003: ["Order dinner in Spanish", 36], LL006: ["Ten minutes on the train", 49], LL008: ["Win a trip", 150], LL011: ["Talk to your in-laws", 41] },
    ads: {
      a2: [["LL003", 0.7, "linked", "LL003 · order dinner"], ["LL006", 0.3, "linked", "LL006 · ten minutes"]],
      a3: [["LL006", 1, "linked", "LL006 app campaign"]],
      b1: [["LL003", 0.5, "linked", "LL003_dinner_v2"], ["LL006", 0.5, "name_only", "LL006_train_v4"]],
      b2: [["LL008", 1, "linked", "LL008_giveaway_v1"]],
      b3: [["LL011", 1, "linked", "LL011_inlaws_creator", 50], ["LL003", 1, "linked", "LL003_dinner_creator", -50]],
      b4: [[null, 1, "none", "Come back"]],
    },
  },
  saas: {
    ideas: { PY004: ["Payroll done by Tuesday", 2100], PY007: ["The fine you didn't expect", 3000], PY009: ["Free payroll guide", 11000], PY012: ["Leaving your old provider", 3900] },
    ads: {
      s2: [["PY004", 0.65, "linked", "PY004 · by Tuesday"], ["PY007", 0.35, "linked", "PY007 · fines"]],
      s3: [["PY012", 1, "linked", "PY012 · switch"]],
      s4: [["PY004", 1, "linked", "PY004 asset group"]],
      t1: [["PY009", 1, "linked", "PY009_guide_leadform"]],
      t2: [["PY007", 0.8, "linked", "PY007_fine_video"], [null, 0.2, "conflict", "PY004_demo_copy"]],
      t3: [[null, 1, "none", "Pricing page reminder"]],
    },
  },
};

export function demoIdeas(business, asOf, { days = 180, seed = { store: 982, app: 980, saas: 8 }[business] } = {}) {
  const sample = SAMPLES[business], { settings, economics } = DEMO_BUSINESSES[business];
  const endDate = shift(asOf, -1), currency = settings.currency;
  const campaignRows = demoFinalRows(business, endDate, days).map(r => ({ ...r, currency }));
  const adRows = [];
  for (const r of campaignRows) {
    const age = Math.round((Date.parse(endDate) - Date.parse(r.date)) / DAY);
    (sample.ads[r.campaignId] ?? []).forEach(([ideaId, share, status, name, days = 0], i) => {
      if (days > 0 ? age >= days : days < 0 && age < -days) return; // started, or replaced, that many days ago
      adRows.push({ date: r.date, provider: r.provider, accountId: r.accountId, adId: `${r.campaignId}-${i}`, campaignId: r.campaignId, campaignName: r.campaignName, name, ideaId, status, spend: cents(r.spend * share) });
    });
  }

  const random = rng(seed), payments = [];
  const count = mean => { const limit = Math.exp(-mean); let k = 0, p = random(); while (p > limit) { k++; p *= random(); } return k; };
  const spend = new Map(); // date -> idea -> spend that carries an ID all the way
  for (const a of adRows) {
    if (!a.ideaId) continue;
    const day = spend.get(a.date) ?? spend.set(a.date, new Map()).get(a.date);
    const k = `${a.ideaId}|${a.status === "linked" ? 1 : 0}`;
    day.set(k, (day.get(k) ?? 0) + a.spend);
  }
  let next = 0;
  /** New customers of a day; those whose link carried no ID arrive as unknown. */
  const newcomers = (date, organic) => [
    ...[...(spend.get(date) ?? [])].flatMap(([k, s]) => { const [id, linked] = k.split("|"); return Array.from({ length: count(s / sample.ideas[id][1]) }, () => (linked === "1" ? id : null)); }),
    ...Array.from({ length: count(organic) }, () => null),
  ].map(ideaId => ({ customer: `c${next++}`, ideaId }));

  const dates = [...new Set(campaignRows.map(r => r.date))].sort();
  const storeRows = business === "store" ? demoStoreRows(endDate, days).filter(s => s.kind === "shopify") : [];
  if (business === "store") {
    const again = new Map();
    for (const s of storeRows) {
      const today = [...newcomers(s.date, 3), ...(again.get(s.date) ?? [])];
      while (today.length < s.orders) today.push({ customer: `c${next++}`, ideaId: null });
      const weights = today.map(() => 0.5 + random()), total = weights.reduce((a, b) => a + b, 0);
      today.forEach((c, i) => {
        if (random() < 0.24) { const d = shift(s.date, 12 + Math.floor(random() * 44)); again.set(d, [...(again.get(d) ?? []), c]); }
        if (random() < 0.004) return; // an order the webhook missed: what the check against the store is for
        payments.push({ source: "tracking", ...c, date: s.date, amount: cents((s.revenue * weights[i]) / total), currency, isNew: null });
      });
    }
  } else {
    for (const date of dates) for (const c of newcomers(date, business === "app" ? 9 : 0.12)) {
      let d = shift(date, Math.floor(random() * (economics.customerDays + 1)));
      while (d <= endDate) {
        payments.push({ source: "tracking", ...c, date: d, amount: economics.monthlyRevenue, currency, isNew: null });
        if (random() < economics.monthlyChurn) break;
        d = shift(d, 30);
      }
    }
  }

  // Month totals as if read off each platform: right to the cent on Google, one month on Meta that does not agree.
  const months = [...new Set(dates.map(d => d.slice(0, 7)))].filter(m => m < endDate.slice(0, 7) && dates[0] <= `${m}-01`).slice(-3);
  const typed = months.flatMap((m, i) => ["google", "meta"].map(kind => {
    const sum = campaignRows.filter(r => r.provider === kind && r.date.startsWith(m)).reduce((t, r) => t + r.spend, 0);
    return { month: `${m}-01`, kind, accountId: `demo-${kind}`, amount: cents(sum * (kind === "google" ? 1 : i === 0 ? 1.034 : 1.0015)) };
  }));
  return { campaignRows, adRows, payments: payments.sort((a, b) => a.date.localeCompare(b.date)), storeRows, typed, names: Object.fromEntries(Object.entries(sample.ideas).map(([id, [name]]) => [id, name])) };
}
