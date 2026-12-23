// Response curves and budget allocation on daily data, after the method in calebjunwoo/budget-optimizer.
// Each unit (campaign or group) adds weight * a/(a + K) to daily revenue, where a carries spend over
// from earlier days (a_t = spend_t + decay * a_{t-1}). A baseline with trend and weekday effects takes the rest.

/** Lawson–Hanson non-negative least squares: min |Ax - b|, x >= 0. A is an array of rows. */
export function nnls(A, b, maxIter = 300) {
  const m = A.length, n = A[0].length;
  const AtA = Array.from({ length: n }, () => new Float64Array(n));
  const Atb = new Float64Array(n);
  for (let r = 0; r < m; r++) {
    const row = A[r];
    for (let i = 0; i < n; i++) {
      if (row[i] === 0) continue;
      Atb[i] += row[i] * b[r];
      for (let j = i; j < n; j++) AtA[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) AtA[i][j] = AtA[j][i];
  return nnlsNormal(AtA, Atb, maxIter);
}

function solve(M, v, idx) {
  // Solve M[idx][idx] z = v[idx] by Gaussian elimination with partial pivoting and a tiny ridge.
  const k = idx.length;
  const a = idx.map((i, r) => [...idx.map(j => M[i][j] + (i === j ? 1e-10 : 0)), v[i]]);
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c] || 1e-12;
    for (let r = c + 1; r < k; r++) {
      const f = a[r][c] / d;
      if (f) for (let j = c; j <= k; j++) a[r][j] -= f * a[c][j];
    }
  }
  const z = new Array(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = a[r][k];
    for (let j = r + 1; j < k; j++) s -= a[r][j] * z[j];
    z[r] = s / (a[r][r] || 1e-12);
  }
  return z;
}

function nnlsNormal(AtA, Atb, maxIter) {
  const n = Atb.length;
  const x = new Float64Array(n);
  const passive = new Array(n).fill(false);
  const grad = () => Array.from({ length: n }, (_, i) => Atb[i] - AtA[i].reduce((s, a, j) => s + a * x[j], 0));
  for (let it = 0; it < maxIter; it++) {
    const w = grad();
    let best = -1, bestW = 1e-10;
    for (let i = 0; i < n; i++) if (!passive[i] && w[i] > bestW) { best = i; bestW = w[i]; }
    if (best < 0) break;
    passive[best] = true;
    for (let inner = 0; inner < maxIter; inner++) {
      const idx = [...Array(n).keys()].filter(i => passive[i]);
      const z = solve(AtA, Atb, idx);
      if (z.every(v => v > 0)) { idx.forEach((i, k) => (x[i] = z[k])); break; }
      let alpha = Infinity;
      idx.forEach((i, k) => { if (z[k] <= 0) alpha = Math.min(alpha, x[i] / (x[i] - z[k])); });
      idx.forEach((i, k) => { x[i] += alpha * (z[k] - x[i]); if (x[i] <= 1e-12) { x[i] = 0; passive[i] = false; } });
    }
  }
  return Array.from(x);
}

const PRIOR = { decayMean: 0.3, decaySd: 0.25, logKappaSd: 1 };
const DECAYS = [0, 0.15, 0.3, 0.45, 0.6, 0.75];
const KAPPAS = [0.1, 0.2, 0.35, 0.6, 1, 1.7, 3, 5, 10];

function adstock(x, decay) {
  const out = new Float64Array(x.length);
  let a = 0;
  for (let t = 0; t < x.length; t++) { a = x[t] + decay * a; out[t] = a; }
  return out;
}

/** Steady-state daily revenue from spending `s` every day. */
export function steadyResponse(curve, s) {
  const a = Math.max(s, 0) / (1 - curve.decay);
  return curve.weight * a / (a + curve.half);
}

function marginal(curve, s) {
  const a = Math.max(s, 0) / (1 - curve.decay);
  return curve.weight * curve.half / ((a + curve.half) ** 2) / (1 - curve.decay);
}

function makeModel(spend, startWeekday, throughZero) {
  const U = spend.length, T = spend[0].length;
  const means = spend.map(s => s.reduce((a, b) => a + b, 0) / T || 1);
  const scaled = spend.map((s, j) => s.map(v => v / means[j]));
  const base = [];
  for (let t = 0; t < T; t++) {
    const wd = (startWeekday + t) % 7;
    const row = throughZero ? [t / T] : [1, t / T];
    for (let d = 1; d < 7; d++) row.push(wd === d ? 1 : 0);
    base.push(row);
  }
  const B = base[0].length;
  const columns = new Map();
  const column = (j, decay, kappa) => {
    const key = `${j}|${decay}|${kappa}`;
    if (!columns.has(key)) {
      const a = adstock(scaled[j], decay);
      const K = kappa / (1 - decay);
      columns.set(key, Float64Array.from(a, v => v / (v + K)));
    }
    return columns.get(key);
  };
  const design = theta => base.map((row, t) => {
    const r = [];
    for (const v of row) r.push(v, -v); // free baseline terms as positive and negative parts
    for (let j = 0; j < U; j++) r.push(column(j, theta[j].decay, theta[j].kappa)[t]);
    return r;
  });
  return { U, T, B, means, design };
}

