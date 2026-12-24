import type { Economics } from "./economics-core.mjs";
type Provider = "google" | "meta";
export type IdeaSpend = { date: string; provider: Provider; ideaId: string | null; spend: number; traced: boolean };
export type Payment = { source: string; customer: string; date: string; amount: number; ideaId: string | null; isNew: boolean | null };
export type IdeaRow = {
  ideaId: string | null; name: string | null; totalSpend: number; spend: number; customers: number; margin: number; payback: number | null; low: number | null; high: number | null;
  /** Share of `spend` whose link is not known to carry the ID. */
  untraced: number; costPerCustomer: number | null; customersSoFar: number; paybackSoFar: number | null; verdict: "within" | "above" | "unclear" | "early" | "untraced" | "unknown";
};
export type IdeaTable = {
  start: string | null; matureEnd: string; windowDays: number; lag: number; goal: number; ideas: IdeaRow[]; unknown: IdeaRow; returning: number;
  totals: { totalSpend: number; spend: number; customers: number; customersSoFar: number; margin: number }; spendWithId: number | null; customersWithId: number | null;
};
export type Comparison = { theirs: number | null; difference: number | null; share: number | null; matches: boolean | null };
export type AdCheck = Comparison & { month: string; kind: Provider; accountId: string; currency: string; ours: number; byAd: number };
export type PaymentCheck = Comparison & { month: string; kind: "payments"; accountId: string; currency: string; ours: number; store: Comparison };
export type ControlTotal = { month: string; kind: Provider | "payments"; accountId: string; amount: number };
type Campaign = { date: string; provider: Provider; accountId: string; campaignId: string; campaignName: string; spend: number };
type Ad = { date: string; provider: Provider; accountId: string; campaignId: string; ideaId: string | null; status?: string; spend: number };
export const WINDOW_DAYS: number;
export const TOLERANCE: number;
export function spendByIdea(campaignRows: Campaign[], adRows: Ad[], ideaOfCampaign: (name: string) => string | null): IdeaSpend[];
export function customersFrom(payments: Payment[], windowDays?: number): Array<{ firstPaid: string; ideaId: string | null; returning: boolean; revenue: number }>;
export function paybackGoal(inputs: Economics, windowDays?: number): number;
export function ideaPayback(input: { spend: IdeaSpend[]; payments: Payment[]; names?: Record<string, string>; endDate: string; inputs: Economics; windowDays?: number }): IdeaTable;
export function reconcile(input: { campaignRows: Array<Campaign & { currency: string }>; adRows: Ad[]; payments: Array<{ date: string; amount: number; currency: string }>; storeRows?: Array<{ date: string; revenue: number; currency: string | null }>; typed?: ControlTotal[]; endDate: string; months?: number }): { ads: AdCheck[]; payments: PaymentCheck[] };
