import type { MetricRow } from "./sync-core.mjs";
export function plannerInput(input: { rows: MetricRow[]; store?: Array<{ date: string; revenue: number }>; startDate: string; endDate: string; maxUnits?: number }): {
  dates: string[]; startWeekday: number; target: "store" | "platform"; calibration: number;
  units: Array<{ id: string; name: string; provider: "google" | "meta"; campaignId: string; spend: number[]; revenue: number[] }>;
  fixed: Array<{ id: string; name: string; provider: "google" | "meta"; reason: string }>;
};
