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

const plural = (noun: string) => `${noun[0].toUpperCase()}${noun.slice(1)}s`;
const share = (v: number) => `${Math.round(v * 100)}%`;

/** How the account's return got from last period to this one: money moving between campaigns, and what changed inside them. */
function ReturnBridge({ bridge, noun, f }: { bridge: NonNullable<Ready["bridge"]>; noun: string; f: ReturnType<typeof formatters> }) {
  const sells = bridge.goal === "revenue";
  const name = sells ? "ROAS" : `Cost per ${noun}`;
  const show = (v: number | null) => (sells ? f.x(v) : f.money2(v));
  const zero = (v: number) => Math.abs(v) < 0.005;
  const signed = (v: number) => (zero(v) ? show(0) : `${v > 0 ? "+" : "\u2212"}${show(Math.abs(v))}`);
  const tone = (v: number) => (zero(v) ? "flat" : v > 0 === sells ? "up" : "down");
  const largest = Math.max(...bridge.steps.map(s => Math.abs(s.effect)), 1e-9);
  const mover = [...bridge.campaigns].sort((x, y) => Math.abs(y.mix) - Math.abs(x.mix))[0];
  const moved = (v: number | null, what: string) => (v == null ? "" : Math.abs(v) < 0.005 ? "unchanged within campaigns" : `${(Math.abs(v) * 100).toFixed(1)}% ${v > 0 ? "higher" : "lower"} within campaigns${what}`);
  const text = {
    mix: ["Budget moved between campaigns", mover ? `${mover.campaignName}: ${share(mover.shareFrom)} to ${share(mover.shareTo)} of spend` : ""],
    cpc: ["Cost per click", ""], cvr: ["Conversion rate", ""], rpc: ["Revenue per conversion", ""],
  } as const;
  return <>
    <p className="bridge-line">{name} went from <strong>{show(bridge.from)}</strong> to <strong>{show(bridge.to)}</strong> <span className="nowrap">({signed(bridge.to - bridge.from)})</span>.</p>
    <ul className="bridge" aria-label={`Effect of each part on ${name}`}>{bridge.steps.map(s => <li key={s.key}>
      <span className="bridge-what">{text[s.key][0]}<small>{s.key === "mix" ? text.mix[1] : moved(s.change, "")}</small></span>
      <span className={`effect-bar ${s.effect < 0 ? "left" : "right"} ${tone(s.effect)}`} aria-hidden="true"><i style={{ width: `${(Math.abs(s.effect) / largest) * 50}%` }} /></span>
      <span className={`delta ${tone(s.effect)}`}>{signed(s.effect)}</span>
    </li>)}</ul>
    <details className="bridge-detail"><summary>By campaign</summary>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Campaign</th><th scope="col">Share of spend</th><th scope="col">{name}</th><th scope="col">From budget moving</th><th scope="col">From the campaign itself</th></tr></thead>
        <tbody>{bridge.campaigns.slice(0, 8).map(c => <tr key={`${c.provider}-${c.campaignId}`}>
          <th scope="row"><span className="campaign-cell"><Platform provider={c.provider} /><span>{c.campaignName}{c.status !== "ran" && <span className="muted">, {c.status}</span>}</span></span></th>
          <td>{share(c.shareFrom)} to {share(c.shareTo)}</td>
          <td>{c.returnFrom == null ? "" : `${show(c.returnFrom)} to `}{show(c.returnTo)}</td>
          <td><span className={`delta ${tone(c.mix)}`}>{signed(c.mix)}</span></td>
          <td><span className={`delta ${tone(c.own)}`}>{c.status === "ran" ? signed(c.own) : "\u2014"}</span></td>
        </tr>)}</tbody>
      </table></div>
    </details>
    <p className="muted bridge-note">Each campaign is compared with itself, so money moving between campaigns counts only in the first line. The parts add up exactly. Recent days include conversions still on their way.</p>
  </>;
}

