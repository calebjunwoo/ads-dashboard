import { campaignKey, goalsOf } from "@/lib/bridge-core.mjs";
import { between, loadDataset, shift, type Dataset } from "@/lib/dataset";
import type { DemoBusiness } from "@/lib/demo-core.mjs";
import { customerEconomics, storeEconomics, type CustomerEconomics, type Economics, type StoreEconomics } from "@/lib/economics-core.mjs";

export type Week = { start: string; end: string; spend: number; margin: number };
export type EconomicsData =
  | { needsSetup: true }
  | { needsSetup: false; needsInputs: true; demo: DemoBusiness | null }
  | {
      needsSetup: false; needsInputs: false; demo: DemoBusiness | null; currency: string; noun: string; inputs: Economics; startDate: string; endDate: string; hasOutcomes: boolean;
      store: (StoreEconomics & { fromStore: boolean; before: { mer: number | null; contribution: number }; weeks: Week[] }) | null;
      customers: CustomerEconomics | null;
    };

export const moneyIn = (currency: string, digits = 0) => (v: number) => new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: digits }).format(v);

/** Cost per customer from uploaded outcomes; null for stores or before anything is uploaded. */
export function customersOf(data: Dataset): CustomerEconomics | null {
  if (!data.economics || data.economics.model === "store" || !data.outcomes.length) return null;
  const goals = goalsOf(data.rows);
  return customerEconomics({ rows: data.rows.filter(r => goals.get(campaignKey(r)) === "conversions"), outcomes: data.outcomes, endDate: data.endDate, inputs: data.economics, noun: data.noun, money: moneyIn(data.settings.currency) });
}

export async function loadEconomics(options: { demo?: DemoBusiness } = {}): Promise<EconomicsData> {
  const data = await loadDataset(options);
  if (!data) return { needsSetup: true };
  if (!data.economics) return { needsSetup: false, needsInputs: true, demo: data.demo };
  const inputs = data.economics;
  const startDate = shift(data.endDate, -27);
  const base = { needsSetup: false as const, needsInputs: false as const, demo: data.demo, currency: data.settings.currency, noun: data.noun, inputs, startDate, endDate: data.endDate };
  if (inputs.model !== "store") return { ...base, store: null, customers: customersOf(data), hasOutcomes: data.outcomes.length > 0 };

  // Without a connected store the margin rests on what the platforms claim, which overstates it; the page says so.
  const fromStore = data.store.length > 0;
  const taken = (from: string, to: string) => between(data.store, from, to).reduce((s, d) => s + d.revenue, 0);
  const at = (from: string, to: string) => storeEconomics({ rows: between(data.rows, from, to), storeRevenue: taken(from, to), inputs });
  const earlier = at(shift(startDate, -28), shift(startDate, -1));
  const first = data.rows[0]?.date ?? startDate;
  const weeks: Week[] = [];
  for (let w = 12; w >= 0; w--) {
    const end = shift(data.endDate, -7 * w), start = shift(end, -6);
    if (start < first) continue;
    const s = at(start, end);
    weeks.push({ start, end, spend: s.spend, margin: s.revenue * inputs.grossMargin });
  }
  return { ...base, customers: null, hasOutcomes: false, store: { ...at(startDate, data.endDate), fromStore, before: { mer: earlier.mer, contribution: earlier.contribution }, weeks } };
}
