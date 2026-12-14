import type { Pool } from "pg";
import type { MetricRow, SyncAccount, SyncRun } from "./sync-core.mjs";
export function saveMetrics(pool: Pool, rows: MetricRow[]): Promise<void>;
export function recordRun(pool: Pool, run: SyncRun): Promise<void>;
export function lastSuccessDate(pool: Pool, account: SyncAccount): Promise<string | null>;
