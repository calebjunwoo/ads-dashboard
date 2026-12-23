import type { CustomerCampaign, CustomerEconomics, Economics, Verdict } from "@/lib/economics-core.mjs";
import type { EconomicsData, Week } from "@/lib/economics";
import { Figure, Platform, Row } from "@/components/sheet";

const dateLabel = (d: string, year = false) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const x = (v: number | null) => (v == null ? "—" : `${v.toFixed(2)}×`);
const pct = (v: number | null, digits = 1) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);
const months = (v: number | null) => (v == null ? "—" : v === Infinity ? "never" : v < 1 ? "under a month" : `${v.toFixed(1)} months`);
const cap = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}`;
const TONE: Record<Verdict, string> = { within: "up", above: "down", unclear: "flat", unknown: "flat" };

function moneyOf(currency: string) {
  const make = (digits: number) => { const n = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: digits }); return (v: number | null) => (v == null ? "—" : n.format(v)); };
  return { whole: make(0), fine: make(2) };
}

/** Margin left after ads, week by week: above the line the ads paid for themselves, below it they did not. */
function MarginWeeks({ weeks, money }: { weeks: Week[]; money: (v: number | null) => string }) {
  const W = 960, H = 200, L = 8, R = 8, T = 22, B = 26;
  const values = weeks.map(w => w.margin - w.spend);
  const hi = Math.max(...values, 0), lo = Math.min(...values, 0), span = hi - lo || 1;
  const y = (v: number) => T + ((hi - v) / span) * (H - T - B);
  const bw = (W - L - R) / weeks.length;
  return <div className="chart-scroll"><svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Margin after ads by week, from ${money(values[0])} to ${money(values.at(-1)!)}.`}>
    {weeks.map((w, i) => {
      const v = values[i], top = Math.min(y(v), y(0)), cx = L + bw * i + bw / 2;
      return <g key={w.start}>
        <title>{`${dateLabel(w.start)} to ${dateLabel(w.end)}: margin ${money(w.margin)}, spend ${money(w.spend)}`}</title>
        <rect x={L + bw * i + bw * 0.18} y={top} width={bw * 0.64} height={Math.max(1, Math.abs(y(v) - y(0)))} className={v >= 0 ? "margin-up" : "margin-down"} />
        <text x={cx} y={v >= 0 ? top - 6 : y(v) + 14} textAnchor="middle" className="axis strong">{money(v)}</text>
        <text x={cx} y={H - 6} textAnchor="middle" className="axis">{dateLabel(w.end)}</text>
      </g>;
    })}
    <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="zero" />
  </svg></div>;
}

function StoreView({ data, inputs, money }: { data: NonNullable<Extract<EconomicsData, { needsInputs: false }>["store"]>; inputs: Economics; money: ReturnType<typeof moneyOf> }) {
  const change = data.contribution - data.before.contribution;
  const VERDICT: Record<Verdict, string> = { within: "Pays for itself", above: "Loses money", unclear: "Too few orders to tell", unknown: "" };
  return <>
    <dl className="figures" style={{ "--n": 4 } as React.CSSProperties} aria-label="Key figures">
      <Figure label="Margin after ads" value={money.whole(data.contribution)}><span className={`delta ${change >= 0 ? "up" : "down"}`}>{change >= 0 ? "+" : "\u2212"}{money.whole(Math.abs(change))}</span> on the 28 days before</Figure>
      <Figure label="MER now" value={x(data.mer)}>was {x(data.before.mer)}</Figure>
      <Figure label="MER to break even" value={x(data.breakEven)}>at a {pct(inputs.grossMargin, 0)} margin</Figure>
      <Figure label="Real share of claimed revenue" value={pct(data.calibration, 0)}>{data.fromStore ? "store revenue ÷ platform claims" : "no store connected: claims taken as they are"}</Figure>
    </dl>
    {!data.fromStore && <div className="notice">Connect Shopify or GA4 to base this on real revenue. Platform claims usually run ahead of it.</div>}
    {data.weeks.length > 1 && <Row id="weeks-title" label="Margin after ads" note="By week ending on the date shown"><MarginWeeks weeks={data.weeks} money={money.whole} /></Row>}
    <Row id="pays-title" label="Which campaigns pay" note={`Break-even is ${x(data.breakEven)}`}>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Campaign</th><th scope="col">Spend</th><th scope="col">ROAS, platform</th><th scope="col">ROAS, scaled to the store</th><th scope="col">Margin after ads</th><th scope="col">Verdict</th></tr></thead>
        <tbody>{data.campaigns.map(c => <tr key={c.unitId}>
          <th scope="row"><span className="campaign-cell"><Platform provider={c.provider} />{c.campaignName}</span></th>
          <td>{money.whole(c.spend)}</td><td className="muted">{x(c.platformRoas)}</td><td>{x(c.realRoas)}</td>
          <td><span className={`delta plain ${c.contribution >= 0 ? "up" : "down"}`}>{c.contribution >= 0 ? "" : "\u2212"}{money.whole(Math.abs(c.contribution))}</span></td>
          <td><span className={`delta plain ${TONE[c.verdict]}`}>{VERDICT[c.verdict]}</span></td>
        </tr>)}</tbody>
      </table></div>
      <p className="muted bridge-note">Platform claims are scaled down by the same share for every campaign, so a campaign that only collects sales others started (brand search, retargeting) still looks better here than it is. A holdout test is the way to find out. A verdict is given only when the whole likely range is on one side of break-even.{data.withoutRevenue.length > 0 && ` Left out because they report no revenue: ${data.withoutRevenue.map(c => c.campaignName).join(", ")}.`}</p>
    </Row>
    <p className="footer-note">Margin here is what is left of an order after product, shipping and payment costs, before ads. Salaries, rent and later orders from the same customer are not counted: a store with loyal customers can afford to lose a little on the first order.</p>
  </>;
}

