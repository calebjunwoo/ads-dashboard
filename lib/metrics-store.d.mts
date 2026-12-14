import type { Pool } from "pg";
import type { MetricRow, SyncAccount, SyncRun } from "./sync-core.mjs";
export function saveMetrics(pool: Pool, rows: MetricRow[]): Promise<void>;
export function recordRun(pool: Pool, run: SyncRun): Promise<void>;
export function lastSuccessDate(pool: Pool, account: SyncAccount): Promise<string | null>;
import type { Rate } from "./store-core.mjs";
export function saveStoreDays(pool: Pool, kind: "ga4" | "shopify", sourceId: string, days: Array<{ date: string; orders?: number; revenue?: number; sessions?: number; currency?: string | null }>): Promise<void>;
export function saveRates(pool: Pool, rates: Rate[]): Promise<void>;
export function ratesBetween(pool: Pool, start: string, end: string): Promise<Rate[]>;
