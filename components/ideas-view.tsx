import type { IdeasData } from "@/lib/ideas";
import type { AdCheck, Comparison, IdeaRow, PaymentCheck } from "@/lib/ideas-core.mjs";
import type { LinkStatus } from "@/lib/idea-id-core.mjs";
import { Figure, Platform, Row } from "@/components/sheet";

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" });
const x = (v: number | null) => (v == null ? "—" : `${v.toFixed(2)}×`);
const pct = (v: number | null, digits = 0) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);
const signed = (v: number) => { if (v === Infinity) return "no total"; const s = (Math.abs(v) * 100).toFixed(1); return `${s === "0.0" ? "" : v > 0 ? "+" : "\u2212"}${s}%`; };
const moneyIn = (currency: string, digits = 0) => { const f = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: digits }); return (v: number | null) => (v == null ? "—" : f.format(v)); };

const TONE = { within: "up", above: "down", unclear: "flat", early: "flat", untraced: "flat", unknown: "flat" } as const;
const FIX: Record<LinkStatus, string> = {
  linked: "",
  name_only: "The link has no ID, so its customers arrive as unknown. Add it to the link.",
  link_only: "The name has no ID. The link decides; add it to the name so people can see it too.",
  conflict: "The name and the link carry different IDs. Counted as unknown until they agree.",
  none: "No ID in the name or the link.",
  unchecked: "The link could not be read, so check it by hand.",
};

/** Our total beside someone else's, with the gap in money and percent. */
function Gap({ c, money, empty }: { c: Comparison; money: (v: number | null) => string; empty: string }) {
  if (c.theirs == null) return <><td className="muted">{empty}</td><td className="muted">—</td></>;
  return <><td>{money(c.theirs)}</td><td><span className={`delta plain ${c.matches ? "up" : "down"}`}>{signed(c.share!)}</span><span className="delta flat">{money(c.difference)}</span></td></>;
}

function Checks({ ads, payments, demo }: { ads: AdCheck[]; payments: PaymentCheck[]; demo: boolean }) {
  const NAME = { google: "Google Ads", meta: "Meta Ads" };
  const empty = demo ? "—" : "not entered";
  const hasStore = payments.some(p => p.store.theirs != null);
  return <>
    <div className="table-scroll"><table className="checks">
      <thead><tr><th scope="col">Ad spend</th><th scope="col">This app</th><th scope="col">Read off the ad platform</th><th scope="col">Difference</th><th scope="col">Traced to single ads</th></tr></thead>
      <tbody>{ads.map(c => { const money = moneyIn(c.currency, 2); return <tr key={`${c.month}${c.kind}${c.accountId}`}>
        <th scope="row">{monthLabel(c.month)}, {NAME[c.kind]}{!demo && <small className="muted"> {c.accountId}</small>}</th>
        <td>{money(c.ours)}</td><Gap c={c} money={money} empty={empty} /><td>{pct(c.ours ? c.byAd / c.ours : null)}</td>
      </tr>; })}</tbody>
    </table></div>
    {payments.length > 0 && <div className="table-scroll"><table className="checks">
      <thead><tr><th scope="col">Payments, after refunds</th><th scope="col">This app</th>{hasStore && <><th scope="col">Shopify</th><th scope="col">Difference</th></>}<th scope="col">Read off the payment provider</th><th scope="col">Difference</th></tr></thead>
      <tbody>{payments.map(c => { const money = moneyIn(c.currency, 2); return <tr key={`${c.month}${c.currency}`}>
        <th scope="row">{monthLabel(c.month)}, {c.currency}</th><td>{money(c.ours)}</td>
        {hasStore && <Gap c={c.store} money={money} empty="no data" />}<Gap c={c} money={money} empty={empty} />
      </tr>; })}</tbody>
    </table></div>}
    <p className="muted bridge-note">Whole months, in each account&apos;s own currency. Green is within 1%. The ad platforms&apos; own screens are the outside check: this app cannot grade its own numbers. The usual causes of a gap are a month that Ads Manager shows in another time zone, an account that is not connected, and orders whose webhook never arrived. A refund counts in the month it was paid out; Shopify takes it off the month of the order.</p>
  </>;
}

