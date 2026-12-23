import type { Goal } from "./bridge-core.mjs";
import type { MetricRow } from "./sync-core.mjs";
export type Evidence = { label: string; recent: number | null; baseline: number | null; format: "money" | "money2" | "number" | "x" | "pct"; baselineLabel?: string };
export type Finding = {
  id: string; rule: "efficiency_drop" | "no_conversions" | "ctr_decline" | "budget_limited" | "budget_shift" | "pacing" | "tracking_gap" | "weak_customers";
  severity: "high" | "medium" | "low"; provider: "google" | "meta" | null; accountId: string | null; campaignId: string | null; campaignName: string | null; goal: Goal | null;
  title: string; detail: string; evidence: Evidence[]; action: string; impact: number;
  /** A starting point for the planner: which campaign, and by how much to change it. */
  plan: { unitId: string; change: number } | null;
  /** Length of the recent period it compares. */
  days: number;
};
export type Watch = { id: string; provider: "google" | "meta"; accountId: string; campaignId: string; campaignName: string; goal: Goal; change: number; conversions: number; chance: number; days: number; text: string };
export const DEFAULT_THRESHOLDS: Record<string, number>;
export function sortFindings(findings: Finding[]): Finding[];
export function diagnose(input: {
  rows: Array<MetricRow & { completeness?: number }>; store?: Array<{ date: string; revenue: number; orders?: number }>; endDate: string;
  through?: Partial<Record<"google" | "meta", string>>; settings?: { monthlyBudget?: number | null }; thresholds?: Record<string, number>;
  noun?: string; money?: (v: number) => string; money2?: (v: number) => string;
}): { findings: Finding[]; watching: Watch[]; judged: number };
