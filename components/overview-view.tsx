"use client";

import { useMemo, useState } from "react";
import type { CampaignRow, Day, Summary } from "@/lib/overview-core.mjs";
import type { OverviewData } from "@/lib/overview";
import type { Finding } from "@/lib/diagnosis-core.mjs";
import { Delta, Figure, Platform, Row, Severity } from "@/components/sheet";

type Ready = Extract<OverviewData, { needsSetup: false }>;
type Provider = "google" | "meta";
const NAMES: Record<Provider, string> = { google: "Google Ads", meta: "Meta Ads" };
const RANGES = [7, 14, 30, 90];

function formatters(currency: string) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 });
  const money2 = new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 2 });
  const num = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
  const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
  return {
    money: (v: number | null) => (v == null ? "—" : money.format(v)),
    money2: (v: number | null) => (v == null ? "—" : money2.format(v)),
    num: (v: number | null) => (v == null ? "—" : num.format(v)),
    compact: (v: number) => compact.format(v),
    x: (v: number | null) => (v == null ? "—" : `${v.toFixed(2)}×`),
    pct: (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(2)}%`),
  };
}

const dateLabel = (d: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { ...opts, timeZone: "UTC" });

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const w = 88, h = 24;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const points = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
}

function TrendChart({ series, f }: { series: Array<Day & { storeRevenue: number | null }>; f: ReturnType<typeof formatters> }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 960, H = 260, L = 52, R = 52, T = 14, B = 28;
  const iw = W - L - R, ih = H - T - B;
  const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= v) ?? 10 * p; };
  const maxSpend = nice(Math.max(...series.map(d => d.total.spend), 1) * 1.05);
  const hasStore = series.some(d => d.storeRevenue != null);
  const maxRev = nice(Math.max(...series.map(d => Math.max(d.total.revenue, d.storeRevenue ?? 0)), 1) * 1.05);
  const bw = iw / series.length;
  const y = (v: number, max: number) => T + ih - (v / max) * ih;
  const line = series.map((d, i) => `${(L + bw * i + bw / 2).toFixed(1)},${y(d.total.revenue, maxRev).toFixed(1)}`).join(" ");
  const storeLine = series.map((d, i) => `${(L + bw * i + bw / 2).toFixed(1)},${y(d.storeRevenue ?? 0, maxRev).toFixed(1)}`).join(" ");
  const ticks = [0, 0.5, 1].map(t => t * maxSpend);
  const labelEvery = Math.ceil(series.length / 8);
  const active = hover == null ? null : series[hover];
  const total = series.reduce((s, d) => ({ spend: s.spend + d.total.spend, revenue: s.revenue + d.total.revenue }), { spend: 0, revenue: 0 });
  return <div className="chart-wrap"><div className="chart-scroll">
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Daily spend and revenue. Total spend ${f.money(total.spend)}, revenue ${f.money(total.revenue)}.`} onMouseLeave={() => setHover(null)}>
      {ticks.map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t, maxSpend)} y2={y(t, maxSpend)} className="grid" /><text x={L - 8} y={y(t, maxSpend) + 4} textAnchor="end" className="axis">{f.compact(t)}</text><text x={W - R + 8} y={y(t, maxSpend) + 4} className="axis">{f.compact((t / maxSpend) * maxRev)}</text></g>)}
      {series.map((d, i) => {
        const x = L + bw * i + bw * 0.15, w = bw * 0.7;
        const gy = y(d.google.spend, maxSpend), my = y(d.google.spend + d.meta.spend, maxSpend);
        return <g key={d.date} onMouseEnter={() => setHover(i)}>
          <rect x={L + bw * i} y={T} width={bw} height={ih} fill="transparent" />
          <rect x={x} y={gy} width={w} height={T + ih - gy} className={`bar google ${hover === i ? "on" : ""}`} rx="2" />
          <rect x={x} y={my} width={w} height={gy - my} className={`bar meta ${hover === i ? "on" : ""}`} rx="2" />
          {i % labelEvery === 0 && <text x={L + bw * i + bw / 2} y={H - 8} textAnchor="middle" className="axis">{dateLabel(d.date)}</text>}
        </g>;
      })}
      <polyline points={line} className="revenue-line" />
      {hasStore && <polyline points={storeLine} className="store-line" />}
    </svg></div>
    <div className="chart-legend"><span><i className="swatch google" />Google Ads spend</span><span><i className="swatch meta" />Meta Ads spend</span><span><i className="swatch line" />Platform-reported revenue (right axis)</span>{hasStore && <span><i className="swatch store" />Store revenue (right axis)</span>}</div>
    {active && <div className="chart-tip" role="status"><strong>{dateLabel(active.date, { weekday: "short", day: "numeric", month: "short" })}</strong> Spend {f.money(active.total.spend)} (Google {f.money(active.google.spend)}, Meta {f.money(active.meta.spend)}), platform revenue {f.money(active.total.revenue)}{active.storeRevenue != null && <>, store revenue {f.money(active.storeRevenue)}</>}, ROAS {f.x(active.total.spend ? active.total.revenue / active.total.spend : null)}</div>}
  </div>;
}

