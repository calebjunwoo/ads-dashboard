import type { LinkStatus } from "./idea-id-core.mjs";
import type { DateRange } from "./sync-core.mjs";
export type AdDetailRow = { date: string; kind: "ad" | "asset_group"; adId: string; campaignId: string; campaignName: string; name: string; spend: number; ideaId: string | null; nameId: string | null; linkId: string | null; status: LinkStatus };
export function normalizeGoogleAds(rows: Array<Record<string, any>>): AdDetailRow[];
export function normalizeGoogleAssetGroups(rows: Array<Record<string, any>>): AdDetailRow[];
export function normalizeMetaAds(rows: Array<Record<string, any>>, creatives: Map<string, Record<string, any>>): AdDetailRow[];
export function chunkRange(range: DateRange, days?: number): DateRange[];