/** Cost per customer with its likely range against the target, one line per campaign, on a log scale. */
function CostRanges({ campaigns, target, money }: { campaigns: CustomerCampaign[]; target: number; money: (v: number | null) => string }) {
  const known = campaigns.filter(c => c.cac != null);
  const lows = known.map(c => c.cacLow!), highs = known.map(c => c.cacHigh ?? c.cac! * 3);
  const lo = Math.log(Math.min(...lows, target) * 0.8), hi = Math.log(Math.min(Math.max(...highs, target) * 1.15, Math.max(target, ...known.map(c => c.cacLow!)) * 6));
  const at = (v: number) => `${Math.min(100, Math.max(0, ((Math.log(v) - lo) / (hi - lo)) * 100))}%`;
  return <div className="ranges" role="group" aria-label={`Cost per customer by campaign against a target of ${money(target)}`}>
    <div className="range-head" aria-hidden="true"><span /><span className="range-track"><em style={{ left: at(target) }}>target {money(target)}</em></span><span /></div>
    {known.map(c => <div className="range-row" key={c.unitId}>
      <span className="campaign-cell"><Platform provider={c.provider} /><span>{c.campaignName}</span></span>
      <span className={`range-track ${TONE[c.verdict]}`} aria-hidden="true">
        <b style={{ left: at(target) }} />
        <i style={{ left: at(c.cacLow!), right: `calc(100% - ${at(c.cacHigh ?? Infinity)})` }} />
        {c.customers >= 1 && <s style={{ left: at(c.cac!) }} />}
      </span>
      <span className="range-value">{c.customers >= 1 ? money(c.cac) : `over ${money(c.cacLow)}`}<small>{c.customers < 1 ? "no customers yet" : `${money(c.cacLow)} to ${c.cacHigh == null ? "unknown" : money(c.cacHigh)}`}</small></span>
    </div>)}
  </div>;
}

