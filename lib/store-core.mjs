const n = v => Number(v) || 0;
const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const round = (x, places = 4) => Math.round(x * 10 ** places) / 10 ** places;

/** GA4 Data API runReport (dimension: date) to daily rows. Metrics are read by header name. */
export function normalizeGa4Report(report) {
  const names = (report.metricHeaders || []).map(h => h.name);
  const at = name => names.indexOf(name);
  return (report.rows || []).map(row => {
    const raw = row.dimensionValues?.[0]?.value || "";
    const metric = name => (at(name) >= 0 ? n(row.metricValues?.[at(name)]?.value) : 0);
    return {
      date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
      sessions: metric("sessions"),
      orders: metric("ecommercePurchases"),
      revenue: metric("purchaseRevenue"),
    };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Shopify Admin GraphQL orders to daily totals on the instance's calendar.
 * Uses the current total (after refunds and edits); skips test and cancelled orders.
 */
export function aggregateShopifyOrders(orders, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const days = new Map();
  for (const o of orders) {
    if (o.test || o.cancelledAt) continue;
    const date = fmt.format(new Date(o.createdAt));
    const money = o.currentTotalPriceSet?.shopMoney ?? {};
    const day = days.get(date) ?? { date, orders: 0, revenue: 0, currency: money.currencyCode ?? null };
    day.orders += 1;
    day.revenue = round(day.revenue + n(money.amount));
    days.set(date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Frankfurter (ECB reference rates) time-series response to rate rows. */
export function parseFrankfurter(body) {
  const out = [];
  for (const [date, quotes] of Object.entries(body.rates || {})) {
    for (const [quote, rate] of Object.entries(quotes)) out.push({ date, base: body.base, quote, rate: n(rate), source: "ecb" });
  }
  return out;
}

/**
 * Returns convert(amount, from, to, date). A manual rate applies from its date until a newer
 * manual rate and beats ECB rates. ECB gaps (weekends, holidays) use the last rate within 7 days. Crosses through any shared base. Null when unknown.
 */
export function makeConverter(rates) {
  const byDate = new Map();
  const manual = [];
  for (const r of rates) {
    if (r.source === "manual") { manual.push(r); continue; }
    if (!byDate.has(r.date)) byDate.set(r.date, new Map());
    byDate.get(r.date).set(`${r.base}>${r.quote}`, n(r.rate));
  }
  manual.sort((a, b) => b.date.localeCompare(a.date)); // newest first
  const pairRate = (table, from, to) => {
    if (table.has(`${from}>${to}`)) return table.get(`${from}>${to}`);
    if (table.has(`${to}>${from}`)) return 1 / table.get(`${to}>${from}`);
    for (const [key, rate] of table) {
      const [base, quote] = key.split(">");
      if (quote === from && table.has(`${base}>${to}`)) return table.get(`${base}>${to}`) / rate;
    }
    return null;
  };
  const manualRate = (from, to, date) => {
    for (const r of manual) {
      if (r.date > date) continue;
      if (r.base === from && r.quote === to) return n(r.rate);
      if (r.base === to && r.quote === from) return 1 / n(r.rate);
    }
    return null;
  };
  return (amount, from, to, date) => {
    if (!from || !to || from === to) return amount;
    const set = manualRate(from, to, date);
    if (set != null) return round(amount * set);
    for (let i = 0; i <= 7; i++) {
      const day = byDate.get(shift(date, -i));
      const rate = day ? pairRate(day, from, to) : null;
      if (rate != null) return round(amount * rate);
    }
    return null;
  };
}

/** Store-side view of the same period: MER and how far platform-reported revenue runs ahead of real orders. */
export function blend(ads, store) {
  const ratio = (a, b) => (b ? a / b : null);
  return {
    storeRevenue: store.revenue,
    orders: store.orders,
    mer: ratio(store.revenue, ads.spend),
    claimRatio: ratio(ads.revenue, store.revenue),
    costPerOrder: ratio(ads.spend, store.orders),
  };
}

/**
 * One row per day: Shopify wins for orders and revenue when both exist (it is the order system),
 * GA4 supplies sessions. Amounts are converted to the instance currency.
 */
export function combineStoreDays(rows, currency, convert) {
  const days = new Map();
  let missingRates = 0;
  for (const r of rows) {
    const day = days.get(r.date) ?? { date: r.date, orders: 0, revenue: 0, sessions: 0, source: null };
    if (r.kind === "ga4") day.sessions += Number(r.sessions) || 0;
    const ranked = r.kind === "shopify" ? 2 : 1;
    const current = day.source === "shopify" ? 2 : day.source === "ga4" ? 1 : 0;
    if (ranked >= current) {
      const revenue = convert(Number(r.revenue) || 0, r.currency, currency, r.date);
      if (revenue == null) { missingRates++; days.set(r.date, day); continue; }
      if (ranked > current) { day.orders = 0; day.revenue = 0; }
      day.orders = round(day.orders + (Number(r.orders) || 0));
      day.revenue = round(day.revenue + revenue);
      day.source = r.kind;
    }
    days.set(r.date, day);
  }
  return { days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), missingRates };
}

/** Converts spend and revenue per account currency. Rows without a usable rate are left out and listed. */
export function convertMetricRows(rows, accountCurrency, currency, convert) {
  const out = [];
  const missing = new Map();
  for (const r of rows) {
    const from = accountCurrency[`${r.provider}:${r.accountId}`] ?? currency;
    const spend = convert(r.spend, from, currency, r.date);
    const revenue = convert(r.revenue, from, currency, r.date);
    if (spend == null || revenue == null) { missing.set(`${r.provider}:${r.accountId}`, { provider: r.provider, accountId: r.accountId, currency: from }); continue; }
    out.push(from === currency ? r : { ...r, spend, revenue });
  }
  return { rows: out, missing: [...missing.values()] };
}
