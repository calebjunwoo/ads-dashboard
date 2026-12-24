"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import type { AdRow, Provider } from "@/lib/ads-core.mjs";

type AdAccount = { id: string; name: string };
type Connection = { provider: Provider; connected: boolean; connectedAt: string | null; accounts: AdAccount[]; error?: string };
const currency = (value: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 }).format(value);
const count = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
const ratio = (a: number, b: number) => b ? a / b : null;
const x = (value: number | null) => value == null ? "—" : `${value.toFixed(2)}x`;
const percent = (value: number | null) => value == null ? "—" : `${(value * 100).toFixed(2)}%`;
const localDate = (value: Date) => new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function DashboardClient({ name, email, setup }: { name: string; email: string; setup?: React.ReactNode }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [provider, setProvider] = useState<Provider>("google");
  const [accountId, setAccountId] = useState("");
  const [managerId, setManagerId] = useState("");
  const [startDate, setStartDate] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 29); return localDate(d); });
  const [endDate, setEndDate] = useState(() => localDate(new Date()));
  const [rows, setRows] = useState<AdRow[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const loadConnections = useCallback(async () => {
    const response = await fetch("/api/connections", { cache: "no-store" });
    if (response.status === 401) { window.location.assign("/"); return; }
    const data = await response.json();
    setConnections(data.connections || []);
  }, []);
  useEffect(() => {
    loadConnections().catch(() => setNotice("Could not load connected accounts. Refresh the page and try again."));
    const url = new URL(window.location.href);
    if (url.searchParams.has("connected")) setNotice(`${url.searchParams.get("connected")} account connected. Select an ad account below.`);
    if (url.searchParams.has("connect_error")) setNotice(url.searchParams.get("connect_error") || "Could not complete account connection.");
  }, [loadConnections]);

  const activeConnection = connections.find(item => item.provider === provider);
  useEffect(() => { setAccountId(activeConnection?.accounts[0]?.id || ""); }, [provider, activeConnection?.accounts]);
  const totals = useMemo(() => rows.reduce((out, row) => ({ spend: out.spend + row.spend, revenue: out.revenue + row.revenue, impressions: out.impressions + row.impressions, clicks: out.clicks + row.clicks, conversions: out.conversions + row.conversions }), { spend: 0, revenue: 0, impressions: 0, clicks: 0, conversions: 0 }), [rows]);

  async function disconnect(target: Provider) {
    if (!window.confirm(`${target === "google" ? "Google Ads" : "Meta Ads"} connection and delete the saved token?`)) return;
    await fetch(`/api/connections/${target}`, { method: "DELETE" });
    setRows([]); setNotice(`${target === "google" ? "Google Ads" : "Meta Ads"} connection has been removed.`); await loadConnections();
  }
  async function fetchReport(event: FormEvent) {
    event.preventDefault(); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, accountId, managerId, startDate, endDate }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the report.");
      setRows(body.rows); setNotice(`${body.count} campaign and daily rows loaded.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not load the report."); }
    finally { setBusy(false); }
  }
  async function signOut() { await authClient.signOut(); window.location.assign("/"); }

  return <main className="container">
    <header className="topbar"><a className="brand" href="/overview"><span className="brand-mark">A</span> Ads dashboard</a><div style={{display:"flex",alignItems:"center",gap:12}}><nav className="main-nav" aria-label="Main"><a href="/overview">Overview</a><a href="/diagnosis">Diagnosis</a><a href="/economics">Economics</a><a href="/ideas">Ideas</a><a href="/planner">Planner</a><a href="/dashboard" aria-current="page">Connections</a></nav><span className="muted" style={{fontSize:12}}>{name || email}</span><button className="button" onClick={signOut}>Sign out</button></div></header>
    {setup}
    <div className="dashboard-head"><div><div className="welcome">My Workspace · {email}</div><div className="eyebrow">Advertising Performance Dashboard</div><h1 className="page-title">Connect your ad accounts.</h1><p className="lede">Connect the accounts you manage after signing in to view read-only campaign reports.</p></div><a className="csv-link" href="/csv.html">Open CSV report ↗</a></div>
    {notice && <div className="notice" role="status">{notice}</div>}
    <section className="split">
      {(["google", "meta"] as Provider[]).map(channel => { const item = connections.find(connection => connection.provider === channel); return <article className="card connect-card" key={channel}>
        <div className="connect-card-head"><div className="provider-name"><span className="provider-icon">{channel === "google" ? "G" : "M"}</span>{channel === "google" ? "Google Ads" : "Meta Ads"}</div><span className={`status ${item?.connected ? "connected" : ""}`}>{item?.connected ? "Connected" : "Not connected"}</span></div>
        <p>{channel === "google" ? "Authorize with Google to read performance from the ad accounts you can access." : "Authorize with Facebook to read performance from the Meta ad accounts you can access."}</p>
        <div className="connect-card-actions">{item?.connected ? <><button className="button" onClick={() => loadConnections()}>Refresh accounts</button><button className="button" onClick={() => disconnect(channel)}>Disconnect</button></> : <a className="button primary" href={`/api/connect/${channel}`}>{channel === "google" ? "Connect Google Ads" : "Connect Meta Ads"}</a>}</div>
        {item?.error && <div className="form-error">{item.error}</div>}
      </article>; })}
    </section>
    <div className="section-head"><div><h2>Campaign Report</h2><p>Daily campaign data for the selected account.</p></div></div>
    <form className="card report-controls" onSubmit={fetchReport}>
      <label>Ad channel<select value={provider} onChange={event => setProvider(event.target.value as Provider)}><option value="google">Google Ads</option><option value="meta">Meta Ads</option></select></label>
      <label>Ad account<select required value={accountId} onChange={event => setAccountId(event.target.value)}><option value="">{activeConnection?.connected ? "Select an account" : "Connect a channel first"}</option>{activeConnection?.accounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.id}</option>)}</select></label>
      {provider === "google" && <label>Manager account ID (optional)<input value={managerId} onChange={event => setManagerId(event.target.value)} placeholder="If accessing through a manager account" /></label>}
      <label>Start date<input type="date" required value={startDate} onChange={event => setStartDate(event.target.value)} /></label>
      <label>End date<input type="date" required value={endDate} onChange={event => setEndDate(event.target.value)} /></label>
      <button className="button primary" disabled={busy || !activeConnection?.connected || !accountId}>{busy ? "Loading…" : "Load report"}</button>
    </form>
    <section className="metrics" aria-label="Key performance indicators">
      <article className="card metric"><div className="metric-label">Spend</div><div className="metric-value">{currency(totals.spend)}</div><div className="metric-foot">Total for selected period</div></article>
      <article className="card metric"><div className="metric-label">Revenue</div><div className="metric-value">{currency(totals.revenue)}</div><div className="metric-foot">Total conversion value</div></article>
      <article className="card metric"><div className="metric-label">ROAS</div><div className="metric-value">{x(ratio(totals.revenue, totals.spend))}</div><div className="metric-foot">Revenue ÷ Spend</div></article>
      <article className="card metric"><div className="metric-label">Cost per acquisition (CPA)</div><div className="metric-value">{totals.conversions ? currency(totals.spend / totals.conversions) : "—"}</div><div className="metric-foot">Spend ÷ Conversions</div></article>
      <article className="card metric"><div className="metric-label">Click-through rate (CTR)</div><div className="metric-value">{percent(ratio(totals.clicks, totals.impressions))}</div><div className="metric-foot">Clicks ÷ impressions</div></article>
    </section>
    <section className="card table-card"><div style={{fontWeight:800,marginBottom:12}}>Campaign performance</div>{rows.length ? <table><thead><tr><th>Campaign</th><th>Channel</th><th>Spend</th><th>Revenue</th><th>Conversions</th><th>CPA</th><th>ROAS</th></tr></thead><tbody>{rows.map((row,index)=><tr key={`${row.date}-${row.campaign}-${index}`}><td><strong>{row.campaign}</strong><div className="muted" style={{fontSize:10}}>{row.date}</div></td><td>{row.platform}</td><td>{currency(row.spend)}</td><td>{currency(row.revenue)}</td><td>{count(row.conversions)}</td><td>{row.conversions?currency(row.spend/row.conversions):"—"}</td><td>{x(ratio(row.revenue,row.spend))}</td></tr>)}</tbody></table>:<div className="empty">Connect an account and load a report to see campaign performance.</div>}</section>
    <p className="footer-note">Ad tokens are encrypted at rest and visible only to your account. Google and Meta may define conversions differently.<br/>To fully disconnect, remove this app here and revoke its app permissions on each platform.</p>
  </main>;
}
