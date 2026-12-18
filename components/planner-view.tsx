import type { PlannerData } from "@/lib/planner";
import ChangesPanel from "@/components/changes-panel";

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function PlannerView({ data, canEdit = false }: { data: PlannerData; canEdit?: boolean }) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.currency, maximumFractionDigits: 0 });
  const plan = data.plan;
  return <>
    <div className="overview-head">
      <div>
        <div className="eyebrow">Budget planner</div>
        <h1 className="page-title">{!plan.ok ? "Not enough history yet" : plan.confident ? "A better split for next week" : "No move recommended this week"}</h1>
        <p className="lede">Curves fitted on {dateLabel(data.startDate)} – {dateLabel(data.endDate)}, one per campaign, from its own spend and the revenue its platform attributes to it{data.target === "store" ? `, scaled to what the store recorded (×${data.calibration.toFixed(2)})` : ". No store is connected, so platform revenue is used as reported"}. The total stays the same; each campaign moves by at most 30%.</p>
      </div>
    </div>
    {!plan.ok ? <div className="card empty-state"><p>{plan.reason}</p></div> : <>
      <section className="metrics three" aria-label="Expected change">
        <article className="card metric"><div className="metric-label">Daily budget across these campaigns</div><div className="metric-value">{money.format(plan.budget)}</div><div className="metric-foot">unchanged</div></article>
        <article className="card metric"><div className="metric-label">Expected change in weekly revenue</div><div className="metric-value">{plan.confident ? `+${money.format(plan.gain.mid)}` : "—"}</div><div className="metric-foot">{plan.confident ? `5th–95th percentile ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}` : `the range runs from ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}`}</div></article>
        <article className="card metric"><div className="metric-label">How sure</div><div className="metric-value small-value">{plan.confident ? "The whole range is a gain" : "The range includes a loss"}</div><div className="metric-foot">checked on sample data; see README</div></article>
      </section>
      {plan.warnings.length > 0 && <ul className="plan-warnings">{plan.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
      <section className="card table-card" aria-labelledby="split-title">
        <div className="table-tools"><h2 id="split-title">Daily budget by campaign</h2></div>
        <div className="table-scroll"><table>
          <thead><tr><th>Campaign</th><th>Now, per day</th><th>{plan.confident ? "Recommended" : "Would be"}</th><th>Change</th><th>Return on the next {data.currency === "JPY" || data.currency === "KRW" ? "1,000" : "1"} spent, now → after</th></tr></thead>
          <tbody>{plan.units.map((u, j) => {
            const target = plan.confident ? u.recommended : u.wouldBe;
            const change = u.current ? target / u.current - 1 : 0;
            const unitScale = data.currency === "JPY" || data.currency === "KRW" ? 1000 : 1;
            return <tr key={u.id}>
              <td><div className="campaign-cell"><span className={`chip ${data.units[j].provider}`}>{data.units[j].provider === "google" ? "G" : "M"}</span><span>{u.name}{u.locked && <span className="muted"> · kept (spend never varied)</span>}</span></div></td>
              <td>{money.format(u.current)}</td>
              <td><strong>{money.format(target)}</strong></td>
              <td><span className={`delta ${change > 0.005 ? "up" : change < -0.005 ? "down" : "flat"}`}>{change > 0.005 ? "▲" : change < -0.005 ? "▼" : ""} {Math.abs(Math.round(change * 100))}%</span></td>
              <td>{(u.marginalNow * unitScale).toFixed(2)} → {(u.marginalAfter * unitScale).toFixed(2)}</td>
            </tr>;
          })}</tbody>
        </table></div>
        {data.fixed.length > 0 && <p className="muted small">Kept as they are: {data.fixed.map(f => `${f.name} (${f.reason})`).join("; ")}.</p>}
      </section>
      {data.demo ? <p className="footer-note">Sign in on your own instance to save a plan as proposed changes, approve them and export them.</p> : <ChangesPanel canPropose={plan.confident && canEdit} canDecide={canEdit} />}
    </>}
    <p className="footer-note">Each campaign&apos;s curve uses the revenue its own platform credits it with. Platforms credit some campaigns more generously than others (retargeting usually most), which this planner cannot see; a geo or holdout test is the way to check a big move.</p>
  </>;
}
