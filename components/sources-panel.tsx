"use client";

import { useEffect, useState } from "react";

type SourcesState = {
  ga4: { connected: boolean; properties: Array<{ id: string; name: string }>; error?: string };
  shopify: { connected: boolean; shop: string | null };
  sources: Array<{ kind: "ga4" | "shopify"; source_id: string; name: string; enabled: boolean }>;
};

/** Connect the store (Shopify) and analytics (GA4), and set manual exchange rates. */
export default function SourcesPanel({ currency }: { currency?: string }) {
  const [state, setState] = useState<SourcesState | null>(null);
  const [property, setProperty] = useState("");
  const [shop, setShop] = useState("");
  const [token, setToken] = useState("");
  const [rate, setRate] = useState({ from: "", to: currency ?? "", rate: "", date: new Date().toISOString().slice(0, 10) });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/sources");
    if (response.ok) setState(await response.json());
  }
  useEffect(() => { load().catch(() => setMessage("Could not load store connections.")); }, []);
  useEffect(() => { if (currency) setRate(r => ({ ...r, to: r.to || currency })); }, [currency]);

  async function post(url: string, body: unknown, done: string) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Request failed");
      setMessage(done); await load(); return true;
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed"); return false; }
    finally { setBusy(false); }
  }

  const has = (kind: string, id: string) => state?.sources.some(s => s.kind === kind && s.source_id === id);

  return <section className="card setup-card" aria-labelledby="sources-title">
    <h2 id="sources-title">Store and analytics</h2>
    <p className="muted small">The platforms report revenue they attribute to their own ads. Connect the store to put the revenue it actually took next to that.</p>
    {message && <div className="notice" role="status">{message}</div>}

    <h3>Shopify</h3>
    {state?.shopify.connected && <p className="small">Connected: <strong>{state.shopify.shop}</strong></p>}
    <form className="setup-row" onSubmit={async e => { e.preventDefault(); if (await post("/api/sources", { kind: "shopify", shop, accessToken: token }, "Store connected and added to the daily sync.")) setToken(""); }}>
      <label className="field"><span>Store domain</span><input value={shop} onChange={e => setShop(e.target.value)} placeholder="your-store.myshopify.com" required /></label>
      <label className="field"><span>Admin API access token</span><input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder="shpat_…" required /></label>
      <button className="button primary" disabled={busy}>{state?.shopify.connected ? "Replace" : "Connect store"}</button>
    </form>
    <p className="muted small">In Shopify admin: Settings → Apps and sales channels → Develop apps → create an app with the <code>read_orders</code> scope only, install it, and copy the Admin API token. The token is encrypted before it is stored.</p>

    <h3>Google Analytics 4</h3>
    {!state?.ga4.connected ? <a className="button" href="/api/connect/ga4">Connect Google Analytics</a> : <>
      {state.ga4.error && <div className="form-error">{state.ga4.error}</div>}
      <form className="setup-row" onSubmit={e => { e.preventDefault(); const p = state.ga4.properties.find(x => x.id === property); post("/api/sources", { kind: "ga4", propertyId: property, name: p?.name }, "GA4 property added to the daily sync."); }}>
        <label className="field"><span>Property</span><select value={property} onChange={e => setProperty(e.target.value)} required><option value="">Choose a property</option>{state.ga4.properties.map(p => <option key={p.id} value={p.id} disabled={has("ga4", p.id)}>{p.name}{has("ga4", p.id) ? " · in sync" : ""}</option>)}</select></label>
        <span />
        <button className="button primary" disabled={busy || !property}>Add to sync</button>
      </form>
    </>}

    {state && state.sources.length > 0 && <ul className="sync-list">{state.sources.map(s => <li key={`${s.kind}:${s.source_id}`}><span className="chip store">{s.kind === "shopify" ? "S" : "A"}</span><span>{s.name}<span className="muted"> · {s.source_id}</span></span><span className="status connected">In daily sync</span></li>)}</ul>}

    <h3>Manual exchange rate</h3>
    <p className="muted small">Rates come from the European Central Bank each sync. For a currency it does not cover, or to match your finance team's rate, set one here. It applies from its date until you set a newer one.</p>
    <form className="rate-row" onSubmit={e => { e.preventDefault(); post("/api/rates", rate, `Rate saved: 1 ${rate.from.toUpperCase()} = ${rate.rate} ${rate.to.toUpperCase()}.`); }}>
      <label className="field"><span>1 unit of</span><input value={rate.from} onChange={e => setRate({ ...rate, from: e.target.value })} placeholder="VND" maxLength={3} required /></label>
      <label className="field"><span>equals</span><input value={rate.rate} onChange={e => setRate({ ...rate, rate: e.target.value })} inputMode="decimal" placeholder="0.000061" required /></label>
      <label className="field"><span>of</span><input value={rate.to} onChange={e => setRate({ ...rate, to: e.target.value })} maxLength={3} required /></label>
      <label className="field"><span>from</span><input type="date" value={rate.date} onChange={e => setRate({ ...rate, date: e.target.value })} required /></label>
      <button className="button" disabled={busy}>Save rate</button>
    </form>
  </section>;
}
