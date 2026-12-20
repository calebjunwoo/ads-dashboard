"use client";

import { useEffect, useState } from "react";
import type { TrackingSummary } from "@/lib/tracking-core.mjs";

type State = { configured: false } | { configured: true; error?: string; summary?: TrackingSummary };
const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);

/** Conversion tracking: what reached each platform this week, and what needs fixing. */
export default function TrackingPanel({ canReplay }: { canReplay: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => { const r = await fetch("/api/tracking"); if (r.ok) setState(await r.json()); };
  useEffect(() => { load().catch(() => setMessage("Could not load tracking status.")); }, []);
  async function replay() {
    setBusy(true); setMessage("");
    const r = await fetch("/api/tracking/replay", { method: "POST" });
    const b = await r.json();
    setBusy(false);
    setMessage(r.ok ? `Sent again: ${b.delivered} delivered, ${b.stillFailing} still failing.` : b.error || "Replay failed");
    await load();
  }
  if (!state) return null;
  return (
    <section className="card setup-card" aria-labelledby="tracking-title">
      <h2 id="tracking-title">Conversion tracking</h2>
      {!state.configured && <p className="muted small">Not set up. The tracking server in <code>tracking/</code> sends website, shop and CRM conversions to Meta, Google Ads and GA4. Start it with <code>docker compose --profile tracking up -d</code> and set <code>TRACKING_URL</code> and <code>TRACKING_ADMIN_TOKEN</code>.</p>}
      {state.configured && state.error && <div className="notice" role="status">{state.error}</div>}
      {state.configured && state.summary && (
        <>
          <p className="muted">Mode: {state.summary.mode}. Inputs: {state.summary.inputs.join(", ")}. Last event: {state.summary.lastDay ?? "none"}.</p>
          {state.summary.warnings.length > 0 && <ul className="warnings">{state.summary.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
          <table className="evidence">
            <thead><tr><th>Last 7 days</th><th>Delivered</th><th>Blocked by consent</th><th>Failed</th></tr></thead>
            <tbody>{state.summary.destinations.map(d => (
              <tr key={d.destination}><td>{d.label}</td><td>{d.delivered}</td><td>{d.blocked} ({pct(d.blockedShare)})</td><td>{d.failed} ({pct(d.failedShare)})</td></tr>
            ))}</tbody>
          </table>
          {canReplay && state.summary.deadLetters > 0 && <button type="button" onClick={replay} disabled={busy}>{busy ? "Sending…" : `Send ${state.summary.deadLetters} failed deliveries again`}</button>}
        </>
      )}
      {message && <div className="notice" role="status">{message}</div>}
    </section>
  );
}
