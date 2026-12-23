import { pool } from "@/lib/db";
import { loadDataset, shift, HISTORY_DAYS } from "@/lib/dataset";
import type { DemoBusiness } from "@/lib/demo-core.mjs";
import { customersOf } from "@/lib/economics";
import { planBudget, type Plan } from "@/lib/planner-core.mjs";
import { plannerInput } from "@/lib/planner-input.mjs";

const cache = new Map<string, PlannerData>(); // plans take about a second; recompute after each sync, upload or settings change

export type PlannerData = {
  needsSetup: false; demo: DemoBusiness | null; currency: string; noun: string; startDate: string; endDate: string;
  target: "store" | "platform" | "customers"; calibration: number; plan: Plan;
  /** What the next unit of spend must return to pay for itself; null until the margin is known. */
  breakEven: number | null;
  units: Array<{ id: string; name: string; provider: "google" | "meta"; campaignId: string; accountId: string }>;
  fixed: Array<{ id: string; name: string; provider: "google" | "meta"; reason: string }>;
};

/** `include` keeps a campaign in the plan when a finding points at it, even if it is a small one. */
export async function loadPlanner(options: { demo?: DemoBusiness; include?: string | null } = {}): Promise<PlannerData | { needsSetup: true }> {
  const include = options.include ?? null;
  let version = "";
  if (!options.demo) {
    const { rows } = await pool.query<{ v: string | null }>(
      `SELECT concat_ws('|', (SELECT max(finished_at) FROM sync_runs WHERE status = 'ok'), (SELECT max(uploaded_at) FROM campaign_outcomes),
                            (SELECT count(*) FROM campaign_outcomes), (SELECT updated_at FROM instance_settings WHERE id)) AS v`);
    version = rows[0]?.v ?? "";
  }
  const data = await loadDataset(options);
  if (!data) return { needsSetup: true };
  const { endDate } = data;
  const key = `${options.demo ?? "live"}:${endDate}:${version}:${include}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const startDate = shift(endDate, 1 - HISTORY_DAYS);
  const customers = customersOf(data);
  const value = customers && Object.keys(customers.valuePerConversion).length ? customers.valuePerConversion : null;
  const input = plannerInput({ rows: data.rows, store: data.store, startDate, endDate, valuePerConversion: value, include });
  const days = new Set(data.rows.map(r => r.date)).size;
  const plan: Plan = days < 56
    ? { ok: false, reason: `The planner needs at least 56 days of synced history; there are ${days}. The first sync pulls 180 days, so this usually means accounts were added recently or the sync has not run yet.` }
    : !value && data.economics && data.economics.model !== "store"
      ? { ok: false, reason: `The planner compares campaigns on the customers they bring. Upload what became of your ${data.noun}s under Connections and it will start.` }
      : planBudget({ units: input.units, calibration: input.calibration, startWeekday: input.startWeekday });
  const accountOf = new Map(data.rows.map(r => [`${r.provider}:${r.accountId}:${r.campaignId}`, r.accountId]));
  const result: PlannerData = {
    needsSetup: false, demo: data.demo, currency: data.settings.currency, noun: data.noun, startDate, endDate,
    target: input.target, calibration: input.calibration, plan,
    breakEven: value ? 1 : data.economics?.model === "store" ? 1 / data.economics.grossMargin : null,
    units: input.units.map(u => ({ id: u.id, name: u.name, provider: u.provider, campaignId: u.campaignId, accountId: accountOf.get(u.id) ?? "" })),
    fixed: input.fixed,
  };
  if (cache.size > 20) cache.clear();
  cache.set(key, result);
  return result;
}

/** A campaign and a change to start from, as linked from a finding: ?unit=google:123:456&change=-30 */
export function startFrom(params: { unit?: string; change?: string }) {
  const change = Number(params.change);
  if (!params.unit || params.unit.length > 200 || !Number.isFinite(change)) return null;
  return { unit: params.unit, change: Math.min(100, Math.max(-100, Math.round(change))) / 100 };
}
