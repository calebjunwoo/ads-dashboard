// How sure can we be? Small-sample statistics for ad data: comparing rates between two periods,
// controlling false alarms across many campaigns, and estimating rates from few customers.

const n = v => Number(v) || 0;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Standard normal cumulative distribution (Abramowitz & Stegun 7.1.26 on erf, error below 1.5e-7). */
export function normalCdf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Natural log of the gamma function (Lanczos). */
function logGamma(x) {
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const y = x - 1, t = y + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(g.reduce((s, c, i) => s + c / (y + i + 1), 0.99999999999980993));
}

/** Regularized incomplete beta function I_x(a, b), by continued fraction (Lentz). */
export function betaCdf(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaCdf(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-300;
  let f = 1, c = 1, d = 0;
  for (let i = 0; i <= 500; i++) {
    const m = i >> 1;
    const num = i === 0 ? 1 : i % 2 === 0 ? (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)) : (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + num * d; if (Math.abs(d) < tiny) d = tiny; d = 1 / d;
    c = 1 + num / c; if (Math.abs(c) < tiny) c = tiny;
    f *= c * d;
    if (i > 0 && Math.abs(1 - c * d) < 1e-12) break;
  }
  return Math.min(1, front * (f - 1));
}

/** z-value with probability p below it (bisection; p clamped away from 0 and 1). */
function normalQuantile(p) {
  let lo = -9, hi = 9;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (normalCdf(mid) < p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

const total = (days, key) => days.reduce((t, d) => t + n(d[key]), 0);

/**
 * Compares a rate (results per unit of exposure, e.g. conversions per dollar) between recent days
 * and the days before them.
 *
 * Results are treated as counts that vary more than pure chance (quasi-Poisson): the spread of the
 * baseline's own daily results around their average sets the noise level, so an erratic campaign
 * needs a bigger move before it counts. `unit` is the size of one result (1 conversion, or the
 * average order for revenue); noise is never taken to be smaller than whole results arriving one by one.
 *
 * Returns the relative change with a 95% range and `pWorse`, the chance of a fall at least this
 * large if nothing had changed: given all results of both periods, how likely is it that so few fall in
 * the recent one? (The exact conditional test for two Poisson rates, on counts divided by the noise level,
 * widened because that level is itself estimated from a few weeks.) `inflate` adds noise for recent
 * results that were scaled up from incomplete days. Null when the baseline has no results.
 */
export function compareRates(recent, base, result, exposure, { unit = 1, inflate = 1 } = {}) {
  const nB = total(base, result), eB = total(base, exposure);
  const nR = total(recent, result), eR = total(recent, exposure);
  if (!(nB > 0) || !(eB > 0) || !(eR > 0)) return null;
  const rateB = nB / eB;
  const rateR = nR / eR;
  let chi = 0, used = 0;
  for (const d of base) {
    const mu = rateB * n(d[exposure]);
    if (mu > 0) { chi += (n(d[result]) - mu) ** 2 / mu; used++; }
  }
  const df = Math.max(1, used - 1);
  const dispersion = Math.max(unit, chi / df) * inflate;
  const expected = rateB * eR;
  const change = rateR / rateB - 1;
  const few = nR / dispersion, many = nB / dispersion;
  let pWorse = betaCdf(eB / (eR + eB), Math.max(many, 1e-9), few + 1);
  if (pWorse > 0 && pWorse < 0.5) { // the noise level has few degrees of freedom: use t-like tails instead of normal ones
    const z = normalQuantile(pWorse);
    pWorse = normalCdf((z * (1 - 1 / (4 * df))) / Math.sqrt(1 + (z * z) / (2 * df)));
  }
  let low, high;
  if (nR <= 0) {
    low = -1;
    high = clamp((3 * dispersion) / expected - 1, -1, Infinity); // "rule of three": 95% bound when nothing was seen
  } else {
    const se = Math.sqrt(dispersion * (1 / nR + 1 / nB));
    low = (rateR / rateB) * Math.exp(-1.96 * se) - 1;
    high = (rateR / rateB) * Math.exp(1.96 * se) - 1;
  }
  return { recent: rateR, baseline: rateB, change, low, high, pWorse, dispersion, expected };
}

/**
 * Benjamini–Hochberg: which of many tests to act on so that, on average, at most a share `q` of
 * those acted on are false alarms. Without it, checking 40 campaigns a week finds two "drops" by luck.
 */
export function benjaminiHochberg(pValues, q = 0.1) {
  const order = pValues.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  let cut = -1;
  order.forEach(([p], rank) => { if (p <= (q * (rank + 1)) / order.length) cut = rank; });
  const keep = new Array(pValues.length).fill(false);
  for (let r = 0; r <= cut; r++) keep[order[r][1]] = true;
  return keep;
}

/**
 * Rates for several groups (say, customers per lead by campaign), pulled toward the overall rate in
 * proportion to how little each group has (empirical Bayes, beta-binomial). How strongly depends on
 * how much the groups really differ beyond chance. Two customers from two leads is not a 100% rate.
 */
export function shrinkRates(groups) {
  const N = total(groups, "trials"), K = total(groups, "successes");
  if (!N) return groups.map(() => ({ rate: null, low: null, high: null, raw: null }));
  const p = clamp(K / N, 0, 1);
  const seen = groups.filter(g => n(g.trials) > 0);
  let strength = N; // the most the pool can say: its own sample size
  if (p > 0 && p < 1 && seen.length > 1) {
    const q = seen.reduce((t, g) => t + n(g.trials) * (n(g.successes) / n(g.trials) - p) ** 2, 0) / (p * (1 - p));
    const spread = N - seen.reduce((t, g) => t + n(g.trials) ** 2, 0) / N;
    const rho = spread > 0 ? (q - (seen.length - 1)) / spread : 0; // share of the variation that is real
    if (rho > 0) strength = clamp(1 / Math.min(rho, 0.99) - 1, 10, N);
  }
  strength = Math.max(strength, Math.min(10, N));
  return groups.map(g => {
    const trials = n(g.trials), successes = n(g.successes);
    const rate = (successes + strength * p) / (trials + strength);
    const se = Math.sqrt((rate * (1 - rate)) / (trials + strength + 1));
    return {
      rate, raw: trials ? successes / trials : null,
      low: clamp(rate - 1.96 * se, 0, 1),
      high: K === 0 ? Math.min(1, 3 / N) : clamp(rate + 1.96 * se, 0, 1),
    };
  });
}
