export type TrackingStatus = {
  mode: string; destinations: string[]; inputs: string[]; deadLetters: number; received: number; duplicates: number;
  days: Array<{ day: string; destination: string; delivered: number; blocked: number; skipped: number; failed: number }>;
};
export type TrackingDestination = { destination: string; label: string; delivered: number; blocked: number; failed: number; skipped: number; blockedShare: number | null; failedShare: number | null };
export type TrackingSummary = { mode: string; inputs: string[]; deadLetters: number; destinations: TrackingDestination[]; lastDay: string | null; warnings: string[] };
export function summarizeTracking(status: TrackingStatus, today: string): TrackingSummary;
