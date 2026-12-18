"use client";

import { useEffect, useState } from "react";

type Change = { id: number; created_at: string; provider: string; campaign_name: string; daily_from: string; daily_to: string; currency: string; status: string; decided_at: string | null };

const NEXT: Record<string, Array<[string, string]>> = { proposed: [["approved", "Approve"], ["rejected", "Reject"]], approved: [["applied", "Mark applied"], ["rejected", "Reject"]] };

/** Save the plan as proposed changes, decide on them, and export them. The app never edits an ad account. */
export default function ChangesPanel({ canPropose, canDecide }: { canPropose: boolean; canDecide: boolean }) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => { const r = await fetch("/api/changes"); if (r.ok) setChanges((await r.json()).changes); };
  useEffect(() => { load().catch(() => setMessage("Could not load proposed changes.")); }, []);
  async function act(url: string, init: RequestInit, done: string) {
    setBusy(true); setMessage("");
    try {
      const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Request failed");
      setMessage(done); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed"); } finally { setBusy(false); }
  }
  return <section className="card setup-card" aria-labelledby="changes-title">
    <div className="table-tools"><h2 id="changes-title">Proposed changes</h2><div className="tools-right">
      {canPropose && <button className="button primary" disabled={busy} onClick={() => act("/api/changes", { method: "POST", body: "{}" }, "Saved as proposed changes.")}>Propose this split</button>}
      <a className="button" href="/api/changes/export">Export CSV</a>
    </div></div>
    <p className="muted small">A proposal is approved, then applied by hand in Google Ads or Ads Manager and marked applied here. Every decision records who made it and when.</p>
    {message && <div className="notice" role="status">{message}</div>}
    {changes.length ? <div className="table-scroll"><table>
      <thead><tr><th>Proposed</th><th>Campaign</th><th>Daily budget</th><th>Status</th><th></th></tr></thead>
      <tbody>{changes.map(c => <tr key={c.id}>
        <td>{new Date(c.created_at).toLocaleDateString("en", { day: "numeric", month: "short" })}</td>
        <td><div className="campaign-cell"><span className={`chip ${c.provider}`}>{c.provider === "google" ? "G" : "M"}</span>{c.campaign_name}</div></td>
        <td>{Number(c.daily_from).toFixed(0)} → <strong>{Number(c.daily_to).toFixed(0)}</strong> {c.currency}</td>
        <td><span className={`status-pill ${c.status}`}>{c.status}</span></td>
        <td>{canDecide && (NEXT[c.status] ?? []).map(([to, label]) => <button key={to} className="button small-button" disabled={busy} onClick={() => act(`/api/changes/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: to }) }, `Marked ${to}.`)}>{label}</button>)}</td>
      </tr>)}</tbody>
    </table></div> : <p className="muted small">Nothing proposed yet.</p>}
  </section>;
}
