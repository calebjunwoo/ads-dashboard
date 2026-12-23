import type { Evidence, Finding } from "@/lib/diagnosis-core.mjs";
import type { DiagnosisData } from "@/lib/diagnosis";
import { Platform, Severity } from "@/components/sheet";

const RULE_LABEL: Record<Finding["rule"], string> = {
  efficiency_drop: "Efficiency", no_conversions: "No conversions", ctr_decline: "Creative", budget_limited: "Opportunity", pacing: "Budget pacing", tracking_gap: "Tracking",
};

function fmt(currency: string) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 });
  return (e: Evidence, v: number | null) => {
    if (v == null) return "—";
    if (e.format === "money") return money.format(v);
    if (e.format === "money2") return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 2 }).format(v);
    if (e.format === "x") return `${v.toFixed(2)}×`;
    if (e.format === "pct") return `${(v * 100).toFixed(2)}%`;
    return new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(v);
  };
}

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

export default function DiagnosisView({ data }: { data: DiagnosisData }) {
  const show = fmt(data.settings.currency);
  const money = new Intl.NumberFormat("en", { style: "currency", currency: data.settings.currency, maximumFractionDigits: 0 });
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of data.findings) counts[f.severity]++;
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{data.findings.length ? `${data.findings.length} thing${data.findings.length > 1 ? "s" : ""} to look at` : "Nothing stands out"}</h1>
        <p className="lede">The last 7 days ({dateLabel(data.startDate)} – {dateLabel(data.endDate)}) against the 28 days before. Campaigns spending under {money.format(data.minSpend)} a week are not judged; there is too little data to tell noise from change.</p>
      </div>
      {data.findings.length > 0 && <div className="severity-summary" aria-label="Findings by severity">{counts.high > 0 && <span className="sev high">{counts.high} high</span>}{counts.medium > 0 && <span className="sev medium">{counts.medium} medium</span>}{counts.low > 0 && <span className="sev low">{counts.low} low</span>}</div>}
    </div>
    {data.excluded.length > 0 && <div className="notice" role="alert">Not checked: {data.excluded.map(m => `${m.provider} ${m.accountId} (${m.currency})`).join(", ")}, because there is no exchange rate for them yet.</div>}
    {!data.hasData && <div className="empty-state"><h2>No synced data yet</h2><p className="muted">Run the first sync from Connections.</p></div>}
    <ol className="findings">{data.findings.map(f => <li key={f.id} className={`finding ${f.severity}`}>
      <div className="finding-side">
        <Severity level={f.severity} />
        <span>{RULE_LABEL[f.rule]}</span>
        {f.impact > 0 && <span className="impact" title="Rough size of the problem or opportunity over a week">about {money.format(f.impact)} a week</span>}
      </div>
      <div>
        <h2>{f.title}</h2>
        {f.campaignName && <span className="finding-campaign">{f.provider && <Platform provider={f.provider} />}{f.campaignName}</span>}
        <p className="finding-detail">{f.detail}</p>
        <table className="evidence"><thead><tr><th>Measure</th><th>Last 7 days</th><th>Compared with</th></tr></thead>
          <tbody>{f.evidence.map(e => <tr key={e.label}><td>{e.label}</td><td>{show(e, e.recent)}</td><td>{show(e, e.baseline)}{e.baselineLabel ? ` (${e.baselineLabel})` : ""}</td></tr>)}</tbody></table>
        <p className="action"><strong>What to do.</strong> {f.action}</p>
      </div>
    </li>)}</ol>
    <p className="footer-note">Each check is a simple rule on synced numbers, written out in docs/diagnosis.md. They point at where to look; they do not prove a cause. Not checked yet: search impression share and Meta frequency, which are not synced.</p>
  </>;
}