function evaluate(model, theta, y, priorWeight) {
  const X = model.design(theta);
  const coef = nnls(X, y);
  let ssr = 0;
  const fitted = new Float64Array(model.T);
  for (let t = 0; t < model.T; t++) {
    let v = 0;
    for (let i = 0; i < coef.length; i++) v += X[t][i] * coef[i];
    fitted[t] = v;
    ssr += (y[t] - v) ** 2;
  }
  let penalty = 0;
  for (const p of theta) penalty += ((p.decay - PRIOR.decayMean) / PRIOR.decaySd) ** 2 + (Math.log(p.kappa) / PRIOR.logKappaSd) ** 2;
  return { loss: ssr + priorWeight * penalty, ssr, coef, fitted };
}

function search(model, y, start, priorWeight, grids) {
  let theta = start.map(p => ({ ...p }));
  let best = evaluate(model, theta, y, priorWeight);
  for (const { decays, kappas } of grids) {
    for (let j = 0; j < model.U; j++) {
      for (const decay of decays(theta[j])) {
        for (const kappa of kappas(theta[j])) {
          const trial = theta.map((p, i) => (i === j ? { decay, kappa } : p));
          const r = evaluate(model, trial, y, priorWeight);
          if (r.loss < best.loss) { best = r; theta = trial; }
        }
      }
    }
  }
  return { theta, ...best };
}

const coarse = { decays: () => DECAYS, kappas: () => KAPPAS };
const fine = {
  decays: p => [-0.075, -0.0375, 0, 0.0375, 0.075].map(d => Math.min(0.85, Math.max(0, Math.round((p.decay + d) * 1e4) / 1e4))),
  kappas: p => [0.8, 0.9, 1, 1.12, 1.25].map(f => Math.min(20, Math.max(0.05, p.kappa * f))),
};

function toCurves(model, theta, coef) {
  const w0 = 2 * model.B;
  return theta.map((p, j) => ({ weight: coef[w0 + j], half: (p.kappa * model.means[j]) / (1 - p.decay), decay: p.decay }));
}

/**
 * Fit one saturating, carry-over curve per unit. A first pass without the prior gives the noise
 * level, which sets the strength of a weak prior in the second pass.
 *
 * `throughZero` leaves out the constant. Results a platform attributes to a campaign are zero without
 * spend, so for one campaign's own results a constant could only hide or inflate the effect of its budget.
 */
