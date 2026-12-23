import type { MetricRow } from "./sync-core.mjs";
export type Goal = "revenue" | "conversions";
export type BridgeKey = "mix" | "cpc" | "cvr" | "rpc";
export type BridgeCampaign = { provider: "google" | "meta"; accountId: string; campaignId: string; campaignName: string; status: "ran" | "started" | "stopped"; shareFrom: number; shareTo: number; returnFrom: number | null; returnTo: number | null; mix: number; own: number };
export type Bridge = { goal: Goal; from: number; to: number; steps: Array<{ key: BridgeKey; effect: number; change: number | null }>; campaigns: BridgeCampaign[] };
export function campaignKey(row: { provider: string; accountId: string; campaignId: string }): string;
export function goalsOf(rows: MetricRow[]): Map<string, Goal>;
export function accountBridge(current: MetricRow[], previous: MetricRow[], goal?: Goal): Bridge | null;