type SortKey = "campaignName" | "spend" | "revenue" | "roas" | "conversions" | "cpa" | "ctr";

function CampaignTable({ rows, f }: { rows: CampaignRow[]; f: ReturnType<typeof formatters> }) {
  const [filter, setFilter] = useState<"all" | Provider>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "spend", dir: -1 });
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter(r => (filter === "all" || r.provider === filter) && (!q || r.campaignName.toLowerCase().includes(q)))
      .sort((a, b) => {
        const av = a[sort.key], bv = b[sort.key];
        if (av == null) return 1;
        if (bv == null) return -1;
        return (typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number)) * sort.dir;
      });
  }, [rows, filter, query, sort]);
  const head = (key: SortKey, label: string) => <th aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}><button className="th-sort" onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "campaignName" ? 1 : -1 }))}>{label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button></th>;
  return <Row id="campaigns-title" label={<>Campaigns <span className="muted">({shown.length})</span></>}>
    <div className="row-tools">
      <div className="seg" role="group" aria-label="Filter by platform">{(["all", "google", "meta"] as const).map(v => <button key={v} className={filter === v ? "active" : ""} aria-pressed={filter === v} onClick={() => setFilter(v)}>{v === "all" ? "All" : NAMES[v]}</button>)}</div>
      <input className="search" type="search" placeholder="Search campaigns" aria-label="Search campaigns" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {shown.length ? <div className="table-scroll"><table>
      <thead><tr>{head("campaignName", "Campaign")}<th>Daily spend</th>{head("spend", "Spend")}{head("revenue", "Revenue")}{head("roas", "ROAS")}{head("conversions", "Conv.")}{head("cpa", "CPA")}{head("ctr", "CTR")}</tr></thead>
      <tbody>{shown.map(r => <tr key={`${r.provider}-${r.accountId}-${r.campaignId}`}>
        <td><div className="campaign-cell"><Platform provider={r.provider} /><span>{r.campaignName}</span></div></td>
        <td className={`spark-cell ${r.provider}`}><Sparkline values={r.spendByDay} /></td>
        <td>{f.money(r.spend)}<Delta value={r.change.spend} neutral /></td>
        <td>{f.money(r.revenue)}<Delta value={r.change.revenue} /></td>
        <td>{f.x(r.roas)}<Delta value={r.change.roas} /></td>
        <td>{f.num(r.conversions)}<Delta value={r.change.conversions} /></td>
        <td>{f.money2(r.cpa)}<Delta value={r.change.cpa} lowerIsBetter /></td>
        <td>{f.pct(r.ctr)}<Delta value={r.change.ctr} /></td>
      </tr>)}</tbody>
    </table></div> : <div className="empty">No campaigns match. Clear the search or pick All.</div>}
  </Row>;
}

