import type { LedgerPage } from "@/lib/ideas-store.mjs";
import { summarizeTracking, type TrackingStatus, type TrackingSummary } from "@/lib/tracking-core.mjs";

/** The tracking server in tracking/, if this install runs one. */
function target() {
  const url = process.env.TRACKING_URL?.replace(/\/$/, "");
  const token = process.env.TRACKING_ADMIN_TOKEN;
  return url && token ? { url, token } : null;
}

export async function trackingSummary(): Promise<{ configured: false } | { configured: true; error?: string; summary?: TrackingSummary }> {
  const t = target();
  if (!t) return { configured: false };
  try {
    const res = await fetch(`${t.url}/status`, { headers: { authorization: `Bearer ${t.token}` }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (res.status === 401) return { configured: true, error: "The tracking server refused the admin token. Check TRACKING_ADMIN_TOKEN." };
    if (!res.ok) return { configured: true, error: `The tracking server answered ${res.status}.` };
    const status = (await res.json()) as TrackingStatus;
    return { configured: true, summary: summarizeTracking(status, new Date().toISOString().slice(0, 10)) };
  } catch {
    return { configured: true, error: "Could not reach the tracking server." };
  }
}

/** One page of the tracking server's payment ledger, or null when this install has none. */
export function paymentLedger(): ((after: number) => Promise<LedgerPage>) | null {
  const t = target();
  if (!t) return null;
  return async after => {
    const res = await fetch(`${t.url}/payments?after=${after}`, { headers: { authorization: `Bearer ${t.token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(res.status === 404 ? "The tracking server is older than 0.4.0 and keeps no payments. Update it." : `The tracking server answered ${res.status}`);
    return res.json();
  };
}

/** Sends the failed deliveries again. This reaches the ad platforms, so only editors may call it. */
export async function replayTracking(): Promise<{ delivered: number; stillFailing: number }> {
  const t = target();
  if (!t) throw new Error("No tracking server is set up");
  const res = await fetch(`${t.url}/replay`, { method: "POST", headers: { authorization: `Bearer ${t.token}` }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`The tracking server answered ${res.status}`);
  return res.json();
}
