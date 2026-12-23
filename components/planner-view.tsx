import type { PlannerData } from "@/lib/planner";
import ChangesPanel from "@/components/changes-panel";
import { Figure, Row } from "@/components/sheet";
import SplitEditor, { type Start } from "@/components/split-editor";

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function PlannerView({ data, start = null, canEdit = false }: { data: PlannerData; start?: Start; canEdit?: boolean }) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.currency, maximumFractionDigits: 0 });
  const plan = data.plan;
  const what = data.target === "customers" ? "margin" : "revenue";
  const basis = {
    store: `the revenue its platform attributes to it, scaled to what the store recorded (×${data.calibration.toFixed(2)})`,
    platform: "the revenue its platform attributes to it. No store is connected, so that revenue is used as reported",
    customers: `what its ${data.noun}s are worth once they become customers (see Economics)`,
  }[data.target];
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{!plan.ok ? "Nothing to plan with yet" : plan.confident ? "A better split for next week" : "No move recommended this week"}</h1>
        <p className="lede">One response curve per campaign, fitted on {dateLabel(data.startDate)} – {dateLabel(data.endDate)} from its own spend and {basis}. The recommendation keeps the total and moves each campaign by at most 30%.</p>
      </div>
    </div>
    {!plan.ok ? <div className="empty-state"><p>{plan.reason}</p></div> : <>
      <dl className="figures" style={{ "--n": 3 } as React.CSSProperties} aria-label="Recommendation">
        <Figure label="Daily budget across these campaigns" value={money.format(plan.budget)}>stays the same</Figure>
        <Figure label={`Expected change in weekly ${what}`} value={plan.confident ? `+${money.format(plan.gain.mid)}` : "No move"}>{plan.confident ? `5th to 95th percentile: ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}` : `the range runs from ${money.format(plan.gain.low)} to ${money.format(plan.gain.high)}`}</Figure>
        <Figure label="How sure" value={plan.confident ? "The whole range is a gain" : "The range includes a loss"} words>checked against simulated data with a known answer</Figure>
      </dl>
      <Row id="split-title" label="Try a split" note="Type a budget to see what it should bring">
        <SplitEditor key={start ? `${start.unit}${start.change}` : "plan"} data={data} plan={plan} start={start} canSave={canEdit && !data.demo} />
        {data.fixed.length > 0 && <p className="muted bridge-note">Kept as they are: {data.fixed.map(f => `${f.name} (${f.reason})`).join("; ")}.</p>}
      </Row>
      {plan.warnings.length > 0 && <Row id="warn-title" label="Read before moving money"><ul className="plan-warnings">{plan.warnings.map(w => <li key={w}>{w}</li>)}</ul></Row>}
      {data.demo ? <p className="footer-note">Sign in on your own instance to save a split as proposed changes, approve them and export them.</p> : <ChangesPanel canDecide={canEdit} />}
    </>}
    <p className="footer-note">Each campaign&apos;s curve uses the results its own platform credits it with. Platforms credit some campaigns more generously than others (retargeting usually most), which this planner cannot see; a geo or holdout test is the way to check a big move.</p>
  </>;
}
