import type { DemoBusiness } from "./demo-core.mjs";
import type { ControlTotal, Payment } from "./ideas-core.mjs";
import type { AdSpendRow } from "./ideas-store.mjs";
import type { MetricRow } from "./sync-core.mjs";
export function demoIdeas(business: DemoBusiness, asOf: string, options?: { days?: number; seed?: number }): {
  campaignRows: Array<MetricRow & { currency: string }>; adRows: Array<Omit<AdSpendRow, "nameId" | "linkId">>; payments: Array<Payment & { currency: string }>;
  storeRows: Array<{ date: string; revenue: number; currency: string | null }>; typed: ControlTotal[]; names: Record<string, string>;
};
