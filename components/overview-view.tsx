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

const BRIDGE_LABEL = { cpc: "Cost per click", cvr: "Conversion rate", rpc: "Revenue per conversion" } as const;

/** How ROAS got from last period to this one: the change split into cost per click, conversion rate and revenue per conversion. */
function RoasBridge({ bridge, f }: { bridge: NonNullable<Ready["bridge"]>; f: ReturnType<typeof formatters> }) {
  const show = (key: keyof typeof BRIDGE_LABEL, v: number) => (key === "cvr" ? f.pct(v) : f.money2(v));
  const largest = Math.max(...bridge.steps.map(s => Math.abs(s.effect)), 1e-9);
  const signed = (v: number) => (Math.abs(v) < 0.005 ? "0.00×" : `${v > 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(2)}×`);
  return <>
    <p className="bridge-line">ROAS went from <strong>{f.x(bridge.from)}</strong> to <strong>{f.x(bridge.to)}</strong> ({signed(bridge.to - bridge.from)}).</p>
    <ul className="bridge" aria-label="Effect of each measure on ROAS">{bridge.steps.map(s => <li key={s.key}>
      <span className="bridge-what">{BRIDGE_LABEL[s.key]}<small>{show(s.key, s.from)} → {show(s.key, s.to)}</small></span>
      <span className={`effect-bar ${s.effect < 0 ? "down" : "up"}`} aria-hidden="true"><i style={{ width: `${(Math.abs(s.effect) / largest) * 50}%` }} /></span>
      <span className={`delta ${Math.abs(s.effect) < 0.005 ? "flat" : s.effect < 0 ? "down" : "up"}`}>{signed(s.effect)}</span>
    </li>)}</ul>
    <p className="muted bridge-note">Worked out in this order: cost per click first, then conversion rate, then revenue per conversion. The three add up to the whole change; another order would share it out a little differently.</p>
  </>;
}

/** Impressions to clicks to conversions, with the rate at each step against the previous period. */
function Funnel({ now, before, f }: { now: Summary; before: Summary; f: ReturnType<typeof formatters> }) {
  const steps = [
    { label: "Impressions", value: now.impressions, prev: before.impressions, rate: null, prevRate: null, rateLabel: "" },
    { label: "Clicks", value: now.clicks, prev: before.clicks, rate: now.ctr, prevRate: before.ctr, rateLabel: "CTR" },
    { label: "Conversions", value: now.conversions, prev: before.conversions, rate: now.cvr, prevRate: before.cvr, rateLabel: "conv. rate" },
  ];
  const change = (a: number | null, b: number | null) => (a == null || b == null || b === 0 ? null : a / b - 1);
  return <table className="funnel">
    <thead><tr><th scope="col">Step</th><th scope="col">This period</th><th scope="col">Rate from the step before</th></tr></thead>
    <tbody>{steps.map(s => <tr key={s.label}>
      <th scope="row">{s.label}</th>
      <td>{f.num(s.value)}<span className="delta flat">was {f.num(s.prev)}</span></td>
      <td>{s.rate == null ? "" : <>{f.pct(s.rate)} <span className="muted">{s.rateLabel}</span><span className="delta flat">was {f.pct(s.prevRate)}</span><Delta value={change(s.rate, s.prevRate)} /></>}</td>
    </tr>)}</tbody>
  </table>;
}

/** Each platform on one line: share of spend and the efficiency measures, against the previous period. */
function PlatformTable({ rows, f }: { rows: Ready["channels"]; f: ReturnType<typeof formatters> }) {
  const points = (v: number | null) => (v == null ? null : Math.abs(v) < 0.0005 ? "no change" : `${v > 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(1)} pts`);
  return <div className="table-scroll"><table className="platform-table">
    <thead><tr><th scope="col">Platform</th><th scope="col">Spend</th><th scope="col">Share of spend</th><th scope="col">CPM</th><th scope="col">CPC</th><th scope="col">CPA</th><th scope="col">ROAS</th><th scope="col">Conv.</th><th scope="col">CTR</th><th scope="col">Conv. rate</th></tr></thead>
    <tbody>{rows.map(c => <tr key={c.provider}>
      <th scope="row"><span className="campaign-cell"><Platform provider={c.provider} />{NAMES[c.provider]}</span></th>
      <td>{f.money(c.spend)}<Delta value={c.change.spend} neutral /></td>
      <td>{Math.round(c.share * 100)}%{points(c.shareChange) && <span className="delta flat">{points(c.shareChange)}</span>}</td>
      <td>{f.money2(c.cpm)}<Delta value={c.change.cpm} lowerIsBetter /></td>
      <td>{f.money2(c.cpc)}<Delta value={c.change.cpc} lowerIsBetter /></td>
      <td>{f.money2(c.cpa)}<Delta value={c.change.cpa} lowerIsBetter /></td>
      <td>{f.x(c.roas)}{c.previous && <span className="delta flat">was {f.x(c.previous.roas)}</span>}</td>
      <td>{f.num(c.conversions)}<Delta value={c.change.conversions} /></td>
      <td>{f.pct(c.ctr)}<Delta value={c.change.ctr} /></td>
      <td>{f.pct(c.cvr)}<Delta value={c.change.cvr} /></td>
    </tr>)}</tbody>
  </table></div>;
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
      {data.bridge && <Row id="bridge-title" label="Why ROAS moved" note="Against the previous period"><RoasBridge bridge={data.bridge} f={f} /></Row>}
      <Row id="funnel-title" label="Impressions to conversions"><Funnel now={t} before={data.previousTotals} f={f} /></Row>
      <Row id="trend-title" label="Day by day"><TrendChart series={data.series} f={f} /></Row>
      <Row id="platforms-title" label="By platform"><PlatformTable rows={data.channels} f={f} /></Row>
      <CampaignTable rows={data.campaigns} f={f} />
      <p className="footer-note">Revenue and conversions are as each platform reports them. Meta counts purchases (leads when a campaign has no purchases); Google counts the account&apos;s primary conversions. Both platforms can claim the same sale, so their totals can exceed real orders. MER uses the store&apos;s own revenue, so it does not double count.</p>
    </>}
  </>;
}
