import type { Evidence, Finding } from "@/lib/diagnosis-core.mjs";
import type { DiagnosisData } from "@/lib/diagnosis";
import { Platform, Row, Severity } from "@/components/sheet";

const RULE_LABEL: Record<Finding["rule"], string> = {
  efficiency_drop: "Efficiency", no_conversions: "No conversions", ctr_decline: "Creative", budget_limited: "Opportunity", budget_shift: "Budget mix",
  pacing: "Budget pacing", tracking_gap: "Tracking", weak_customers: "Customer quality",
};
const PLATFORM = { google: "Google Ads", meta: "Meta Ads" } as const;

function fmt(currency: string) {
  const money = (digits: number) => new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: digits });
  return (e: Evidence, v: number | null) => {
    if (v == null) return "—";
    if (e.format === "money") return money(0).format(v);
    if (e.format === "money2") return money(2).format(v);
    if (e.format === "x") return `${v.toFixed(2)}×`;
    if (e.format === "pct") return `${(v * 100).toFixed(2)}%`;
    return new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(v);
  };
}

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
const recentLabel = (f: Finding) => (f.rule === "weak_customers" ? "This campaign" : `Last ${f.days} days`);

export default function DiagnosisView({ data, planHref }: { data: DiagnosisData; planHref: (unit: string, change: number) => string }) {
  const show = fmt(data.settings.currency);
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.settings.currency, maximumFractionDigits: 0 });
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of data.findings) counts[f.severity]++;
  const planText = (change: number) => (change <= -1 ? "Plan without this campaign" : change < 0 ? `Plan a ${Math.round(-change * 100)}% cut` : `Plan a ${Math.round(change * 100)}% raise`);
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{data.findings.length ? `${data.findings.length} thing${data.findings.length > 1 ? "s" : ""} to look at` : "Nothing stands out"}</h1>
        <p className="lede">Each campaign against itself, up to {dateLabel(data.endDate)}: the last 7 days against the 28 before, or up to 28 days when it has few {data.noun === "order" ? "conversion" : data.noun}s. Campaigns spending under {money.format(data.minSpend)} a week are not judged.</p>
      </div>
      {data.findings.length > 0 && <div className="severity-summary" aria-label="Findings by severity">{counts.high > 0 && <span className="sev high">{counts.high} high</span>}{counts.medium > 0 && <span className="sev medium">{counts.medium} medium</span>}{counts.low > 0 && <span className="sev low">{counts.low} low</span>}</div>}
    </div>
    {data.staleDays > 0 && <div className="notice" role="alert">The newest complete day is {data.staleDays} day{data.staleDays > 1 ? "s" : ""} behind. Check the daily sync under Connections.</div>}
    {data.excluded.length > 0 && <div className="notice" role="alert">Not checked: {data.excluded.map(m => `${m.provider} ${m.accountId} (${m.currency})`).join(", ")}, because there is no exchange rate for them yet.</div>}
    {!data.hasData && <div className="empty-state"><h2>No synced data yet</h2><p className="muted">Run the first sync from Connections.</p></div>}
    <ol className="findings">{data.findings.map(f => <li key={f.id} className={`finding ${f.severity}`}>
      <div className="finding-side">
        <Severity level={f.severity} />
        <span>{RULE_LABEL[f.rule]}</span>
        {f.impact > 0 && <span className="impact" title="Rough size of the problem or opportunity over a week">about {money.format(f.impact)} {f.rule === "pacing" ? "this month" : "a week"}</span>}
      </div>
      <div>
        <h2>{f.title}</h2>
        {f.campaignName && <span className="finding-campaign">{f.provider && <Platform provider={f.provider} />}{f.campaignName}</span>}
        <p className="finding-detail">{f.detail}</p>
        <table className="evidence"><thead><tr><th>Measure</th><th>{recentLabel(f)}</th><th>Compared with</th></tr></thead>
          <tbody>{f.evidence.map(e => <tr key={e.label}><td>{e.label}</td><td>{show(e, e.recent)}</td><td>{show(e, e.baseline)}{e.baselineLabel ? ` (${e.baselineLabel})` : ""}</td></tr>)}</tbody></table>
        <p className="action"><strong>What to do.</strong> {f.action}</p>
        {f.plan && <a className="button plan-link" href={planHref(f.plan.unitId, f.plan.change)}>{planText(f.plan.change)}</a>}
      </div>
    </li>)}</ol>
    {data.hasData && <Row id="watch-title" label="Too early to tell" note="Large changes that could be chance">
      {data.watching.length ? <ul className="watching">{data.watching.map(w => <li key={w.id}><span className="campaign-cell"><Platform provider={w.provider} /><strong>{w.campaignName}</strong></span><span>{w.text}</span></li>)}</ul>
        : <p className="muted">Nothing. No campaign moved a lot on too little data.</p>}
      <p className="muted bridge-note">{data.judged} campaign{data.judged === 1 ? " was" : "s were"} tested. With many campaigns, some will look bad by luck every week, so a drop is reported above only when at most about one in five such reports would be a false alarm.</p>
    </Row>}
    {data.arrivals.length > 0 && data.hasData && <Row id="arrivals-title" label="How fast conversions arrive" note={data.arrivals.some(a => a.learned) ? "Measured from this account's daily syncs" : "An assumption for now"}>
      <div className="table-scroll"><table className="arrivals">
        <thead><tr><th scope="col">Platform</th>{data.arrivals[0].byAge.map(a => <th scope="col" key={a.age}>{a.age === 1 ? "1 day" : `${a.age} days`}</th>)}<th scope="col">Judged up to</th></tr></thead>
        <tbody>{data.arrivals.map(a => <tr key={a.provider}><th scope="row"><span className="campaign-cell"><Platform provider={a.provider} />{PLATFORM[a.provider]}</span></th>{a.byAge.map(b => <td key={b.age} className={b.share < 0.8 ? "short" : ""}>{Math.round(b.share * 100)}%</td>)}<td>{dateLabel(a.through)}</td></tr>)}</tbody>
      </table></div>
      <p className="muted bridge-note">Platforms add conversions to a day for days or weeks after it. {data.arrivals.every(a => a.learned) ? "Each sync records what it saw, and comparing them gives these shares." : "Each sync records what it saw; after about a month of daily syncs these shares are measured instead of assumed."} Days with under 80% in are not used to judge results. The others are scaled up by what is still missing.</p>
    </Row>}
    <p className="footer-note">Each check is written out in docs/diagnosis.md, with how often it is right on simulated accounts. The checks point at where to look; they do not prove a cause. Not checked yet: search impression share and Meta frequency, which are not synced.</p>
  </>;
}