export function fitCurves({ spend, revenue, startWeekday = 0, throughZero = false }) {
  const model = makeModel(spend, startWeekday, throughZero);
  const start = Array.from({ length: model.U }, () => ({ decay: 0.3, kappa: 1 }));
  const first = search(model, revenue, start, 0, [coarse, coarse]);
  const sigma2 = first.ssr / Math.max(model.T - 2 * model.U - model.B, 1);
  const fit = search(model, revenue, first.theta, sigma2, [coarse, fine, fine]);
  return { model, theta: fit.theta, coef: fit.coef, fitted: fit.fitted, sigma2, curves: toCurves(model, fit.theta, fit.coef) };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Refits on the fitted values plus 7-day blocks of residuals scaled by INFLATE. Refits alone
 * understate the spread; 3 was set from range coverage on the sample data (see README).
 */
export const INFLATE = 3;

export function bootstrap(fit, revenue, nBoot = 20, seed = 1) {
  const r = rng(seed);
  const resid = revenue.map((v, t) => (v - fit.fitted[t]) * INFLATE);
  const T = revenue.length, block = 7;
  const out = [];
  for (let b = 0; b < nBoot; b++) {
    const y = new Array(T);
    for (let t = 0; t < T; t += block) {
      const s = Math.floor(r() * (T - block));
      for (let k = 0; k < block && t + k < T; k++) y[t + k] = fit.fitted[t + k] + resid[s + k];
    }
    const refit = search(fit.model, y, fit.theta, fit.sigma2, [fine]);
    out.push(toCurves(fit.model, refit.theta, refit.coef));
  }
  return out;
}

/**
 * Daily spend per unit that maximises revenue averaged over `fits` (each a list of curves),
 * with sum = budget and min <= x <= max. Curves are concave, so equal marginal returns are optimal.
 */
export function allocate(fits, budget, bounds) {
  const U = bounds.length;
  const dAvg = (j, s) => fits.reduce((acc, curves) => acc + marginal(curves[j], s), 0) / fits.length;
  const spendAt = (j, lambda) => {
    const { min, max } = bounds[j];
    if (dAvg(j, min) <= lambda) return min;
    if (dAvg(j, max) >= lambda) return max;
    let lo = min, hi = max;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (dAvg(j, mid) > lambda) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  const total = lambda => Array.from({ length: U }, (_, j) => spendAt(j, lambda)).reduce((a, b) => a + b, 0);
  let lo = 0, hi = Math.max(...Array.from({ length: U }, (_, j) => dAvg(j, bounds[j].min))) + 1;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (total(mid) > budget) lo = mid; else hi = mid; }
  const x = Array.from({ length: U }, (_, j) => spendAt(j, hi));
  // Close the last rounding gap on a unit that is not at a bound.
  const gap = budget - x.reduce((a, b) => a + b, 0);
  const free = x.findIndex((v, j) => v + gap >= bounds[j].min - 1e-9 && v + gap <= bounds[j].max + 1e-9);
  if (free >= 0) x[free] += gap;
  return x;
}

function corr(a, b) {
  const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

const quantile = (values, q) => { const s = [...values].sort((a, b) => a - b); const i = (s.length - 1) * q; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };

export const MIN_DAYS = 56;
const RECENT_DAYS = 14;

/**
 * Recommend next week's daily spend per unit.
 *
 * Each unit gets its own curve, fitted on its own daily spend and the revenue its platform
 * attributes to it: per-unit signals are far stronger than one regression of total revenue on
 * every unit at once, which could not separate six campaigns on six months of daily data.
 * Platform revenue overstates real revenue, so curves are scaled by `calibration` (store revenue
 * ÷ platform revenue). A curve is also scaled to match the unit's last 14 days (within 0.5–1.5×),
 * so a campaign that has recently worn out is judged on how it does now.
 *
 * Keeps the total, moves each unit by at most `stepLimit`, keeps units whose spend never varied
 * where they are, and recommends nothing when the range of outcomes includes a loss.
 */
export function planBudget({ units, startWeekday = 0, nBoot = 20, stepLimit = 0.3, lookback = 28, seed = 1, calibration = 1 }) {
  const T = units[0]?.spend.length ?? 0;
  if (T < MIN_DAYS) return { ok: false, reason: `The planner needs at least ${MIN_DAYS} days of history; there are ${T}. It will start once the sync has collected enough.` };
  if (units.length < 2) return { ok: false, reason: "The planner needs at least two campaigns with revenue to move budget between." };
  const warnings = [];
  const perUnit = units.map((u, j) => {
    const mean = u.spend.reduce((a, b) => a + b, 0) / T;
    const sd = Math.sqrt(u.spend.reduce((a, v) => a + (v - mean) ** 2, 0) / T);
    const locked = !mean || sd / mean < 0.15;
    if (locked) warnings.push(`${u.name}: spend barely varies, so the data cannot show what more or less budget would do. It is kept at its current spend; change its budget for two weeks to let the planner learn it.`);
    const fit = fitCurves({ spend: [u.spend], revenue: u.revenue, startWeekday, throughZero: true });
    const boots = bootstrap(fit, u.revenue, nBoot, seed + j * 101);
    const predicted = u.spend.slice(-RECENT_DAYS).reduce((s, x) => s + steadyResponse(fit.curves[0], x), 0);
    const actual = u.revenue.slice(-RECENT_DAYS).reduce((a, b) => a + b, 0);
    const recency = locked || predicted <= 0 ? 1 : Math.min(1.5, Math.max(0.5, actual / predicted));
    if (recency < 0.8) warnings.push(`${u.name}: the last two weeks returned ${Math.round(recency * 100)}% of what its curve predicts, so the curve is scaled down to match.`);
    const scale = c => ({ ...c[0], weight: c[0].weight * calibration * recency });
    return { locked, curve: scale(fit.curves), boots: boots.map(scale) };
  });
  const point = perUnit.map(p => p.curve);
  const fits = Array.from({ length: nBoot }, (_, b) => perUnit.map(p => p.boots[b]));
  const current = units.map(u => u.spend.slice(-lookback).reduce((a, b) => a + b, 0) / Math.min(lookback, T));
  const budget = current.reduce((a, b) => a + b, 0);
  const bounds = current.map((c, j) => (perUnit[j].locked ? { min: c, max: c } : { min: c * (1 - stepLimit), max: c * (1 + stepLimit) }));
  const proposed = allocate([point, ...fits], budget, bounds);
  const weekly = curves => 7 * curves.reduce((s, c, j) => s + steadyResponse(c, proposed[j]) - steadyResponse(c, current[j]), 0);
  const gains = fits.map(weekly);
  const mid = weekly(point);
  const gain = { low: Math.min(quantile(gains, 0.05), mid), mid, high: Math.max(quantile(gains, 0.95), mid) };
  // A move whose range includes a loss is not recommended: on the sample data such moves lost money.
  const confident = gain.low > 0;
  const recommended = confident ? proposed : current;
  if (!confident) warnings.push("No move recommended: the range of outcomes includes a loss, so the data does not support shifting budget yet. The would-be split is shown for reference.");
  return {
    ok: true,
    confident,
    budget,
    gain,
    calibration,
    warnings,
    units: units.map((u, j) => ({
      id: u.id, name: u.name, current: current[j], recommended: recommended[j], wouldBe: proposed[j],
      change: current[j] ? recommended[j] / current[j] - 1 : 0,
      marginalNow: marginal(point[j], current[j]), marginalAfter: marginal(point[j], recommended[j]),
      locked: perUnit[j].locked,
      curve: point[j], refits: fits.map(f => f[j]),
      atLimit: !perUnit[j].locked && (Math.abs(recommended[j] - bounds[j].max) < 1e-6 * (1 + bounds[j].max) || Math.abs(recommended[j] - bounds[j].min) < 1e-6 * (1 + bounds[j].min)),
    })),
  };
}

/**
 * Expected weekly change from spending `amounts` (daily, by unit id; anything left out stays as it is).
 * The range comes from the same refits as the plan's. Campaigns whose spend never varied have no usable
 * curve, so a change to one is listed in `unscored` instead of guessed at.
 */
export function scoreSplit(units, amounts) {
  const moves = units.map(u => ({ u, to: Math.max(0, amounts[u.id] ?? u.current) }));
  const scored = moves.filter(({ u, to }) => !u.locked && Math.abs(to - u.current) > 1e-9);
  const weekly = pick => 7 * scored.reduce((s, { u, to }) => s + steadyResponse(pick(u), to) - steadyResponse(pick(u), u.current), 0);
  const mid = weekly(u => u.curve);
  const range = scored.length ? units[0].refits.map((_, b) => weekly(u => u.refits[b])) : [0];
  return {
    low: Math.min(quantile(range, 0.05), mid), mid, high: Math.max(quantile(range, 0.95), mid),
    total: moves.reduce((s, m) => s + m.to, 0), before: units.reduce((s, u) => s + u.current, 0),
    unscored: moves.filter(({ u, to }) => u.locked && Math.abs(to - u.current) > 0.005 * u.current).map(({ u }) => u.id),
  };
}

/**
 * Sets one campaign to `amount` a day and shares the difference among the others, where it earns most:
 * each of them moves by at most `stepLimit`. If they cannot take all of it, the rest is left unspent.
 */
export function rebalance(units, id, amount, stepLimit = 0.3) {
  const focus = units.find(u => u.id === id);
  const others = units.filter(u => u.id !== id && !u.locked);
  if (!focus) return {};
  const freed = focus.current - amount;
  const bounds = others.map(u => (freed >= 0 ? { min: u.current, max: u.current * (1 + stepLimit) } : { min: u.current * (1 - stepLimit), max: u.current }));
  const out = { [id]: amount };
  if (!others.length) return out;
  const sum = key => bounds.reduce((s, b) => s + b[key], 0);
  const budget = Math.min(sum("max"), Math.max(sum("min"), others.reduce((s, u) => s + u.current, 0) + freed));
  const fits = [others.map(u => u.curve), ...others[0].refits.map((_, b) => others.map(u => u.refits[b]))];
  allocate(fits, budget, bounds).forEach((v, j) => { out[others[j].id] = v; });
  return out;
}

/** Daily budgets sent by a browser: only campaigns in the plan, never negative, at most three times today's spend. */
export function checkAmounts(units, input) {
  const known = new Map(units.map(u => [u.id, u]));
  const out = {};
  for (const [id, raw] of Object.entries(input)) {
    const unit = known.get(id);
    if (!unit) throw new Error("One of these campaigns is not in the current plan. Reload the page.");
    const v = typeof raw === "number" ? raw : NaN;
    if (!Number.isFinite(v) || v < 0) throw new Error(`Enter a daily budget of zero or more for ${unit.name}`);
    if (v > unit.current * 3 + 1) throw new Error(`${unit.name}: more than three times today's spend is too far from the data to estimate`);
    out[id] = v;
  }
  return out;
}