export default function IdeasView({ data }: { data: IdeasData }) {
  if (data.state === "setup") return <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div>;
  if (data.state === "inputs") return <div className="empty-state"><h1 className="page-title">What does a sale earn you?</h1><p className="muted">Payback is counted in margin, so this page needs the business type and the margin first.</p><a className="button primary" href="/dashboard#economics">Open Connections</a></div>;
  const { table: t, inputs, checks } = data, money = moneyIn(data.currency), store = inputs.model === "store";
  const told = t.ideas.filter(r => r.payback != null), best = told[0], paying = told.filter(r => r.verdict === "within").length;
  const VERDICT: Record<IdeaRow["verdict"], string> = { within: store ? "Money back" : "On pace", above: store ? "Not earned back" : "Behind pace", unclear: "Too close to tell", early: "Too early", untraced: "Fix its links first", unknown: "" };
  const gaps = [...checks.ads, ...checks.payments.flatMap(p => [p, p.store])].filter(c => c.share != null);
  const off = gaps.filter(c => !c.matches).length;
  const line = (r: IdeaRow) => <tr key={r.ideaId ?? "unknown"}>
    <th scope="row">{r.ideaId ? <><span className="idea-id">{r.ideaId}</span> {r.name}</> : "Unknown"}</th>
    <td>{r.ideaId ? <><strong>{x(r.payback)}</strong>{r.low != null && <span className="delta flat">{r.high == null ? `from ${x(r.low)}` : `${r.low.toFixed(2)} to ${x(r.high)}`}</span>}</> : "—"}</td>
    <td><span className={`delta plain ${TONE[r.verdict]}`}>{VERDICT[r.verdict]}</span></td>
    <td>{money(r.spend)}</td><td>{r.customers.toLocaleString("en")}</td><td>{money(r.costPerCustomer)}</td><td>{money(r.margin)}</td>
    <td>{r.ideaId ? x(r.paybackSoFar) : "—"}<span className="delta flat">on {money(r.totalSpend)}</span></td>
  </tr>;
  return <>
    <div className="overview-head"><div>
      <h1 className="page-title">{!data.hasPayments ? "Which idea brought the customer?" : best ? `${best.ideaId} earns back the most` : "No idea is old enough to judge"}</h1>
      <p className="lede">What new customers earned in their first {t.windowDays} days, after costs, for each {data.currency} spent on the idea that brought them.</p>
    </div></div>
    {data.warnings.map(w => <div className="notice" key={w}>{w}</div>)}
    {!data.hasPayments && <div className="notice">No payments yet, so there is nothing to divide the spend by. Connect the tracking server, or upload a CSV of payments below.</div>}
    {!data.hasAds && <div className="notice">No spend by single ad yet. It arrives with the next sync; until then spend goes by the ID in the campaign&apos;s name.</div>}
    <dl className="figures" style={{ "--n": 4 } as React.CSSProperties} aria-label="Key figures">
      <Figure label={store ? "Ideas that earned their money back" : "Ideas on pace"} value={`${paying} of ${told.length}`}>{store ? `in ${t.windowDays} days, across the likely range` : `${x(t.goal)} by day ${t.windowDays} pays back in ${inputs.paybackMonths} months`}</Figure>
      <Figure label="Spend with an ID" value={pct(t.spendWithId)}>{money(t.unknown.totalSpend)} unknown</Figure>
      <Figure label="New customers with an ID" value={pct(t.customersWithId)}>the rest found you another way, or lost it</Figure>
      <Figure label="Checks against outside totals" value={gaps.length ? `${gaps.length - off} of ${gaps.length}` : "none yet"}>{gaps.length ? "agree within 1%" : "enter a month's total below"}</Figure>
    </dl>
    {(t.ideas.length > 0 || t.unknown.totalSpend > 0) && <Row id="payback-title" label={`${t.windowDays}-day payback by idea`} note={t.start && t.start <= t.matureEnd ? `Spend from ${dateLabel(t.start)} to ${dateLabel(t.matureEnd)}` : `Needs ${t.windowDays + t.lag} days of history`}>
      <div className="table-scroll"><table className="ideas-table">
        <thead><tr><th scope="col">Idea</th><th scope="col">Payback</th><th scope="col">Verdict</th><th scope="col">Spend</th><th scope="col">New customers</th><th scope="col">Cost per customer</th><th scope="col">Margin, {t.windowDays} days</th><th scope="col">So far, all spend</th></tr></thead>
        <tbody>{t.ideas.map(line)}{line(t.unknown)}</tbody>
        <tfoot><tr><th scope="row">Total</th><td /><td /><td>{money(t.totals.spend)}</td><td>{t.totals.customers.toLocaleString("en")}</td><td /><td>{money(t.totals.margin)}</td><td>{money(t.totals.totalSpend)}</td></tr></tfoot>
      </table></div>
      <p className="muted bridge-note">{store ? "At 1.00× the idea has its money back." : `Nobody pays back a subscription in ${t.windowDays} days. A customer who will earn their cost back in ${inputs.paybackMonths} months, as set under Connections, has returned ${x(t.goal)} by then, so that is the bar.`} Only spend old enough for every customer to have had {t.windowDays} days counts toward payback{t.lag > 0 && `, with ${t.lag} days allowed between the click and the first payment`}; &ldquo;so far&rdquo; includes the rest, whose customers are still buying. A verdict is given when the whole likely range is on one side of the bar.{t.ideas.some(r => r.verdict === "untraced") && <> &ldquo;Fix its links first&rdquo;: part of the spend went through links without the ID, so customers are missing and the real payback is higher than shown.</>}</p>
      <p className="muted bridge-note">A customer belongs to the idea on their first payment. &ldquo;Unknown&rdquo; has no payback because its customers are mostly people no ad brought.{t.returning > 0 && ` ${t.returning.toLocaleString("en")} returning customers are left out.`} This shows which idea a customer came through, not that they would have stayed away without it; only a holdout test does.</p>
    </Row>}
    {(checks.ads.length > 0 || checks.payments.length > 0) && <Row id="checks-title" label="Does it add up?" note="Against totals from outside"><Checks ads={checks.ads} payments={checks.payments} demo={!!data.demo} /></Row>}
    {data.hasAds && <Row id="trail-title" label="Where the trail breaks" note="Ads of the last 30 days">
      {data.broken.length === 0 ? <p>Every ad carries the same ID in its name and its link.</p> : <div className="table-scroll"><table>
        <thead><tr><th scope="col">Ad</th><th scope="col">Spend</th><th scope="col">Counted as</th><th scope="col" className="left">What to do</th></tr></thead>
        <tbody>{data.broken.slice(0, 12).map((b, i) => <tr key={i}>
          <th scope="row"><span className="campaign-cell"><Platform provider={b.provider} /><span>{b.name}<small className="muted idea-campaign">{b.campaignName}</small></span></span></th>
          <td>{money(b.spend)}</td><td>{b.ideaId ?? "unknown"}</td><td className="fix">{FIX[b.status]}</td>
        </tr>)}</tbody>
      </table></div>}
      {data.broken.length > 12 && <p className="muted bridge-note">And {data.broken.length - 12} more, smaller ones.</p>}
    </Row>}
  </>;
}
