"use client";

import { useEffect, useState } from "react";
import type { Economics, Model } from "@/lib/economics-core.mjs";

type Loaded = { economics: Economics | null; currency: string | null; models: Record<Model, { label: string; noun: string }>; outcomes: { leads: number; campaigns: number; first: string | null; last: string | null } };
type Fields = Record<"grossMargin" | "monthlyRevenue" | "monthlyChurn" | "horizonMonths" | "paybackMonths" | "qualifyDays" | "customerDays", string>;
const EMPTY: Fields = { grossMargin: "", monthlyRevenue: "", monthlyChurn: "", horizonMonths: "", paybackMonths: "", qualifyDays: "", customerDays: "" };
const text = (v: number | null | undefined, scale = 1) => (v == null ? "" : String(Math.round(v * scale * 100) / 100));

/** What an order or a customer earns, and what became of the leads. Feeds Economics, Diagnosis and the Planner. */
export default function EconomicsPanel({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [model, setModel] = useState<Model>("store");
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    const r = await fetch("/api/economics");
    if (!r.ok) return;
    const body: Loaded = await r.json();
    setData(body);
    const e = body.economics;
    if (e) {
      setModel(e.model);
      setFields({ grossMargin: text(e.grossMargin, 100), monthlyRevenue: text(e.monthlyRevenue), monthlyChurn: text(e.monthlyChurn, 100), horizonMonths: text(e.horizonMonths), paybackMonths: text(e.paybackMonths), qualifyDays: text(e.qualifyDays), customerDays: text(e.customerDays) });
    }
  }
  useEffect(() => { load().catch(() => setMessage("Could not load the business settings.")); }, []);
  async function call(url: string, init: RequestInit, done: (body: any) => string) {
    setBusy(true); setMessage("");
    try {
      const r = await fetch(url, init);
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Request failed");
      setMessage(done(body)); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed"); } finally { setBusy(false); }
  }
  const noun = data?.models[model].noun ?? "lead";
  const field = (key: keyof Fields, label: string, placeholder = "") => <label className="field"><span>{label}</span><input inputMode="decimal" disabled={!canEdit} value={fields[key]} placeholder={placeholder} onChange={e => setFields(p => ({ ...p, [key]: e.target.value }))} /></label>;
  const b2b = model === "b2b";
  return <section className="card setup-card" id="economics" aria-labelledby="economics-title">
    <h2 id="economics-title">What a sale earns</h2>
    <p className="muted small">Used to work out which campaigns pay for themselves. Without it the dashboard can only compare campaigns with each other.</p>
    {message && <div className="notice" role="status">{message}</div>}
    <form onSubmit={e => { e.preventDefault(); call("/api/economics", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, ...fields }) }, () => "Saved."); }}>
      <div className="economics-grid">
        <label className="field"><span>Business type</span><select disabled={!canEdit} value={model} onChange={e => setModel(e.target.value as Model)}>{Object.entries(data?.models ?? {}).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</select></label>
        {field("grossMargin", model === "store" ? "Margin on an order before ads, %" : "Gross margin, %", model === "store" ? "After product, shipping, payment fees" : "e.g. 80")}
        {model !== "store" && <>
          {field("monthlyRevenue", `Monthly revenue per customer${data?.currency ? `, ${data.currency}` : ""}`)}
          {field("monthlyChurn", "Customers lost each month, %")}
          {field("paybackMonths", "Months to earn a customer back", "12")}
          {field("horizonMonths", "Months of revenue to count", b2b ? "36" : "24")}
          {b2b && field("qualifyDays", "Days until a lead is qualified", "21")}
          {field("customerDays", `Days until a ${noun} becomes a customer`, b2b ? "90" : "14")}
        </>}
      </div>
      {canEdit && <button className="button primary" disabled={busy}>Save</button>}
    </form>
    {data?.economics && data.economics.model !== "store" && <>
      <h3>What became of your {noun}s</h3>
      <p className="muted small">A CSV from your CRM or billing system with a date, a campaign (name or ID) and a customers column{b2b ? ", and a qualified column if you have one" : ""}. One line per {noun}, or daily totals with a {noun}s column. Only daily totals per campaign are stored; names, emails and every other column are dropped on arrival.</p>
      <p className="small">{data.outcomes.leads ? `Stored: ${Math.round(data.outcomes.leads).toLocaleString("en")} ${noun}s in ${data.outcomes.campaigns} campaigns, ${data.outcomes.first} to ${data.outcomes.last}. Uploading a day again replaces it.` : "Nothing uploaded yet."}</p>
      <div className="setup-actions">
        <label className="button">{busy ? "Working…" : "Choose a CSV"}<input className="sr" type="file" accept=".csv,text/csv" disabled={busy} onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = "";
          if (file) await call("/api/outcomes", { method: "POST", headers: { "Content-Type": "text/csv" }, body: await file.text() }, r => `Read ${Math.round(r.leads).toLocaleString("en")} ${noun}s and ${Math.round(r.customers).toLocaleString("en")} customers.${r.skipped ? ` Skipped ${r.skipped} line${r.skipped > 1 ? "s" : ""}, first line ${r.firstSkipped[0].line}: ${r.firstSkipped[0].reason}.` : ""}${r.ignored.length ? ` Columns not stored: ${r.ignored.join(", ")}.` : ""}`);
        }} /></label>
        {canEdit && data.outcomes.leads > 0 && <button className="button" disabled={busy} onClick={() => { if (window.confirm(`Delete all uploaded ${noun} results?`)) call("/api/outcomes", { method: "DELETE" }, () => "Deleted."); }}>Delete all</button>}
      </div>
    </>}
  </section>;
}
