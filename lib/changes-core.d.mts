export type ChangeStatus = "proposed" | "approved" | "rejected" | "applied";
export function canMove(from: string, to: string): boolean;
export function toCsv(rows: Array<Record<string, unknown>>): string;
