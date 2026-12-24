import type { OutcomeRow } from "./economics-core.mjs";
export const MAX_LINES: number;
export function parseOutcomes(text: string): { rows: OutcomeRow[]; skipped: Array<{ line: number; reason: string }>; ignored: string[] };
export function splitCsv(text: string): string[][];
