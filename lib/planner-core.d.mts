export type Curve = { weight: number; half: number; decay: number };
export type PlanUnit = { id: string; name: string; current: number; recommended: number; wouldBe: number; change: number; marginalNow: number; marginalAfter: number; atLimit: boolean; locked: boolean };
export type Plan = { ok: true; confident: boolean; budget: number; calibration: number; gain: { low: number; mid: number; high: number }; warnings: string[]; units: PlanUnit[] } | { ok: false; reason: string };
export const MIN_DAYS: number;
export function nnls(A: number[][], b: number[]): number[];
export function steadyResponse(curve: Curve, spend: number): number;
export function allocate(fits: Curve[][], budget: number, bounds: Array<{ min: number; max: number }>): number[];
export function planBudget(input: { units: Array<{ id: string; name: string; spend: number[]; revenue: number[] }>; calibration?: number; startWeekday?: number; nBoot?: number; stepLimit?: number; lookback?: number; seed?: number }): Plan;