function CustomerView({ data, inputs, noun, money }: { data: CustomerEconomics; inputs: Economics; noun: string; money: ReturnType<typeof moneyOf> }) {
  const t = data.totals;
  const VERDICT: Record<Verdict, string> = { within: "Within target", above: "Above target", unclear: "Too early to tell", unknown: `No ${noun}s matched` };
  const withLeads = data.campaigns.filter(c => c.costPerConversion != null);
  const cheapest = [...withLeads].sort((a, b) => a.costPerConversion! - b.costPerConversion!)[0];
  const best = withLeads.find(c => c.cac != null && c.customers >= 1);
  const flipped = cheapest && best && cheapest.unitId !== best.unitId && cheapest.cac! > best.cac!;
  return <>
    <dl className="figures" style={{ "--n": 5 } as React.CSSProperties} aria-label="Key figures">
      <Figure label="A customer is worth" value={money.whole(data.value)}>gross margin over {inputs.horizonMonths} months</Figure>
      <Figure label="Most to pay for one" value={money.whole(data.target)}>to earn it back in {inputs.paybackMonths} months</Figure>
      <Figure label="Cost per customer" value={money.whole(t.cac)}>{t.cac != null && <span className={`delta ${t.cac <= data.target ? "up" : "down"}`}>{Math.round(Math.abs(t.cac / data.target - 1) * 100)}% {t.cac <= data.target ? "under" : "over"} that</span>}</Figure>
      <Figure label="Earned back in" value={months(t.payback)}>{x(t.valueToCost)} its cost in the end</Figure>
      <Figure label={`${cap(noun)}s that become customers`} value={pct(t.customerRate)}>{Math.round(t.customers).toLocaleString("en")} of {Math.round(t.leads).toLocaleString("en")}</Figure>
    </dl>
    {flipped && <p className="claim-note">{cheapest.campaignName} brings the cheapest {noun}s, at {money.fine(cheapest.costPerConversion)}. {cheapest.customers < 1
      ? `None of them has become a customer yet, so one costs at least ${money.whole(cheapest.cacLow)}`
      : `A customer from it costs ${money.whole(cheapest.cac)}`}, against {money.whole(best.cac)} from {best.campaignName}, whose {noun}s cost {money.fine(best.costPerConversion)}.</p>}
    <Row id="cac-title" label="What a customer costs" note="Dot: best estimate. Bar: likely range"><CostRanges campaigns={data.campaigns} target={data.target} money={money.whole} /></Row>
    <Row id="funnel-title" label={`From ${noun} to customer`} note={`${cap(noun)}s from ${data.cohortStart ? dateLabel(data.cohortStart) : "the start"} to ${dateLabel(data.cohortEnd)}`}>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Campaign</th><th scope="col">Spend</th><th scope="col">{cap(noun)}s</th><th scope="col">Cost per {noun}</th>{data.twoSteps && <><th scope="col">Qualified</th><th scope="col">Cost per qualified</th></>}<th scope="col">Become customers</th><th scope="col">Earned back in</th><th scope="col">Verdict</th></tr></thead>
        <tbody>{data.campaigns.map(c => <tr key={c.unitId}>
          <th scope="row"><span className="campaign-cell"><Platform provider={c.provider} />{c.campaignName}</span></th>
          <td>{money.whole(c.spend)}</td><td>{Math.round(c.leads).toLocaleString("en")}</td><td>{money.fine(c.costPerConversion)}</td>
          {data.twoSteps && <><td>{pct(c.qualifiedRate, 0)}</td><td>{money.whole(c.costPerQualified)}</td></>}
          <td>{pct(c.customerRate)}<span className="delta flat">{Math.round(c.customers)} so far</span></td>
          <td>{c.customers < 1 ? "—" : months(c.payback)}</td>
          <td><span className={`delta plain ${TONE[c.verdict]}`}>{VERDICT[c.verdict]}</span></td>
        </tr>)}</tbody>
      </table></div>
      <p className="muted bridge-note">Only {noun}s at least {inputs.customerDays} days old are counted, because newer ones have not had time to decide. Campaigns with few {noun}s are pulled toward the account&apos;s average rate{data.twoSteps ? `, and the rate is worked out in two steps (${noun} to qualified, qualified to customer), since there are far more of the first` : ""}; two customers out of three {noun}s is luck, not a 67% rate.</p>
      {data.unmatched.length > 0 && <div className="notice">Not counted, because no single campaign has this name or ID: {data.unmatched.slice(0, 8).join(", ")}{data.unmatched.length > 8 && ` and ${data.unmatched.length - 8} more`}.</div>}
    </Row>
    <p className="footer-note">A customer&apos;s worth is monthly revenue × margin, with {pct(inputs.monthlyChurn)} leaving each month, counted for {inputs.horizonMonths} months. The planner uses the same numbers, so it moves budget toward customers rather than toward cheap {noun}s.</p>
  </>;
}

export default function EconomicsView({ data }: { data: Extract<EconomicsData, { needsSetup: false }> }) {
  if (data.needsInputs) return <div className="empty-state"><h1 className="page-title">What does a sale earn you?</h1><p className="muted">Choose the business type and enter the margin under Connections. This page then shows which campaigns pay for themselves.</p><a className="button primary" href="/dashboard#economics">Open Connections</a></div>;
  const money = moneyOf(data.currency);
  return <>
    <div className="overview-head"><div>
      <h1 className="page-title">{data.store ? (data.store.contribution >= 0 ? "The ads paid for themselves" : "The ads cost more than they earned") : data.customers ? (data.customers.totals.cac != null && data.customers.totals.cac <= data.customers.target ? "New customers pay back in time" : "New customers cost too much") : `What becomes of your ${data.noun}s?`}</h1>
      <p className="lede">{data.store ? `${dateLabel(data.startDate, true)} to ${dateLabel(data.endDate, true)}, 28 days. Amounts in ${data.currency}.` : `Cost per customer, not per ${data.noun}. Amounts in ${data.currency}.`}</p>
    </div></div>
    {data.store ? <StoreView data={data.store} inputs={data.inputs} money={money} />
      : data.customers ? <CustomerView data={data.customers} inputs={data.inputs} noun={data.noun} money={money} />
      : <div className="empty-state"><p>Upload a CSV of {data.noun}s with their date, campaign and whether they became customers, from your CRM or billing system. Names and emails are dropped on arrival.</p><a className="button primary" href="/dashboard#economics">Upload under Connections</a></div>}
  </>;
}
