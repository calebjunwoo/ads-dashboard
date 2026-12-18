"use client";

import { useEffect, useMemo, useState } from "react";

type Option = { code?: string; id?: string; label: string };
type Settings = { currency: string; timeZone: string; monthlyBudget?: number | null; minSpend?: number | null } | null;
type SyncedAccount = { provider: "google" | "meta"; account_id: string; name: string; enabled: boolean };
type Available = { provider: "google" | "meta"; accounts: Array<{ id: string; name: string }>; connected: boolean };

/** Workspace currency and time zone, accounts in the daily sync, and a manual sync. */
export default function SetupPanel({ canEditSettings = true }: { canEditSettings?: boolean }) {
  const [settings, setSettings] = useState<Settings>(null);
  const [currencies, setCurrencies] = useState<Option[]>([]);
  const [zones, setZones] = useState<Option[]>([]);
  const [currency, setCurrency] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [monthlyBudget, setMonthlyBudget] = useState("");
  const [minSpend, setMinSpend] = useState("");
  const [synced, setSynced] = useState<SyncedAccount[]>([]);
  const [available, setAvailable] = useState<Available[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [s, a, c] = await Promise.all([fetch("/api/settings"), fetch("/api/accounts"), fetch("/api/connections")]);
    if (s.ok) {
      const body = await s.json();
      setSettings(body.settings); setCurrencies(body.currencies); setZones(body.timeZones);
      setCurrency(body.settings?.currency ?? "AUD");
      setTimeZone(body.settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
      setMonthlyBudget(body.settings?.monthlyBudget != null ? String(body.settings.monthlyBudget) : "");
      setMinSpend(body.settings?.minSpend != null ? String(body.settings.minSpend) : "");
    }
    if (a.ok) setSynced((await a.json()).accounts);
    if (c.ok) setAvailable((await c.json()).connections || []);
  }
  useEffect(() => { load().catch(() => setMessage("Could not load setup. Refresh the page.")); }, []);

  const syncedKeys = useMemo(() => new Set(synced.map(a => `${a.provider}:${a.account_id}`)), [synced]);

  async function call(url: string, init: RequestInit, done: string) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Request failed");
      setMessage(done); await load();
      return body;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally { setBusy(false); }
  }

  async function runSync() {
    const body = await call("/api/sync", { method: "POST" }, "Sync finished.");
    if (body?.runs) {
      const failed = body.runs.filter((r: { status: string }) => r.status !== "ok");
      setMessage(failed.length ? `Synced ${body.runs.length - failed.length} of ${body.runs.length} accounts. ${failed.map((r: { accountId: string; error: string }) => `${r.accountId}: ${r.error}`).join("; ")}` : `Synced ${body.runs.length} account(s).`);
    }
  }

  return <section className="card setup-card" aria-labelledby="setup-title">
    <h2 id="setup-title">Workspace setup</h2>
    {message && <div className="notice" role="status">{message}</div>}
    {!canEditSettings && <p className="muted small">Currency {settings?.currency}, time zone {settings?.timeZone}. Only the owner can change these.</p>}
    {canEditSettings && <form className="setup-row" onSubmit={e => { e.preventDefault(); call("/api/settings", { method: "PUT", body: JSON.stringify({ currency, timeZone, monthlyBudget, minSpend }) }, "Settings saved."); }}>
      <label className="field"><span>Reporting currency</span><select value={currency} onChange={e => setCurrency(e.target.value)}>{currencies.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
      <label className="field"><span>Time zone for daily totals</span><select value={timeZone} onChange={e => setTimeZone(e.target.value)}>{zones.map(z => <option key={z.id} value={z.id}>{z.label}</option>)}</select></label>
      <button className="button primary" disabled={busy || !currency || !timeZone}>{settings ? "Update" : "Save"}</button>
      <label className="field"><span>Monthly ad budget (optional)</span><input inputMode="decimal" value={monthlyBudget} onChange={e => setMonthlyBudget(e.target.value)} placeholder="Used for pacing" /></label>
      <label className="field"><span>Smallest weekly spend to judge (optional)</span><input inputMode="decimal" value={minSpend} onChange={e => setMinSpend(e.target.value)} placeholder="Default: 2% of weekly spend" /></label>
    </form>}
    <p className="muted small">Set these once. Changing them later re-labels history, so pick the currency your client reports in.</p>
    <h3>Accounts in the daily sync</h3>
    {available.every(p => !p.connected) && <p className="muted small">Connect Google Ads or Meta below first.</p>}
    <ul className="sync-list">{available.flatMap(p => p.accounts.map(a => {
      const on = syncedKeys.has(`${p.provider}:${a.id}`);
      return <li key={`${p.provider}:${a.id}`}><span className={`chip ${p.provider}`}>{p.provider === "google" ? "G" : "M"}</span><span>{a.name}<span className="muted"> · {a.id}</span></span>
        {on ? <span className="status connected">In daily sync</span> : <button className="button" disabled={busy} onClick={() => call("/api/accounts", { method: "POST", body: JSON.stringify({ provider: p.provider, accountId: a.id, name: a.name }) }, `${a.name} added to the daily sync.`)}>Add to sync</button>}</li>;
    }))}</ul>
    <div className="setup-actions"><button className="button dark" disabled={busy || !settings || !synced.length} onClick={runSync}>{busy ? "Working…" : "Sync now"}</button><a className="button" href="/overview">Open overview</a></div>
  </section>;
}
