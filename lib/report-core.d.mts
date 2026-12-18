export function buildReport(input: Record<string, any>): { subject: string; text: string; html: string; slack: { text: string; blocks: unknown[] } };
export function isoWeek(date: string): string;
export function shouldSend(input: { now: Date; timeZone: string; lastSentWeek: string | null }): boolean;
