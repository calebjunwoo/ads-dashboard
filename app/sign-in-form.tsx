"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export default function SignInForm({ next = "/overview", note }: { next?: string; note?: string }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "");
    const password = String(form.get("password") || "");
    const result = mode === "in"
      ? await authClient.signIn.email({ email, password })
      : await authClient.signUp.email({ email, password, name: String(form.get("name") || email) });
    setBusy(false);
    if (result.error) { setError(result.error.message || "Could not sign in."); return; }
    window.location.assign(next.startsWith("/") && !next.startsWith("//") ? next : "/overview");
  }

  return <main className="auth-center">
    <section className="card auth-card">
      <h2>Cross-channel ads dashboard</h2>
      <p>{note ?? "Sign in to see this workspace's ad performance. Access to ad accounts is read-only."}</p>
      <div className="mode-switch" role="tablist">
        <button type="button" className={mode === "in" ? "active" : ""} onClick={() => setMode("in")}>Sign in</button>
        <button type="button" className={mode === "up" ? "active" : ""} onClick={() => setMode("up")}>Create account</button>
      </div>
      <form onSubmit={submit}>
        {mode === "up" && <label className="field"><span>Name</span><input name="name" autoComplete="name" required /></label>}
        <label className="field"><span>Email</span><input name="email" type="email" autoComplete="email" required /></label>
        <label className="field"><span>Password (10+ characters)</span><input name="password" type="password" minLength={10} autoComplete={mode === "in" ? "current-password" : "new-password"} required /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button primary wide" disabled={busy}>{busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}</button>
      </form>
    </section>
  </main>;
}
