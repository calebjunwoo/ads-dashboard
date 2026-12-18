"use client";

import { useEffect, useState } from "react";

export default function AcceptInvite({ token, email }: { token: string; email: string }) {
  const [message, setMessage] = useState("Joining the workspace…");
  useEffect(() => {
    fetch("/api/invites/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
      .then(async r => { const body = await r.json(); if (!r.ok) throw new Error(body.error); window.location.assign("/overview"); })
      .catch(e => setMessage(`${e instanceof Error ? e.message : "Could not accept the invite"} (signed in as ${email}).`));
  }, [token, email]);
  return <main className="auth-center"><section className="card auth-card"><h2>Invite</h2><p role="status">{message}</p></section></main>;
}
