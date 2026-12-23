import type { PlannerData } from "@/lib/planner";
import ChangesPanel from "@/components/changes-panel";
import { Figure, Platform, Row } from "@/components/sheet";

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function PlannerView({ data, canEdit = false }: { data: PlannerData; canEdit?: boolean }) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.currency, maximumFractionDigits: 0 });
  const plan = data.plan;
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{!plan.ok ? "Not enough history yet" : plan.confident ? "A better split for next week" : "No move recommended this week"}</h1>
        <p className="lede">Curves fitted on {dateLabel(data.startDate)} – {dateLabel(data.endDate)}, one per campaign, from its own spend and the revenue its platform attributes to it{data.target === "store" ? `, scaled to what the store recorded (×${data.calibration.toFixed(2)})` : ". No store is connected, so platform revenue is used as reported"}. The total stays the same; each campaign moves by at most 30%.</p>
      </div>
    </div>
    {!plan.ok ? <div className="empty-state"><p>{plan.reason}</p></div> : <>
      <dl className="figures" style={{ "--n": 3 } as React.CSSProperties} aria-label="Expected change">
        <Figure label="Daily budget across these campaigns" value={money.format(plan.budget)}>stays the same</Figure>
        <Figure label="Expected change in weekly revenue" value={plan.confident ? `+${money.format(plan.gain.mid)}` : "No move"}>{plan.confident ? `5th to 95th percentile: ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}` : `the range runs from ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}`}</Figure>
        <Figure label="How sure" value={plan.confident ? "The whole range is a gain" : "The range includes a loss"} words>checked against simulated data with a known answer</Figure>
      </dl>
      {plan.warnings.length > 0 && <Row id="warn-title" label="Read before moving money"><ul className="plan-warnings">{plan.warnings.map(w => <li key={w}>{w}</li>)}</ul></Row>}
      <Row id="split-title" label="Daily budget by campaign" note="Each moves by at most 30%">
        <div className="table-scroll"><table>
          <thead><tr><th>Campaign</th><th>Now, per day</th><th>{plan.confident ? "Recommended" : "Would be"}</th><th>Change</th><th>Revenue from the next {money.format(data.currency === "JPY" || data.currency === "KRW" ? 1000 : 1)} spent: now, after</th></tr></thead>
          <tbody>{plan.units.map((u, j) => {
            const target = plan.confident ? u.recommended : u.wouldBe;
            const change = u.current ? target / u.current - 1 : 0;
            const unitScale = data.currency === "JPY" || data.currency === "KRW" ? 1000 : 1;
            return <tr key={u.id}>
              <td><div className="campaign-cell"><Platform provider={data.units[j].provider} /><span>{u.name}{u.locked && <span className="muted">, kept: its spend never varied</span>}</span></div></td>
              <td>{money.format(u.current)}</td>
              <td><strong>{money.format(target)}</strong></td>
              <td><span className={`delta ${change > 0.005 ? "up" : change < -0.005 ? "down" : "flat"}`}>{Math.abs(change) <= 0.005 ? "no change" : `${change > 0 ? "+" : "\u2212"}${Math.abs(Math.round(change * 100))}%`}</span></td>
              <td>{(u.marginalNow * unitScale).toFixed(2)}, {(u.marginalAfter * unitScale).toFixed(2)}</td>
            </tr>;
          })}</tbody>
        </table></div>
        {data.fixed.length > 0 && <p className="muted small">Kept as they are: {data.fixed.map(f => `${f.name} (${f.reason})`).join("; ")}.</p>}
      </Row>
      {data.demo ? <p className="footer-note">Sign in on your own instance to save a plan as proposed changes, approve them and export them.</p> : <ChangesPanel canPropose={plan.confident && canEdit} canDecide={canEdit} />}
    </>}
    <p className="footer-note">Each campaign&apos;s curve uses the revenue its own platform credits it with. Platforms credit some campaigns more generously than others (retargeting usually most), which this planner cannot see; a geo or holdout test is the way to check a big move.</p>
  </>;
}
