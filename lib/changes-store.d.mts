import type { Pool } from "pg";
export type ChangeItem = { provider: string; accountId: string; campaignId: string; campaignName: string; from: number; to: number };
export function createBatch(pool: Pool, userId: string, items: ChangeItem[], meta: { currency: string; gain?: { low: number; mid: number; high: number }; note?: string | null }): Promise<string>;
export function listChanges(pool: Pool, limit?: number): Promise<Array<Record<string, any>>>;
export function setStatus(pool: Pool, id: number, status: string, userId: string): Promise<Record<string, any>>;
