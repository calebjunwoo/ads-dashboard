export type Provider = "google" | "meta";
export type AdRow = { date: string; campaign: string; campaignId?: string; currency?: string; platform: string; spend: number; impressions: number; clicks: number; conversions: number; revenue: number };
export function encryptSecret(value: unknown): string;
export function decryptSecret<T = unknown>(value: string): T;
export function normalizeGoogle(rows: Array<Record<string, any>>): AdRow[];
export function normalizeMeta(rows: Array<Record<string, any>>): AdRow[];
export function assertDateRange(startDate: string, endDate: string): void;
export function createOAuthState(provider: Provider | "ga4", userId: string, secret: string, now?: number): string;
export function verifyOAuthState(state: string, options: { provider: Provider | "ga4"; userId: string; secret: string; now?: number; maxAgeMs?: number }): boolean;
