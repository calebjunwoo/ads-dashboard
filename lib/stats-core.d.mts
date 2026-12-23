export function normalCdf(z: number): number;
export function betaCdf(x: number, a: number, b: number): number;
export type RateChange = { recent: number; baseline: number; change: number; low: number; high: number; pWorse: number; dispersion: number; expected: number };
export function compareRates<T extends object>(recent: T[], base: T[], result: keyof T & string, exposure: keyof T & string, options?: { unit?: number; inflate?: number }): RateChange | null;
export function benjaminiHochberg(pValues: number[], q?: number): boolean[];
export type ShrunkRate = { rate: number | null; raw: number | null; low: number | null; high: number | null };
export function shrinkRates(groups: Array<{ successes: number; trials: number }>): ShrunkRate[];
