export function listCurrencies(): Array<{ code: string; label: string }>;
export function listTimeZones(now?: Date): Array<{ id: string; label: string }>;
export function validateSettings(input: { currency: unknown; timeZone: unknown }): { currency: string; timeZone: string };
