"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Total = { month: string; kind: "google" | "meta" | "payments"; accountId: string; currency: string; amount: number | null };
const LABEL = { google: "Google Ads", meta: "Meta Ads", payments: "Payments received" };
const keyOf = (t: Total) => `${t.month}|${t.kind}|${t.accountId}`;

/** Naming an idea, uploading payments, and entering the totals the page is checked against. */
export default function IdeaTools({ names, totals, owner, hasPayments }: { names: Record<string, string>; totals: Total[]; owner: boolean; hasPayments: boolean }) {
  const router = useRouter();
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [which, setWhich] = useState(totals[0] ? keyOf(totals[0]) : "");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function call(url: string, init: RequestInit, done: (body: any) => string) {
    setBusy(true); setMessage("");
    try {
      const r = await fetch(url, init), body = await r.json();
      if (!r.ok) throw new Error(body.error || "Request failed");
      setMessage(done(body)); router.refresh();
      return true;
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed"); return false; } finally { setBusy(false); }
  }
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const shown = /^[a-z]{2,4}\d{3}$/i.test(id.trim()) ? id.trim().toUpperCase() : "PL014";
  const total = totals.find(t => keyOf(t) === which);
  return <section className="card setup-card" id="idea-tools" aria-labelledby="idea-tools-title">
    <h2 id="idea-tools-title">Keep it going</h2>
    {message && <div className="notice" role="status">{message}</div>}
    <h3>Name an idea</h3>
    <form className="idea-form" onSubmit={async e => { e.preventDefault(); if (await call("/api/ideas", json("POST", { id, name }), b => `Saved ${b.id}.`)) setName(""); }}>
      <label className="field"><span>ID</span><input required value={id} placeholder="PL014" maxLength={7} onChange={e => { setId(e.target.value); setName(names[e.target.value.trim().toUpperCase()] ?? name); }} /></label>
      <label className="field"><span>What it says, in a few words</span><input required value={name} maxLength={120} placeholder="Calls during dinner" onChange={e => setName(e.target.value)} /></label>
      <button className="button primary" disabled={busy}>Save</button>
    </form>
    <p className="muted small">Then put {shown} in four places:</p>
    <dl className="idea-places">
      <dt>Ad name</dt><dd><code>{shown}_dinner_video_v1</code></dd>
      <dt>Link</dt><dd><code>utm_campaign={shown}</code> (Meta: URL parameters. Google: final URL suffix.) Type the ID; do not use <code>{"{{ad.name}}"}</code>, which keeps the name the ad was first published under.</dd>
      <dt>Lead form</dt><dd><code>{'<input type="hidden" name="idea_id">'}</code>, filled by the tag&apos;s <code>sst.idea(consent)</code></dd>
      <dt>CRM or shop order</dt><dd>HubSpot <code>idea_id</code>, Salesforce <code>Idea_ID__c</code>, Shopify or WooCommerce order attribute <code>_idea_id</code></dd>
    </dl>
    <h3>Payments</h3>
    <p className="muted small">They come from the tracking server on each sync. Without it, upload a CSV with date, customer, amount and idea_id, one line per payment; a Stripe payments export with idea_id in the metadata works as it is. Customers are hashed as the file is read.</p>
    <div className="setup-actions">
      <label className="button">{busy ? "Working…" : "Choose a CSV"}<input className="sr" type="file" accept=".csv,text/csv" disabled={busy} onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = "";
        if (file) await call("/api/payments", { method: "POST", headers: { "Content-Type": "text/csv" }, body: await file.text() }, r => `Read ${r.payments.toLocaleString("en")} payments, ${r.withIdea.toLocaleString("en")} with an idea.${r.skipped ? ` Skipped ${r.skipped}, first line ${r.firstSkipped[0].line}: ${r.firstSkipped[0].reason}.` : ""}${r.ignored.length ? ` Columns not stored: ${r.ignored.join(", ")}.` : ""}`);
      }} /></label>
      {owner && hasPayments && <button className="button" disabled={busy} onClick={() => { if (window.confirm("Delete all uploaded payments? Payments from the tracking server stay.")) call("/api/payments", { method: "DELETE" }, b => `Deleted ${b.deleted} payments.`); }}>Delete uploads</button>}
    </div>
    {total && <>
      <h3>Totals to check against</h3>
      <p className="muted small">Open Ads Manager, Google Ads or your payment provider, choose the month, and copy the total shown there. Leave the amount empty to remove one.</p>
      <form className="idea-form" onSubmit={async e => { e.preventDefault(); if (await call("/api/control-totals", json("PUT", { month: total.month, kind: total.kind, accountId: total.accountId, amount }), () => "Saved. The difference is in the table above.")) setAmount(""); }}>
        <label className="field"><span>Month and account</span><select value={which} onChange={e => setWhich(e.target.value)}>{totals.map(t => <option key={keyOf(t)} value={keyOf(t)}>{t.month} · {LABEL[t.kind]} {t.accountId}{t.amount != null ? " (entered)" : ""}</option>)}</select></label>
        <label className="field"><span>Total, {total.currency}</span><input inputMode="decimal" value={amount} placeholder={total.amount == null ? "" : String(total.amount)} onChange={e => setAmount(e.target.value)} /></label>
        <button className="button" disabled={busy}>Save</button>
      </form>
    </>}
  </section>;
}
