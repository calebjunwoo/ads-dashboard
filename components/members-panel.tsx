"use client";

import { useEffect, useState } from "react";

type Member = { user_id: string; role: string; name: string | null; email: string | null };
type Invite = { id: number; email: string; role: string; expires_at: string };

/** Owners invite people and change roles. Invite links work once, for the invited email, for 7 days. */
export default function MembersPanel({ selfId }: { selfId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("viewer");
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const load = async () => { const r = await fetch("/api/members"); if (r.ok) { const b = await r.json(); setMembers(b.members); setInvites(b.invites); } };
  useEffect(() => { load().catch(() => setMessage("Could not load members.")); }, []);
  async function send(init: RequestInit) {
    setMessage(""); setLink("");
    const r = await fetch("/api/members", { headers: { "Content-Type": "application/json" }, ...init });
    const b = await r.json();
    if (!r.ok) { setMessage(b.error || "Request failed"); return; }
    if (b.link) { setLink(b.link); setEmail(""); }
    await load();
  }
  return <section className="card setup-card" aria-labelledby="members-title">
    <h2 id="members-title">People</h2>
    <p className="muted small">Viewers see the pages. Editors also connect accounts, sync and decide on budget changes. Owners also manage people and the workspace currency.</p>
    {message && <div className="form-error">{message}</div>}
    <ul className="sync-list">{members.map(m => <li key={m.user_id}><span>{m.name || m.email}<span className="muted"> · {m.email}</span></span>
      <select aria-label={`Role for ${m.email}`} value={m.role} disabled={m.user_id === selfId && m.role === "owner" && members.filter(x => x.role === "owner").length === 1} onChange={e => send({ method: "PATCH", body: JSON.stringify({ userId: m.user_id, role: e.target.value }) })}>
        <option value="owner">Owner</option><option value="editor">Editor</option><option value="viewer">Viewer</option><option value="removed">Remove</option>
      </select></li>)}</ul>
    <form className="setup-row" onSubmit={e => { e.preventDefault(); send({ method: "POST", body: JSON.stringify({ email, role }) }); }}>
      <label className="field"><span>Invite by email</span><input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label className="field"><span>Role</span><select value={role} onChange={e => setRole(e.target.value)}><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
      <button className="button primary">Create invite link</button>
    </form>
    {link && <div className="notice" role="status">Send this link to them. It works once, for that email, for 7 days, and is not shown again: <code className="invite-link">{link}</code></div>}
    {invites.length > 0 && <p className="muted small">Waiting: {invites.map(i => `${i.email} (${i.role})`).join(", ")}</p>}
  </section>;
}
