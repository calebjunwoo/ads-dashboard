import type { AdRow, Provider } from "./ads-core.mjs";
export type SyncAccount = { userId: string; provider: Provider; accountId: string; managerId?: string | null };
export type DateRange = { startDate: string; endDate: string };
export type MetricRow = { date: string; provider: Provider; accountId: string; campaignId: string; campaignName: string; spend: number; impressions: number; clicks: number; conversions: number; revenue: number };
export type SyncRun = { userId: string; provider: Provider; accountId: string; startDate: string; endDate: string; status: "ok" | "error"; rows: number; error: string | null };
export function todayIn(timeZone: string, now?: Date): string;
export function syncWindow(options: { today: string; lastSuccessDate?: string | null; initialDays?: number; lookbackDays?: number; maxDays?: number }): DateRange;
export function toMetricRows(rows: AdRow[], account: { provider: Provider; accountId: string }): MetricRow[];
export function redact(message: unknown): string;
export function runSync(options: {
  accounts: SyncAccount[];
  fetchRows: (account: SyncAccount, range: DateRange) => Promise<AdRow[]>;
  store: { lastSuccessDate(a: SyncAccount): Promise<string | null>; saveMetrics(rows: MetricRow[]): Promise<void>; saveSnapshots?(rows: MetricRow[], account: SyncAccount, observedOn: string): Promise<void>; recordRun(run: SyncRun): Promise<void> };
  today: string;
}): Promise<SyncRun[]>;
export type Source = { userId: string; kind: "ga4" | "shopify"; sourceId: string };
export type SourceDay = { date: string; orders: number; revenue: number; sessions?: number; currency: string | null };
export function runSourceSync(options: {
  sources: Source[];
  fetchDays: (source: Source, range: DateRange) => Promise<SourceDay[]>;
  store: { lastSuccessDate(s: Source): Promise<string | null>; saveDays(s: Source, days: SourceDay[]): Promise<void>; recordRun(run: Omit<SyncRun, "provider"> & { provider: string }): Promise<void> };
  today: string;
}): Promise<Array<Omit<SyncRun, "provider"> & { provider: string }>>;
