export type StoredPayment = { paymentId: string; customer: string; date: string; amount: number; currency: string; ideaId: string | null; isNew: boolean | null };
export function hashWith(key: string): (value: string) => string;
export function parsePayments(text: string, options: { hash: (value: string) => string; currency: string }): { rows: StoredPayment[]; skipped: Array<{ line: number; reason: string }>; ignored: string[] };
