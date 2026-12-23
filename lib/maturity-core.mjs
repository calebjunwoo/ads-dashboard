// Conversions keep arriving for days after the ad was seen or clicked, and the platforms add them to
// earlier days. Yesterday always looks worse than it will in a week. This module measures how much has
// arrived by each age, from what earlier syncs saw, and scales recent days up to where they should settle.
//
// The method is the chain ladder used in insurance to estimate claims that have happened but not been
// reported yet: how much did days grow from age 1 to 2, from 2 to 3, and so on?

const DAY = 86_400_000;
const shift = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const ageOf = (date, seenOn) => Math.round((Date.parse(`${seenOn}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY);
const n = v => Number(v) || 0;

export const MAX_AGE = 30; // days a conversion can still be added; the sync re-pulls the same span
export const MIN_COMPLETE = 0.8; // a day is judged once at least this share has arrived
const PRIOR_CONVERSIONS = 30; // the assumption counts as much as this many conversions of evidence

/** Fills a curve from a few known points, straight lines between them. Index = age in days. */
function curveFrom(points) {
  const out = new Array(MAX_AGE + 1).fill(1);
  const ages = Object.keys(points).map(Number).sort((a, b) => a - b);
  for (let age = 0; age <= MAX_AGE; age++) {
    const hi = ages.find(a => a >= age);
    const lo = ages.filter(a => a <= age).at(-1);
    if (hi == null) out[age] = 1;
    else if (lo == null || hi === lo) out[age] = points[hi];
    else out[age] = points[lo] + ((points[hi] - points[lo]) * (age - lo)) / (hi - lo);
  }
  return out;
}

/**
 * Assumptions used only until an account has its own history. They are round guesses, not published
 * figures: Google can add conversions for the length of the conversion window (30 days by default),
 * Meta's default window closes 7 days after the click.
 */
export const DEFAULT_COMPLETENESS = {
  google: curveFrom({ 0: 0.4, 1: 0.75, 2: 0.83, 3: 0.88, 5: 0.93, 7: 0.955, 14: 0.985, 30: 1 }),
  meta: curveFrom({ 0: 0.5, 1: 0.85, 2: 0.9, 3: 0.93, 4: 0.95, 5: 0.97, 7: 1 }),
};

/** Share of a day's final conversions that has arrived `age` days after it. */
export function completenessAt(curve, age) {
  if (age >= MAX_AGE) return 1;
  return curve[Math.max(0, age)];
}

/**
 * Learns a curve per platform from daily snapshots: `{ provider, accountId, date, observedOn, conversions, revenue }`,
 * one per day and sync. Each step's growth is a weighted average of what was seen and the assumption, so
 * the change from assumed to measured is gradual. `learned` is true once the first days rest mostly on evidence.
 */
export function learnCurves(snapshots) {
  const curves = {};
  for (const provider of ["google", "meta"]) {
    const series = new Map();
    let conversions = 0, revenue = 0;
    for (const s of snapshots) {
      if (s.provider !== provider) continue;
      const age = ageOf(s.date, s.observedOn);
      if (age < 1 || age > MAX_AGE) continue; // age 0 is a day still running
      const key = `${s.accountId}|${s.date}`;
      if (!series.has(key)) series.set(key, []);
      series.get(key).push({ age, conversions: n(s.conversions), revenue: n(s.revenue) });
      conversions += n(s.conversions); revenue += n(s.revenue);
    }
    const assumed = DEFAULT_COMPLETENESS[provider];
    const learn = (field, prior) => {
      const before = new Float64Array(MAX_AGE + 1), after = new Float64Array(MAX_AGE + 1);
      for (const list of series.values()) {
        list.sort((a, b) => a.age - b.age);
        for (let i = 1; i < list.length; i++) {
          const a = list[i - 1], b = list[i];
          if (!(a[field] > 0) || b.age === a.age) continue;
          const step = Math.pow(Math.max(b[field], 1e-9) / a[field], 1 / (b.age - a.age)); // missed syncs: spread the growth evenly
          for (let k = a.age, v = a[field]; k < b.age; k++, v *= step) { before[k] += v; after[k] += v * step; }
        }
      }
      const curve = new Array(MAX_AGE + 1).fill(1);
      for (let age = MAX_AGE - 1; age >= 0; age--) {
        const guess = assumed[age + 1] / assumed[age];
        const growth = Math.min(4, Math.max(0.8, (after[age] + prior * guess) / (before[age] + prior)));
        curve[age] = Math.min(1, curve[age + 1] / growth);
      }
      return { curve, evidence: Math.min(before[1], before[2], before[3]) / prior };
    };
    const byCount = learn("conversions", PRIOR_CONVERSIONS);
    const byValue = conversions > 0 && revenue > 0 ? learn("revenue", (PRIOR_CONVERSIONS * revenue) / conversions) : byCount;
    curves[provider] = { conversions: byCount.curve, revenue: byValue.curve, learned: byCount.evidence >= 3 };
  }
  return curves;
}

/**
 * Rows with conversions and revenue scaled to where they should settle. What the platform reports today
 * is kept in `reported`. Rows synced before their day ended are dropped: even their spend is incomplete.
 */
export function settleRows(rows, curves, asOf) {
  const out = [];
  for (const r of rows) {
    const age = ageOf(r.date, r.syncedOn ?? asOf);
    if (age < 1) continue;
    const curve = curves[r.provider];
    const c = curve ? completenessAt(curve.conversions, age) : 1;
    const v = curve ? completenessAt(curve.revenue, age) : 1;
    out.push({ ...r, conversions: n(r.conversions) / c, revenue: n(r.revenue) / v, completeness: c, reported: { conversions: n(r.conversions), revenue: n(r.revenue) } });
  }
  return out;
}

/** The latest day, up to `endDate`, that a sync saw after it had ended. */
export function lastCompleteDay(rows, endDate) {
  let last = null;
  for (const r of rows) if (r.date <= endDate && r.syncedOn && r.syncedOn > r.date && (!last || r.date > last)) last = r.date;
  return last ?? endDate;
}

/** Per platform, the last day whose conversions are complete enough to compare with earlier weeks. */
export function judgeThrough(curves, asOf, endDate, minimum = MIN_COMPLETE) {
  const out = {};
  for (const provider of ["google", "meta"]) {
    let age = Math.max(1, ageOf(endDate, asOf));
    while (age < MAX_AGE && completenessAt(curves[provider].conversions, age) < minimum) age++;
    out[provider] = shift(asOf, -age);
  }
  return out;
}
