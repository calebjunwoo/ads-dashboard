"use client";

import { useEffect, useState } from "react";

type Settings = { currency: string; timeZone: string; monthlyBudget?: number | null; minSpend?: number | null };

/** Monday report: who gets it, a Slack channel, a preview and a test send. */
export default function ReportPanel({ canEdit }: { canEdit: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [name, setName] = useState("");
  const [emails, setEmails] = useState("");
  const [slack, setSlack] = useState("");
  const [hasSlack, setHasSlack] = useState(false);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const r = await fetch("/api/settings");
    if (!r.ok) return;
    const b = await r.json();
    setSettings(b.settings);
    setName(b.report?.workspaceName ?? "");
    setEmails((b.report?.emails ?? []).join(", "));
    setHasSlack(Boolean(b.report?.slack));
  };
  useEffect(() => { load().catch(() => setMessage("Could not load report settings.")); }, []);
  async function save(extra: Record<string, unknown> = {}) {
    if (!settings) return;
    setBusy(true); setMessage("");
    const r = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...settings, workspaceName: name, reportEmails: emails.split(/[,\s]+/).filter(Boolean), ...(slack ? { slackWebhook: slack } : {}), ...extra }) });
    const b = await r.json();
    setBusy(false);
    if (!r.ok) { setMessage(b.error || "Could not save"); return; }
    setSlack(""); setMessage("Saved."); await load();
  }
  async function test() {
    setBusy(true); setMessage("");
    const r = await fetch("/api/report", { method: "POST" });
    const b = await r.json();
    setBusy(false);
    setMessage(!r.ok ? b.error : b.sent ? `Sent by ${b.channels.join(" and ")}: “${b.subject}”.${b.errors?.length ? ` Failed: ${b.errors.join("; ")}` : ""}` : `Not sent: ${b.reason ?? b.errors?.join("; ")}`);
  }
  async function showPreview() {
    const r = await fetch("/api/report");
    const b = await r.json();
    setPreview(r.ok ? b.preview.text : b.error);
  }
  return <section className="card setup-card" aria-labelledby="report-title">
    <h2 id="report-title">Monday report</h2>
    <p className="muted small">Goes out every Monday morning in the workspace&apos;s time zone: last week against the week before, what to look at, and the planner&apos;s suggestion. Email needs RESEND_API_KEY and REPORT_FROM_EMAIL on the server.</p>
    {message && <div className="notice" role="status">{message}</div>}
    {canEdit ? <form className="setup-row" onSubmit={e => { e.preventDefault(); save(); }}>
      <label className="field"><span>Workspace name (subject line)</span><input value={name} onChange={e => setName(e.target.value)} placeholder="Client name" /></label>
      <label className="field"><span>Send to (comma-separated)</span><input value={emails} onChange={e => setEmails(e.target.value)} placeholder="pat@client.com, you@agency.com" /></label>
      <button className="button primary" disabled={busy || !settings}>Save</button>
      <label className="field"><span>Slack incoming webhook {hasSlack ? "(set; paste a new one to replace)" : "(optional)"}</span><input type="password" autoComplete="off" value={slack} onChange={e => setSlack(e.target.value)} placeholder="https://hooks.slack.com/services/…" /></label>
      {hasSlack && <button type="button" className="button" disabled={busy} onClick={() => save({ slackWebhook: null })}>Remove Slack</button>}
    </form> : <p className="muted small">Only the owner can change who receives it.</p>}
    <div className="setup-actions"><button className="button" onClick={showPreview}>Preview</button><button className="button dark" disabled={busy} onClick={test}>Send a test now</button></div>
    {preview && <pre className="report-preview">{preview}</pre>}
  </section>;
}
