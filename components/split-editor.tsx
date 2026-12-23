"use client";

import { useMemo, useState } from "react";
import type { PlannerData } from "@/lib/planner";
import { rebalance, scoreSplit, type Plan } from "@/lib/planner-core.mjs";
import { Platform } from "@/components/sheet";

type Ready = Extract<Plan, { ok: true }>;
export type Start = { unit: string; change: number } | null;

/** Budgets to edit campaign by campaign, with the expected result updating from the same curves as the plan. */
export default function SplitEditor({ data, plan, start, canSave }: { data: PlannerData; plan: Ready; start: Start; canSave: boolean }) {
  const units = plan.units;
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.currency, maximumFractionDigits: 0 });
  const big = ["JPY", "KRW"].includes(data.currency) ? 1000 : 1;
  const whole = (v: Record<string, number>) => Object.fromEntries(units.map(u => [u.id, Math.round(v[u.id] ?? u.current)]));
  const today = whole({}), recommended = whole(Object.fromEntries(units.map(u => [u.id, u.recommended])));
  const focus = start ? units.find(u => u.id === start.unit) : undefined;
  const fromFinding = focus && start ? whole(rebalance(units, focus.id, focus.current * (1 + start.change))) : null;
  const [amounts, setAmounts] = useState<Record<string, number>>(fromFinding ?? recommended);
  const [state, setState] = useState<{ busy: boolean; message: string }>({ busy: false, message: "" });
  // Rows left at today's or the recommended budget use the exact figure, so rounding for display never shows up as a change.
  const exact = useMemo(() => Object.fromEntries(units.filter(u => amounts[u.id] !== Math.round(u.current)).map(u => [u.id, amounts[u.id] === Math.round(u.recommended) ? u.recommended : amounts[u.id]])), [amounts, units]);
  const score = scoreSplit(units, exact);
  const what = data.target === "customers" ? "margin" : "revenue";
  const signed = (v: number) => `${v < 0 ? "\u2212" : "+"}${money.format(Math.abs(v))}`;
  const same = (a: Record<string, number>, b: Record<string, number>) => units.every(u => a[u.id] === b[u.id]);
  const changed = Object.keys(exact).length;
  const total = score.total - score.before;
  const names = new Map(units.map(u => [u.id, u.name]));

  async function save() {
    setState({ busy: true, message: "" });
    try {
      const r = await fetch("/api/changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amounts: exact, include: start?.unit ?? null, note: fromFinding ? `Started from the diagnosis of ${focus!.name}` : null }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Could not save the split");
      setState({ busy: false, message: `Saved ${body.count} proposed change${body.count === 1 ? "" : "s"} below.` });
      window.dispatchEvent(new Event("changes-saved"));
    } catch (e) { setState({ busy: false, message: e instanceof Error ? e.message : "Could not save the split" }); }
  }

  return <div className="split-editor">
    {focus && start && <p className="claim-note">From the diagnosis: {focus.name} {start.change <= -1 ? "is paused" : `is ${start.change < 0 ? "cut" : "raised"} by ${Math.round(Math.abs(start.change) * 100)}%`} here, and the difference is shared among the others, each by at most 30%. Change any number to try something else.{focus.locked && " Its spend has barely varied, so its own effect cannot be estimated and is left out of the result."}</p>}
    {start && !focus && <p className="claim-note">The campaign from the diagnosis is not in the plan: {data.fixed.find(f => f.id === start.unit)?.reason ?? "it has no spend with results in the last 180 days"}.</p>}
    <div className="split-result" role="status" aria-live="polite">
      <div><span>Expected change in weekly {what}</span><strong className={score.mid > 0.5 ? "gain" : score.mid < -0.5 ? "loss" : ""}>{changed ? signed(score.mid) : "none"}</strong>{changed > 0 && score.mid !== 0 && <small>likely between {signed(score.low)} and {signed(score.high)}</small>}</div>
      <div><span>Total a day</span><strong>{money.format(score.total)}</strong><small>{Math.abs(total) < 1 ? "same as now" : `${signed(total)} on now`}</small></div>
      <div className="seg" role="group" aria-label="Start from">
        {fromFinding && <button type="button" className={same(amounts, fromFinding) ? "active" : ""} onClick={() => setAmounts(fromFinding)}>From the diagnosis</button>}
        {plan.confident && <button type="button" className={same(amounts, recommended) ? "active" : ""} onClick={() => setAmounts(recommended)}>Recommended</button>}
        <button type="button" className={same(amounts, today) ? "active" : ""} onClick={() => setAmounts(today)}>As it is now</button>
      </div>
    </div>
    <div className="table-scroll"><table className="split-table">
      <thead><tr><th scope="col">Campaign</th><th scope="col">Now, per day</th><th scope="col">Your split</th><th scope="col">Change</th><th scope="col">{plan.confident ? "Recommended" : "Best guess, not recommended"}</th><th scope="col">Next {money.format(big)} returns</th></tr></thead>
      <tbody>{units.map((u, j) => {
        const change = u.current ? (exact[u.id] ?? u.current) / u.current - 1 : 0;
        const at = exact[u.id] ?? u.current;
        const a = at / (1 - u.curve.decay);
        const next = (u.curve.weight * u.curve.half) / (a + u.curve.half) ** 2 / (1 - u.curve.decay);
        return <tr key={u.id} className={u.id === focus?.id ? "focus" : ""}>
          <th scope="row"><span className="campaign-cell"><Platform provider={data.units[j].provider} /><span>{u.name}{u.locked && <small className="muted">spend barely varied</small>}</span></span></th>
          <td>{money.format(u.current)}</td>
          <td><input type="number" min="0" step={big} inputMode="numeric" aria-label={`Daily budget for ${u.name}`} value={amounts[u.id]} onChange={e => { const v = Math.max(0, Math.min(Number(e.target.value) || 0, Math.round(u.current * 3))); setAmounts(p => ({ ...p, [u.id]: v })); }} /></td>
          <td><span className={`delta ${change > 0.005 ? "up" : change < -0.005 ? "down" : "flat"}`}>{Math.abs(change) <= 0.005 ? "no change" : `${change > 0 ? "+" : "\u2212"}${Math.abs(Math.round(change * 100))}%`}</span></td>
          <td>{money.format(plan.confident ? u.recommended : u.wouldBe)}</td>
          <td>{u.locked ? "—" : <span className={data.breakEven != null && next < data.breakEven ? "short" : ""}>{(next * big).toFixed(big > 1 ? 0 : 2)}</span>}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {data.breakEven != null && (() => {
      const free = units.filter(u => !u.locked);
      const short = free.filter(u => { const a = (exact[u.id] ?? u.current) / (1 - u.curve.decay); return (u.curve.weight * u.curve.half) / (a + u.curve.half) ** 2 / (1 - u.curve.decay) < data.breakEven!; });
      return <p className="muted bridge-note">The last column is what one more {money.format(big)} a day brings back in {what}. It has to be above {(data.breakEven * big).toFixed(big > 1 ? 0 : 2)} to pay for itself; {short.length === 0 ? "every campaign here clears that, so there is room to spend more" : short.length === free.length ? "no campaign here clears that, so look at cutting the total as well as moving it" : `${free.length - short.length} of ${free.length} campaigns clear that`}.</p>;
    })()}
    {score.unscored.length > 0 && <p className="muted bridge-note">Not in the expected result: {score.unscored.map(id => names.get(id)).join(", ")}. Its spend has barely varied, so the data cannot say what a change would do.</p>}
    {canSave && <div className="setup-actions"><button className="button primary" disabled={state.busy || !changed} onClick={save}>Save as proposed changes</button>{state.message && <span role="status" className="muted">{state.message}</span>}</div>}
  </div>;
}
