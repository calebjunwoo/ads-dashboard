import type { Finding } from "./diagnosis-core.mjs";
import type { MetricRow } from "./sync-core.mjs";
export type Model = "store" | "subscription" | "b2b";
export type Economics = { model: Model; grossMargin: number; monthlyRevenue: number | null; monthlyChurn: number | null; horizonMonths: number | null; paybackMonths: number | null; qualifyDays: number | null; customerDays: number | null };
export type OutcomeRow = { date: string; campaign: string; conversions: number; qualified: number; customers: number };
export type Verdict = "within" | "above" | "unclear" | "unknown";
type Id = { provider: "google" | "meta"; accountId: string; campaignId: string; campaignName: string; unitId: string };
export type CustomerCampaign = Id & {
  spend: number; leads: number; platformConversions: number; customers: number; costPerConversion: number | null;
  qualifiedRate: number | null; costPerQualified: number | null; customerRate: number | null; rateLow: number | null; rateHigh: number | null;
  cac: number | null; cacLow: number | null; cacHigh: number | null; payback: number | null; valueToCost: number | null; verdict: Verdict;
};
export type CustomerEconomics = {
  cohortStart: string | null; cohortEnd: string; value: number; target: number; twoSteps: boolean;
  totals: { spend: number; leads: number; customers: number; costPerConversion: number | null; customerRate: number | null; cac: number | null; payback: number | null; valueToCost: number | null };
  campaigns: CustomerCampaign[]; unmatched: string[]; findings: Finding[]; valuePerConversion: Record<string, number>;
};
export type StoreCampaign = Id & { spend: number; revenue: number; conversions: number; platformRoas: number; realRoas: number; contribution: number; verdict: Verdict };
export type StoreEconomics = { breakEven: number; calibration: number; spend: number; revenue: number; mer: number | null; contribution: number; campaigns: StoreCampaign[]; withoutRevenue: Array<{ campaignName: string; provider: "google" | "meta"; spend: number }> };
export const MODELS: Record<Model, { label: string; noun: string }>;
export function validateEconomics(input: Record<string, unknown>): Economics;
export function marginOver(inputs: Economics, months: number): number;
export function customerValue(inputs: Economics): number;
export function targetCost(inputs: Economics): number;
export function monthsToPayBack(cost: number, inputs: Economics): number;
export function customerEconomics(input: { rows: MetricRow[]; outcomes: OutcomeRow[]; endDate: string; inputs: Economics; noun?: string; money?: (v: number) => string }): CustomerEconomics;
export function storeEconomics(input: { rows: MetricRow[]; storeRevenue: number; inputs: Economics }): StoreEconomics;