export default function OverviewView({ data, basePath, findings = [], diagnosisHref }: { data: Ready; basePath: string; findings?: Finding[]; diagnosisHref?: string }) {
  const f = formatters(data.settings.currency);
  const t: Summary = data.totals;
  const share = (p: Provider) => (t.spend ? (data.channels.find(c => c.provider === p)?.spend ?? 0) / t.spend : 0);
  const rangeText = `${dateLabel(data.range.startDate, { day: "numeric", month: "short", year: "numeric" })} – ${dateLabel(data.range.endDate, { day: "numeric", month: "short", year: "numeric" })}`;
  const top = findings.slice(0, 3);
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{rangeText}</h1>
        <p className="lede">Against the previous {data.series.length} days. Amounts in {data.settings.currency}, days in {data.settings.timeZone.replaceAll("_", " ")}.{data.lastSync && ` Last synced ${new Date(data.lastSync).toLocaleString("en", { timeZone: data.settings.timeZone, dateStyle: "medium", timeStyle: "short" })}.`}</p>
      </div>
      <nav className="seg" aria-label="Date range">{RANGES.map(d => <a key={d} className={data.range.days === d ? "active" : ""} aria-current={data.range.days === d ? "page" : undefined} href={`${basePath}?days=${d}`}>{d} days</a>)}</nav>
    </div>
    {!data.hasData ? <div className="empty-state"><h2>No data for this range yet</h2><p className="muted">Add ad accounts under Connections and run the first sync. The daily sync fills this page from then on.</p><a className="button primary" href="/dashboard">Open Connections</a></div> : <>
      <dl className="figures" aria-label="Key figures">
        <Figure label="Spend" value={f.money(t.spend)}><Delta value={data.change.spend} neutral /></Figure>
        <Figure label="Platform revenue" value={f.money(t.revenue)}><Delta value={data.change.revenue} /></Figure>
        <Figure label="ROAS" value={f.x(t.roas)}><Delta value={data.change.roas} /></Figure>
        <Figure label="Conversions" value={f.num(t.conversions)}><Delta value={data.change.conversions} /></Figure>
        <Figure label="Cost per conversion" value={f.money2(t.cpa)}><Delta value={data.change.cpa} lowerIsBetter /></Figure>
        <Figure label="Click-through rate" value={f.pct(t.ctr)}><Delta value={data.change.ctr} /></Figure>
      </dl>
      {top.length > 0 && diagnosisHref && <Row id="look-title" label="This week" note="Last 7 days against the 28 before">
        <ul className="week">{top.map(fi => <li key={fi.id}><Severity level={fi.severity} /><span><span className="what">{fi.title}</span>{fi.campaignName && <span className="where">, {fi.campaignName}</span>}</span><span className="impact">{fi.impact > 0 ? `about ${f.money(fi.impact)} a week` : ""}</span></li>)}</ul>
        <a className="more" href={diagnosisHref}>{findings.length > top.length ? `See all ${findings.length} findings` : "Open the diagnosis"}</a>
      </Row>}
      {data.missingRates.length > 0 && <div className="notice" role="alert">Left out of the totals: {data.missingRates.map(m => `${m.provider === "google" ? "Google Ads" : "Meta Ads"} ${m.accountId} (${m.currency})`).join(", ")}. There is no {data.settings.currency} exchange rate for these accounts yet. Run a sync, or set a manual rate in Connections.</div>}
      {data.store ? <Row id="store-title" label="What the store recorded" note={`From ${data.store.source}, after refunds`}>
        <dl className="figures" style={{ "--n": 5 } as React.CSSProperties}>
          <Figure label="Store revenue" value={f.money(data.store.storeRevenue)}><Delta value={data.store.change.storeRevenue} /></Figure>
          <Figure label="Orders" value={f.num(data.store.orders)}><Delta value={data.store.change.orders} /></Figure>
          <Figure label="MER (store revenue ÷ spend)" value={f.x(data.store.mer)}><Delta value={data.store.change.mer} /></Figure>
          <Figure label="Ad cost per order" value={f.money2(data.store.costPerOrder)}><Delta value={data.store.change.costPerOrder} lowerIsBetter /></Figure>
          <Figure label="Platforms claim" value={f.x(data.store.claimRatio)}><Delta value={data.store.change.claimRatio} lowerIsBetter /> of store revenue</Figure>
        </dl>
        {data.store.claimRatio != null && data.store.claimRatio > 1.2 && <p className="claim-note">Google and Meta together report {f.x(data.store.claimRatio)} the revenue the store took. Both count the same sale when a buyer saw ads on each, and view-through conversions add more. Judge total efficiency on MER; use platform ROAS to compare campaigns within one platform.</p>}
      </Row> : !data.demo && <p className="connect-hint"><strong>Add your store to see real revenue next to these numbers.</strong> <span className="muted">Connect Shopify or GA4 under Connections.</span></p>}
      <Row id="trend-title" label="Day by day"><TrendChart series={data.series} f={f} /></Row>
      <Row id="platforms-title" label="By platform">
        <div className="platforms">{data.channels.map(c => <div key={c.provider} className="platform">
          <h3><Platform provider={c.provider} />{NAMES[c.provider]}<span className="share">{Math.round(share(c.provider) * 100)}% of spend</span></h3>
          <div className="share-bar"><i className={c.provider} style={{ width: `${share(c.provider) * 100}%` }} /></div>
          <dl className="figures">
            <Figure label="Spend" value={f.money(c.spend)}><Delta value={c.change.spend} neutral /></Figure>
            <Figure label="ROAS" value={f.x(c.roas)}><Delta value={c.change.roas} /></Figure>
            <Figure label="Cost per conv." value={f.money2(c.cpa)}><Delta value={c.change.cpa} lowerIsBetter /></Figure>
            <Figure label="Conversions" value={f.num(c.conversions)}><Delta value={c.change.conversions} /></Figure>
          </dl>
        </div>)}</div>
      </Row>
      <CampaignTable rows={data.campaigns} f={f} />
      <p className="footer-note">Revenue and conversions are as each platform reports them. Meta counts purchases (leads when a campaign has no purchases); Google counts the account&apos;s primary conversions. Both platforms can claim the same sale, so their totals can exceed real orders. MER uses the store&apos;s own revenue, so it does not double count.</p>
    </>}
  </>;
}