/** Impressions to clicks to conversions, with the rate at each step against the previous period. */
function Funnel({ now, before, noun, f }: { now: Summary; before: Summary; noun: string; f: ReturnType<typeof formatters> }) {
  const steps = [
    { label: "Impressions", value: now.impressions, prev: before.impressions, rate: null, prevRate: null, rateLabel: "" },
    { label: "Clicks", value: now.clicks, prev: before.clicks, rate: now.ctr, prevRate: before.ctr, rateLabel: "CTR" },
    { label: noun, value: now.conversions, prev: before.conversions, rate: now.cvr, prevRate: before.cvr, rateLabel: "conv. rate" },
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
function PlatformTable({ rows, sells, f }: { rows: Ready["channels"]; sells: boolean; f: ReturnType<typeof formatters> }) {
  const points = (v: number | null) => (v == null ? null : Math.abs(v) < 0.0005 ? "no change" : `${v > 0 ? "+" : "\u2212"}${Math.abs(v * 100).toFixed(1)} pts`);
  return <div className="table-scroll"><table className="platform-table">
    <thead><tr><th scope="col">Platform</th><th scope="col">Spend</th><th scope="col">Share of spend</th><th scope="col">CPM</th><th scope="col">CPC</th><th scope="col">CPA</th>{sells && <th scope="col">ROAS</th>}<th scope="col">Conv.</th><th scope="col">CTR</th><th scope="col">Conv. rate</th></tr></thead>
    <tbody>{rows.map(c => <tr key={c.provider}>
      <th scope="row"><span className="campaign-cell"><Platform provider={c.provider} />{NAMES[c.provider]}</span></th>
      <td>{f.money(c.spend)}<Delta value={c.change.spend} neutral /></td>
      <td>{Math.round(c.share * 100)}%{points(c.shareChange) && <span className="delta flat">{points(c.shareChange)}</span>}</td>
      <td>{f.money2(c.cpm)}<Delta value={c.change.cpm} lowerIsBetter /></td>
      <td>{f.money2(c.cpc)}<Delta value={c.change.cpc} lowerIsBetter /></td>
      <td>{f.money2(c.cpa)}<Delta value={c.change.cpa} lowerIsBetter /></td>
      {sells && <td>{f.x(c.roas)}{c.previous && <span className="delta flat">was {f.x(c.previous.roas)}</span>}</td>}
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

function TrendChart({ series, sells, noun, f }: { series: Array<Day & { storeRevenue: number | null; arrived: number }>; sells: boolean; noun: string; f: ReturnType<typeof formatters> }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 960, H = 260, L = 52, R = 52, T = 14, B = 28;
  const iw = W - L - R, ih = H - T - B;
  const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= v) ?? 10 * p; };
  const maxSpend = nice(Math.max(...series.map(d => d.total.spend), 1) * 1.05);
  const hasStore = series.some(d => d.storeRevenue != null);
  const result = (d: Day) => (sells ? d.total.revenue : d.total.conversions);
  const maxRev = nice(Math.max(...series.map(d => Math.max(result(d), d.storeRevenue ?? 0)), 1) * 1.05);
  const bw = iw / series.length;
  const y = (v: number, max: number) => T + ih - (v / max) * ih;
  const point = (d: Day, i: number) => `${(L + bw * i + bw / 2).toFixed(1)},${y(result(d), maxRev).toFixed(1)}`;
  // The newest days are still short of late conversions; their part of the line is drawn faint.
  const firstOpen = series.findIndex(d => d.arrived < 0.95);
  const settledTo = firstOpen < 0 ? series.length : Math.max(1, firstOpen);
  const line = series.slice(0, settledTo).map(point).join(" ");
  const open = firstOpen < 0 ? "" : series.map(point).slice(settledTo - 1).join(" ");
  const storeLine = series.map((d, i) => `${(L + bw * i + bw / 2).toFixed(1)},${y(d.storeRevenue ?? 0, maxRev).toFixed(1)}`).join(" ");
  const ticks = [0, 0.5, 1].map(t => t * maxSpend);
  const labelEvery = Math.ceil(series.length / 8);
  const active = hover == null ? null : series[hover];
  const total = series.reduce((s, d) => ({ spend: s.spend + d.total.spend, revenue: s.revenue + result(d) }), { spend: 0, revenue: 0 });
  return <div className="chart-wrap"><div className="chart-scroll">
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Daily spend and ${sells ? "revenue" : `${noun}s`}. Total spend ${f.money(total.spend)}, ${sells ? `revenue ${f.money(total.revenue)}` : `${f.num(total.revenue)} ${noun}s`}.`} onMouseLeave={() => setHover(null)}>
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
      {open && <polyline points={open} className="revenue-line open" />}
      {hasStore && <polyline points={storeLine} className="store-line" />}
    </svg></div>
    <div className="chart-legend"><span><i className="swatch google" />Google Ads spend</span><span><i className="swatch meta" />Meta Ads spend</span><span><i className="swatch line" />{sells ? "Platform-reported revenue" : `${plural(noun)} reported`} (right axis)</span>{open && <span><i className="swatch line open" />Still filling in</span>}{hasStore && <span><i className="swatch store" />Store revenue (right axis)</span>}</div>
    {active && <div className="chart-tip" role="status"><strong>{dateLabel(active.date, { weekday: "short", day: "numeric", month: "short" })}</strong> Spend {f.money(active.total.spend)} (Google {f.money(active.google.spend)}, Meta {f.money(active.meta.spend)}), {sells ? <>platform revenue {f.money(active.total.revenue)}</> : <>{f.num(active.total.conversions)} {noun}s</>}{active.storeRevenue != null && <>, store revenue {f.money(active.storeRevenue)}</>}, {sells ? <>ROAS {f.x(active.total.spend ? active.total.revenue / active.total.spend : null)}</> : <>{f.money2(active.total.conversions ? active.total.spend / active.total.conversions : null)} per {noun}</>}{active.arrived < 0.95 && <>. About {Math.round(active.arrived * 100)}% of this day&apos;s {sells ? "conversions" : `${noun}s`} have arrived</>}</div>}
  </div>;
}

type SortKey = "campaignName" | "spend" | "revenue" | "roas" | "conversions" | "cpa" | "ctr";

function CampaignTable({ rows, f }: { rows: Array<CampaignRow & { goal: "revenue" | "conversions" }>; f: ReturnType<typeof formatters> }) {
  const [filter, setFilter] = useState<"all" | Provider>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "spend", dir: -1 });
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter(r => (filter === "all" || r.provider === filter) && (!q || r.campaignName.toLowerCase().includes(q)))
      .sort((a, b) => {
        const av = a[sort.key], bv = b[sort.key];
        const none = (r: typeof a) => (sort.key === "roas" || sort.key === "revenue") && r.goal !== "revenue";
        if (av == null || none(a)) return 1;
        if (bv == null || none(b)) return -1;
        return (typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number)) * sort.dir;
      });
  }, [rows, filter, query, sort]);
  const sells = rows.some(r => r.goal === "revenue");
  const head = (key: SortKey, label: string) => <th aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}><button className="th-sort" onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "campaignName" ? 1 : -1 }))}>{label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button></th>;
  return <Row id="campaigns-title" label={<>Campaigns <span className="muted">({shown.length})</span></>}>
    <div className="row-tools">
      <div className="seg" role="group" aria-label="Filter by platform">{(["all", "google", "meta"] as const).map(v => <button key={v} className={filter === v ? "active" : ""} aria-pressed={filter === v} onClick={() => setFilter(v)}>{v === "all" ? "All" : NAMES[v]}</button>)}</div>
      <input className="search" type="search" placeholder="Search campaigns" aria-label="Search campaigns" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {shown.length ? <div className="table-scroll"><table>
      <thead><tr>{head("campaignName", "Campaign")}<th>Daily spend</th>{head("spend", "Spend")}{sells && head("revenue", "Revenue")}{sells && head("roas", "ROAS")}{head("conversions", "Conv.")}{head("cpa", "CPA")}{head("ctr", "CTR")}</tr></thead>
      <tbody>{shown.map(r => <tr key={`${r.provider}-${r.accountId}-${r.campaignId}`}>
        <td><div className="campaign-cell"><Platform provider={r.provider} /><span>{r.campaignName}</span></div></td>
        <td className={`spark-cell ${r.provider}`}><Sparkline values={r.spendByDay} /></td>
        <td>{f.money(r.spend)}<Delta value={r.change.spend} neutral /></td>
        {sells && (r.goal === "revenue"
          ? <><td>{f.money(r.revenue)}<Delta value={r.change.revenue} /></td><td>{f.x(r.roas)}<Delta value={r.change.roas} /></td></>
          : <><td className="muted" title="This campaign reports no revenue; judge it on cost per conversion">{"\u2014"}</td><td className="muted">{"\u2014"}</td></>)}
        <td>{f.num(r.conversions)}<Delta value={r.change.conversions} /></td>
        <td>{f.money2(r.cpa)}<Delta value={r.change.cpa} lowerIsBetter /></td>
        <td>{f.pct(r.ctr)}<Delta value={r.change.ctr} /></td>
      </tr>)}</tbody>
    </table></div> : <div className="empty">No campaigns match. Clear the search or pick All.</div>}
  </Row>;
}

export default function OverviewView({ data, rangeHref, findings = [], diagnosisHref }: { data: Ready; rangeHref: Record<string, string>; findings?: Finding[]; diagnosisHref?: string }) {
  const f = formatters(data.settings.currency);
  const t: Summary = data.totals, settled: Summary = data.settled;
  const sells = data.goal === "revenue";
  const noun = data.noun === "order" ? "conversion" : data.noun; // platforms count conversions; orders are the store's
  const rangeText = `${dateLabel(data.range.startDate, { day: "numeric", month: "short", year: "numeric" })} – ${dateLabel(data.range.endDate, { day: "numeric", month: "short", year: "numeric" })}`;
  const top = findings.slice(0, 3);
  const late = data.arriving.missing >= 1 && data.arriving.missing / settled.conversions >= 0.005;
  return <>
    <div className="overview-head">
      <div>
        <h1 className="page-title">{rangeText}</h1>
        <p className="lede">Against the previous {data.series.length} days. Amounts in {data.settings.currency}, days in {data.settings.timeZone.replaceAll("_", " ")}.{data.lastSync && ` Last synced ${new Date(data.lastSync).toLocaleString("en", { timeZone: data.settings.timeZone, dateStyle: "medium", timeStyle: "short" })}.`}</p>
      </div>
      <nav className="seg" aria-label="Date range">{RANGES.map(d => <a key={d} className={data.range.days === d ? "active" : ""} aria-current={data.range.days === d ? "page" : undefined} href={rangeHref[d]}>{d} days</a>)}</nav>
    </div>
    {data.staleDays > 0 && <div className="notice" role="alert">The newest complete day is {dateLabel(data.range.endDate)}, {data.staleDays} day{data.staleDays > 1 ? "s" : ""} behind. The daily sync has not run or is failing; check it under Connections.</div>}
    {!data.hasData ? <div className="empty-state"><h2>No data for this range yet</h2><p className="muted">Add ad accounts under Connections and run the first sync. The daily sync fills this page from then on.</p><a className="button primary" href="/dashboard">Open Connections</a></div> : <>
      <dl className="figures" aria-label="Key figures">
        <Figure label="Spend" value={f.money(data.spend)}><Delta value={data.change.spend} neutral /></Figure>
        {sells ? <>
          <Figure label="Platform revenue" value={f.money(t.revenue)}><Delta value={data.change.revenue} />{late && <span className="settles">heading for {f.money(settled.revenue)}</span>}</Figure>
          <Figure label="ROAS" value={f.x(t.roas)}><Delta value={data.change.roas} />{late && <span className="settles">heading for {f.x(settled.roas)}</span>}</Figure>
        </> : null}
        <Figure label={sells ? "Conversions" : plural(noun)} value={f.num(t.conversions)}><Delta value={data.change.conversions} />{late && <span className="settles">heading for {f.num(settled.conversions)}</span>}</Figure>
        <Figure label={`Cost per ${noun}`} value={f.money2(t.cpa)}><Delta value={data.change.cpa} lowerIsBetter />{late && <span className="settles">heading for {f.money2(settled.cpa)}</span>}</Figure>
        <Figure label="Click-through rate" value={f.pct(t.ctr)}><Delta value={data.change.ctr} /></Figure>
        {!sells && <>
          <Figure label="Conversion rate" value={f.pct(t.cvr)}><Delta value={data.change.cvr} />{late && <span className="settles">heading for {f.pct(settled.cvr)}</span>}</Figure>
          <Figure label="Cost per click" value={f.money2(t.cpc)}><Delta value={data.change.cpc} lowerIsBetter /></Figure>
        </>}
      </dl>
      {late && <p className="settle-note">The large numbers match what the platforms show today. About {f.num(data.arriving.missing)} more {sells ? "conversions" : `${noun}s`} should still be added to recent days, {data.arriving.learned ? "judging by how earlier days filled in" : "on a general assumption until this account has a few weeks of daily syncs"}. Changes compare the expected final numbers, so late {sells ? "conversions" : `${noun}s`} do not look like a drop.</p>}
      {data.other && <p className="settle-note">{sells
        ? `Kept apart: ${f.money(data.other.spend)} on campaigns that report no revenue, which brought ${f.num(data.other.conversions)} conversions at ${f.money2(data.other.cpa)}. They are left out of ROAS and cost per conversion above.`
        : `Kept apart: ${f.money(data.other.spend)} on campaigns that report revenue instead of ${noun}s.`}</p>}
      {top.length > 0 && diagnosisHref && <Row id="look-title" label="This week" note="From the diagnosis">
        <ul className="week">{top.map(fi => <li key={fi.id}><Severity level={fi.severity} /><span><span className="what">{fi.title}</span>{fi.campaignName && <span className="where">, {fi.campaignName}</span>}</span><span className="impact">{fi.impact > 0 ? `about ${f.money(fi.impact)} ${fi.rule === "pacing" ? "this month" : "a week"}` : ""}</span></li>)}</ul>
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
      {data.bridge && <Row id="bridge-title" label={sells ? "Why ROAS moved" : `Why cost per ${noun} moved`} note="Against the previous period"><ReturnBridge bridge={data.bridge} noun={noun} f={f} /></Row>}
      <Row id="funnel-title" label={`Impressions to ${sells ? "conversions" : `${noun}s`}`}><Funnel noun={sells ? "Conversions" : plural(noun)} now={settled} before={data.previousTotals} f={f} /></Row>
      <Row id="trend-title" label="Day by day"><TrendChart series={data.series} sells={sells} noun={noun} f={f} /></Row>
      <Row id="platforms-title" label="By platform"><PlatformTable rows={data.channels} sells={sells} f={f} /></Row>
      <CampaignTable rows={data.campaigns} f={f} />
      <p className="footer-note">{sells
        ? "Revenue and conversions are as each platform reports them. Meta counts purchases, or leads for campaigns that never sell; Google counts the account\u2019s primary conversions. Both platforms can claim the same sale, so their totals can exceed real orders. MER uses the store\u2019s own revenue, so it does not double count."
        : `Google counts the account\u2019s primary conversions and Meta counts leads or purchases, so check that both are set to the same event. What a ${noun} is worth differs a lot between campaigns; the Economics page follows them to customers.`}</p>
    </>}
  </>;
}
