import type { MetricRow } from "./sync-core.mjs";
export type Evidence = { label: string; recent: number; baseline: number | null; format: "money" | "money2" | "number" | "x" | "pct"; baselineLabel?: string };
export type Finding = {
  id: string; rule: "efficiency_drop" | "no_conversions" | "ctr_decline" | "budget_limited" | "pacing" | "tracking_gap";
  severity: "high" | "medium" | "low"; provider: "google" | "meta" | null; accountId: string | null; campaignId: string | null; campaignName: string | null;
  title: string; detail: string; evidence: Evidence[]; action: string; impact: number;
};
export const DEFAULT_THRESHOLDS: Record<string, number>;
export function diagnose(input: { rows: MetricRow[]; store?: Array<{ date: string; revenue: number; orders?: number }>; endDate: string; settings?: { monthlyBudget?: number | null }; thresholds?: Record<string, number>; money?: (v: number) => string }): Finding[];
